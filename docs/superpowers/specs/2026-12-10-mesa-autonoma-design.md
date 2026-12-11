# Mesa autônoma no Fablelight — spec do MVP

Data: 2026-12-10 · Status: rascunho para revisão do Melqui

## Objetivo

Jogar campanhas de RPG com os amigos, mestradas por IA, de forma assíncrona e com o menor custo possível. O mestre humano configura a campanha (tom, ambientação, história) e pode jogar também. Validar com o grupo antes de pensar em monetização.

## Decisões já tomadas

- Construído dentro do Fablelight (repo RPGTable), como um modo novo: "Mesa autônoma".
- Assíncrono em rodízio: a cena vai para o jogador da vez, ele age, a vez passa para o próximo.
- Custo mínimo: texto primeiro; voz, imagem e música só depois e da forma mais barata.
- A IA nunca faz conta. Regras, dados, PV, inventário e XP são código; a IA chama esse código como ferramentas.
- Memória de campanha é requisito do MVP.

## O que já existe e o que muda

Já existe e é reaproveitado:
- Sistemas configuráveis (`SystemConfig`: atributos, perícias, recursos, trilhas, condições, regra de rolagem, dificuldades).
- Avaliação de rolagem em `src/shared/dice.ts` (`evaluate`), que hoje recebe os valores dos dados físicos.
- Personagens, criaturas (bestiário), cenas, encontros, combatentes, registro (`log_entries`) e rolagens.
- Busca nos livros com FTS5 (`book_fts`).
- Biblioteca de áudio com etiquetas.

O que muda:
- **Os comandos rodam no navegador.** `/dano`, `/cura`, `/pv`, `/cond` e `/turno` estão em `src/web/workspace/commands.ts` e gravam pela CRUD genérica. Para a IA usar as mesmas regras, essa lógica vai para o servidor (`src/server/engine/`), e a tela do mestre passa a chamar a API. Comportamento igual ao de hoje, coberto por testes.
- **Faltam inventário e XP** em `CharacterData`. Entram como `inventory: { name, qty, notes? }[]` e `xp: number`.
- **Dados digitais.** No modo autônomo o servidor sorteia os dados e passa os valores para `evaluate`. O modo de dados físicos do mestre continua igual.
- **Acesso.** Hoje não há login e a CRUD é aberta. Online isso não pode ficar assim (ver "Acesso").

## Fluxo do turno

1. A cena atual tem uma ordem de jogadores. O servidor marca de quem é a vez e avisa a pessoa.
2. O jogador escreve a ação em texto livre (na web, ou respondendo a mensagem no Telegram).
3. O narrador recebe o contexto (ver "Memória") e a ação, e chama ferramentas do motor: teste de perícia, ataque, dano, cura, condição, item, XP, buscar regra.
4. O motor valida e aplica cada chamada, grava no registro e devolve o resultado. Chamada inválida volta como erro; o narrador corrige uma vez, e se errar de novo narra sem efeito mecânico e o erro fica no registro para o mestre ver.
5. O narrador escreve a narração do resultado e registra os fatos novos.
6. A vez passa para o próximo jogador. Em combate a ordem segue a iniciativa do encontro, e os turnos de NPC são resolvidos pela IA na hora, entre um jogador e outro.
7. Prazo por turno configurado pelo mestre (padrão 24h). Estourou, a vez é pulada e o personagem fica parado.

O mestre pode pausar a mesa e desfazer o último turno (o registro já guarda `undo`).

## Memória

Três camadas, todas no SQLite da campanha:

1. **Estado estruturado (fonte da verdade):** fichas, PV, inventário, XP, condições, encontros, cenas. Só o motor altera.
2. **Fatos:** tabela `facts (id, campaign_id, turn_id, entities, text, created_at)` com índice FTS5, no mesmo padrão de `book_fts`. O narrador grava com a ferramenta `registrar_fato(entidades, texto)`, por exemplo `["Thrall"]`, "desconfia do grupo depois da emboscada".
3. **Resumos:** resumo de cada cena (gravado ao encerrar a cena com `encerrar_cena(resumo)`), resumo de cada sessão e "a história até aqui", reescrita por uma chamada barata a cada cena encerrada.

