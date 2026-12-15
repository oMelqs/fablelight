# Roteiro de teste manual: mesa autônoma

Três jogadores, uma exploração e um combate, com o narrador de verdade. Faça tudo numa cópia do banco. Para ensaiar sem gastar, use `FABLELIGHT_NARRADOR=falso` (veja o README).

## Regras do combate (para conferir)

- Quem inicia o combate conta como tendo agido no round 1.
- Os turnos dos NPCs rodam sozinhos entre os jogadores.
- Combatente morto tem a vez pulada.
- O combate acaba quando todos os inimigos (ou todos os PJs) caem, e o PV dos PJs volta para as fichas.

## Passos

1. **Preparar.** `mkdir -p /tmp/fl-teste && cp data/rpgtable.db /tmp/fl-teste/rpg.db`. Suba com `RPGTABLE_DB=/tmp/fl-teste/rpg.db npm run dev` (com `ant auth login` feito ou `ANTHROPIC_API_KEY` exportada). Crie uma campanha no sistema Núcleo d4–d12 com três PJs (Ana, Bruno, Caio), com atributos, perícias e PV, e a criatura "Lobo" no bestiário (PV 6, armadura 1, dano 1d6).
   - Conferir: os três PJs e o Lobo aparecem na campanha.

2. **Tela do mestre** (`/c/<id>/autonoma`). Preencha tom, ambientação, premissa, ganchos e limites. Prazo de 24h, ordem Ana, Bruno, Caio, cena inicial "Estrada do norte". Clique em Começar (ele salva o formulário antes de começar; Salvar só grava sem começar).
   - Conferir: a aba de Ana (`/jogar/<id>/<pid>`) diz "Sua vez".

3. **Exploração, uma rodada.** Uma ação por jogador, cada um na sua aba.
   - Ana procura rastros. Espera: `teste` de Percepção no registro.
   - Bruno fala com um NPC inventado pelo narrador. Espera: `registrar_fato`.
   - Caio pega algo. Espera: `dar_item`, e o inventário de Caio muda.
   - Conferir em cada turno: a vez passou; a aba dos outros mostra "Desde a sua última vez"; o registro do mestre mostra tokens e, a partir do segundo turno, `cache lido` maior que zero.

4. **Errar de propósito.** Ana escreve "uso a perícia Voar".
   - Conferir: o narrador corrige ou narra sem efeito, e o erro aparece em "Erros do narrador".

5. **Combate.** Bruno escreve "Grito para os lobos virem". Espera: `iniciar_combate`.
   - Conferir: bloco de combate nas abas; NPC age sozinho entre Caio e Ana; ataques usam `ataque` (rolagem e dano no registro); o PV muda.

6. **Fim do combate.** Lute até os lobos caírem.
   - Conferir: "Fim do combate"; o PV dos PJs volta para a ficha; a vez segue a ordem.

7. **Fechar a cena.** Alguém diz "seguimos para a vila". Espera: `encerrar_cena`.
   - Conferir: nova cena no cabeçalho e "A história até aqui" no Histórico.

8. **Controles do mestre.** Pausar (a aba do jogador bloqueia), Retomar, Desfazer último turno.
   - Conferir: o efeito do turno desfeito volta e a vez volta.

9. **Anotar o custo.** Some os tokens no "Registro" da tela do mestre (por turno e total). Preços do Haiku 5.5, para prompts até 100 mil tokens: US$ 0,10 por milhão de tokens de entrada e US$ 0,50 por milhão de saída. Leitura de cache custa menos que entrada normal. Preencha a tabela abaixo.

## Custo medido

| Turnos | Tokens de entrada | Tokens de saída | Cache lido | Custo estimado por turno |
|---|---|---|---|---|
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