Contexto de cada turno, montado em código, sempre na mesma ordem (para aproveitar cache do prompt):
- fixo: instruções do narrador, regras do sistema, configuração da campanha;
- a história até aqui;
- resumo da cena atual e os últimos turnos completos (padrão 6);
- ficha resumida dos personagens presentes;
- fatos das entidades presentes na cena, buscados por nome no FTS5.

Embeddings ficam de fora. Entram só se a busca por nome falhar na prática.

## Narrador

- Modelo barato com tool use e cache de prompt (padrão: Claude Haiku 5.5). Provedor atrás de uma função só, para poder trocar.
- Ferramentas: `teste`, `ataque`, `dano`, `cura`, `condicao`, `dar_item`, `tirar_item`, `dar_xp`, `iniciar_combate`, `proximo_turno`, `buscar_regra` (FTS nos livros do sistema), `registrar_fato`, `encerrar_cena`, `trocar_trilha`.
- Cada turno grava tokens de entrada, saída e cache no registro, para medir o custo por turno desde o primeiro teste.

## Mestre

Tela de configuração da campanha: tom, ambientação, premissa e ganchos de história, regras da casa, limites de conteúdo, prazo por turno, ordem dos jogadores. Pode jogar com um personagem próprio. Vê tudo, inclusive erros do narrador, pode pausar e desfazer o último turno.

## Jogador

Tela web única, no celular: a cena atual e o que aconteceu desde a última vez dele, caixa de ação (ativa só na vez dele), ficha e inventário, histórico da campanha. Segue o design system do Fablelight (`DESIGN.md`).

## Acesso

- O mestre gera um link de convite por jogador. O link vira um token de sessão guardado no navegador. Sem senha e sem e-mail.
- Jogador só lê a própria campanha e só age na própria vez, pelos endpoints da mesa. A CRUD genérica e as telas do mestre exigem o token do mestre.
- Telegram: o jogador vincula a conta mandando o código do convite para o bot.

## Notificação

Bot do Telegram (grátis): avisa que é a vez, manda o resumo da cena e aceita a ação como resposta. A web continua funcionando sem ele.

## Ambientação barata (depois do núcleo)

- Música: o narrador chama `trocar_trilha(clima)` e o servidor escolhe uma faixa da biblioteca de áudio pela etiqueta. Nada gerado.
- Imagem: só em local novo ou inimigo importante, gerada uma vez e reaproveitada.
- Voz: síntese de voz do navegador, grátis, como opção do jogador.

## Fases de entrega

1. **Motor no servidor:** mover os comandos para `src/server/engine/`, somar `teste`, inventário e XP, dados digitais. A tela do mestre chama a API. Testes de cada regra.
2. **Mesa em texto, local:** tabelas de turnos, fatos e resumos; narrador com ferramentas; rodízio; telas do jogador e de configuração do mestre. Jogável no Mac com abas diferentes fingindo ser jogadores.
3. **Online e acesso:** convites, trava da CRUD, deploy.
4. **Telegram.**
5. **Ambientação:** trilhas da biblioteca, imagens em momentos-chave, voz do navegador.

Cada fase termina jogável e testada antes da próxima.

## Testes

- Motor: `node:test`, uma regra por teste (dano com armadura, cura até o máximo, item inexistente, XP, teste com DT, rodízio, prazo estourado).
- Narrador: testes com um provedor falso que devolve chamadas de ferramenta prontas, sem gastar API. Um roteiro de sessão curta (3 jogadores, exploração e um combate) rodado à mão na fase 2.

## Fora do MVP

Modo síncrono com voz, música gerada, app nativo, monetização, vários grupos e contas públicas, embeddings.

## Perguntas em aberto (com padrão)

- Hospedagem para a fase 3: padrão VPS pequena com o SQLite em disco. Alternativa de custo zero: rodar no Mac com Cloudflare Tunnel, mas a mesa para quando o Mac dorme.
- Sistema da primeira campanha: padrão o sistema próprio d4–d12 já cadastrado.
- Canal de aviso: padrão Telegram.
