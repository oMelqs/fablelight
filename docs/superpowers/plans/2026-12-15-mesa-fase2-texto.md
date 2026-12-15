# Mesa autônoma, fase 2: mesa em texto, local. Plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** uma mesa assíncrona em texto, rodando no Mac: o mestre configura a campanha e a ordem dos jogadores, cada jogador abre a própria aba, age na sua vez, e um narrador de IA (Claude Haiku 5.5) resolve a ação chamando o motor da fase 1 como ferramentas, grava fatos e resumos, e passa a vez.

**Arquitetura:** tudo novo do servidor mora em `src/server/mesa/`: `state.ts` (linha da mesa por campanha), `memory.ts` (fatos com FTS5, resumos, últimos turnos), `provider.ts` (a função única que fala com o modelo, mais o provedor falso), `narrator.ts` (contexto em ordem fixa, ferramentas, laço de tool use com a regra "corrige uma vez") e `rodizio.ts` (vez, prazo, combate com turnos de NPC, pausa, desfazer turno). As rotas ficam em `src/server/routes/autonoma.ts` sob `/api/autonoma/:id`. No navegador, duas telas novas em `src/web/autonoma/`: a do jogador (`/jogar/:id/:pid`) e a do mestre (`/c/:id/autonoma`). O narrador nunca faz conta: toda mudança de estado passa pelas funções de `src/server/engine/`.

**Stack:** React + Vite, Hono, `node:sqlite`, TypeScript, `node:test` com `tsx` (`npm test`), `npm run typecheck`. Dependência nova: `@anthropic-ai/sdk` (SDK oficial, usado só em `provider.ts`).

**Spec:** `docs/superpowers/specs/2026-12-10-mesa-autonoma-design.md` (seções Fluxo do turno, Memória, Narrador, Mestre, Jogador, Testes e Fases de entrega item 2).

## Restrições globais

- A IA nunca faz conta. Regras, dados, PV, inventário e XP ficam em `src/server/engine/`; o narrador só chama ferramentas.
- Modelo padrão `claude-haiku-5-5`, trocável por `FABLELIGHT_MODELO`. O provedor fica atrás de uma função só (`Provider` em `src/server/mesa/provider.ts`).
- Cache de prompt: contexto montado sempre na mesma ordem (fixo, história, cena, turnos, fichas, fatos, ação), com `cache_control` no bloco fixo e no bloco da história.
- Cada turno grava no registro (`log_entries`, entrada `type: 'narracao'`) e em `turns.usage` os tokens de entrada, de saída, de leitura de cache e de escrita de cache.
- Chamada inválida volta como erro; o narrador corrige uma vez; no segundo erro do turno as ferramentas travam, ele narra sem efeito mecânico e o erro fica no registro (`type: 'narrador_erro'`).
- Prazo por turno padrão 24h; estourou, a vez é pulada.
- Turnos recentes no contexto: padrão 6.
- Testes nunca chamam a API: usam o provedor falso. `npm test` e `npm run typecheck` passam ao fim de cada tarefa.
- `FABLELIGHT_NARRADOR=falso` liga o provedor falso no servidor (teste à mão e teste visual). Sem essa variável, o servidor usa o SDK da Anthropic, que lê `ANTHROPIC_API_KEY` ou o login do `ant auth login`.
- Nunca tocar no banco real em `~/Workspace/RPGTable/data`; à mão, sempre com `RPGTABLE_DB` apontando para uma cópia ou um arquivo temporário.
- Textos da interface e mensagens de erro em português, no tom das mensagens atuais. Telas seguem `DESIGN.md` (variáveis de `src/web/styles.css`).

## Foco da revisão

1. **Dois cliques em "Agir" ou duas abas do mesmo jogador**: a segunda ação, enquanto o narrador ainda escreve, tem que dar "O narrador ainda está narrando." e não gerar dois turnos (teste na Tarefa 5).
2. **Nome com aspas ou símbolos na busca de fatos** (`O'Neil`, `"Mão"`): a busca no FTS5 não pode quebrar com erro de sintaxe (teste na Tarefa 1).
3. **Modelo que insiste em ferramenta**: um modelo que chama ferramenta em toda resposta não pode prender o turno para sempre; o laço para em 8 chamadas e registra o erro (teste na Tarefa 4).
4. **Provedor fora do ar ou sem chave**: o turno fica com status `error`, a vez não anda, o jogador recebe a mensagem e pode tentar de novo (teste na Tarefa 5).
5. **Desfazer no meio de um combate**: desfazer a ação de um jogador desfaz também os turnos de NPC que vieram depois dela e devolve a vez, o round e o ativo do encontro (teste na Tarefa 5).

---

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/server/db.ts` | tabelas `mesas`, `turns`, `facts` + `facts_fts`, `summaries` |
| `src/shared/types.ts` | `MesaConfig`, `TurnUsage`, `AutonomaEstado`, `AutonomaRegistro` |
| `src/server/mesa/state.ts` (novo) | `mesaOf`, `saveMesa` |
| `src/server/mesa/memory.ts` (novo) | `addFact`, `factsFor`, `addSummary`, `story`, `recentTurns` |
| `src/server/engine/core.ts` | `Ctx.turnId`; `log` grava `turn_id`; `Comb` ganha `character_id`, `creature_id` |
| `src/server/engine/combat.ts` | `hurt` exportado; `addToEncounter`; `iniciar_combate` |
| `src/server/engine/character.ts` | `check` (núcleo do teste para ficha ou criatura), `rollExpr`, `ataque` |
| `src/server/engine/index.ts` | `OPS` ganha `ataque` e `iniciar_combate`; `undoEntry` |
| `src/server/routes/combat.ts` | `/encounters/:id/add` usa `addToEncounter` |
| `src/server/mesa/provider.ts` (novo) | `Provider`, `anthropicRequest`, `anthropicProvider`, `fakeProvider`, `echoProvider`, `getProvider`/`setProvider` |
| `src/server/mesa/narrator.ts` (novo) | `TOOLS`, `buildContext`, `narrate`, `rewriteStory` |
| `src/server/mesa/rodizio.ts` (novo) | `iniciar`, `agir`, `tick`, `pausar`, `desfazer`, `MesaBusy` |
| `src/server/routes/autonoma.ts` (novo) | rotas `/api/autonoma/:id/...` |
| `src/server/app.ts` | registra `autonomaRoutes` |
| `src/web/autonoma/Jogar.tsx`, `Mestre.tsx`, `autonoma.css` (novos) | telas do jogador e do mestre |
| `src/web/App.tsx`, `src/web/workspace/Workspace.tsx` | rotas e o atalho "Mesa autônoma" no menu da campanha |
| `README.md`, `docs/design.md`, `docs/mesa-autonoma-roteiro.md` (novo) | variáveis de ambiente, rotas, roteiro manual |
| `tests/memory.test.ts`, `tests/attack.test.ts`, `tests/provider.test.ts`, `tests/narrator.test.ts`, `tests/rodizio.test.ts`, `tests/autonoma.test.ts` (novos) | testes |

Padrão dos testes (igual a `tests/engine.test.ts`): cada arquivo aponta `RPGTABLE_DB` para um temporário **antes** de importar `../src/server/app`, e monta a campanha pela CRUD com `app.request`. Sistema 1 é o Núcleo d4–d12 (pool, DTs Fácil 5, Padrão 7, Difícil 10). Com `rng` fixo, um dado de `s` lados dá `1 + floor(v * s)`.

---

### Tarefa 1: tabelas, estado da mesa e memória

**Arquivos:**
- Modificar: `src/server/db.ts` (SQL de criação e `TABLES`), `src/shared/types.ts`
- Criar: `src/server/mesa/state.ts`, `src/server/mesa/memory.ts`
- Teste: `tests/memory.test.ts`

**Interfaces:**
- Produz:
  - `interface MesaConfig { tom?: string; ambientacao?: string; premissa?: string; ganchos?: string; regras_casa?: string; limites?: string; prazo_horas?: number; recentes?: number; ordem?: number[]; cena_inicial?: { title?: string; text?: string } }`
  - `interface TurnUsage { input: number; output: number; cache_read: number; cache_write: number; calls: number }`
  - `interface Mesa { campaign_id: number; config: MesaConfig; paused: boolean; cur: number | null; since: string | null; scene_id: number | null; encounter_id: number | null }`
  - `mesaOf(campaignId: number): Mesa` (cria a linha se não existe), `saveMesa(campaignId: number, patch: Partial<Omit<Mesa, 'campaign_id'>>): Mesa`
  - `addFact(campaignId: number, turnId: number | null, entities: string[], text: string): number`
  - `factsFor(campaignId: number, names: string[], limit = 20): { entities: string[]; text: string }[]` (ordem cronológica)
  - `addSummary(campaignId: number, kind: 'scene' | 'session' | 'story', text: string, sceneId?: number | null): void`
  - `story(campaignId: number): string` (último resumo `story`, ou `''`)
  - `recentTurns(campaignId: number, n: number): { id: number; who: string; action: string | null; narration: string | null }[]` (só `done`, cronológico)

- [ ] **Passo 1: escrever os testes que falham**

`tests/memory.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'memory.db')
const { app } = await import('../src/server/app')
const { db } = await import('../src/server/db')
const { addFact, factsFor, addSummary, story, recentTurns } = await import('../src/server/mesa/memory')
const { mesaOf, saveMesa } = await import('../src/server/mesa/state')

const camp = async () => (await (await app.request('/api/campaigns', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system_id: 1, name: 'M' }) })).json()) as any

test('mesaOf cria a linha com padrões e saveMesa grava', async () => {
  const c = await camp()
  assert.deepEqual(mesaOf(c.id), { campaign_id: c.id, config: {}, paused: false, cur: null, since: null, scene_id: null, encounter_id: null })
  const m = saveMesa(c.id, { paused: true, config: { prazo_horas: 12, ordem: [3, 1] } })
  assert.equal(m.paused, true)
  assert.deepEqual(mesaOf(c.id).config, { prazo_horas: 12, ordem: [3, 1] })
})

test('factsFor acha pelo nome, sem acento, só da campanha, em ordem cronológica', async () => {
  const a = await camp(), b = await camp()
  addFact(a.id, null, ['Thrall'], 'desconfia do grupo depois da emboscada')
  addFact(a.id, null, ['Jaína', 'Thrall'], 'Jaina prometeu ajuda')
  addFact(a.id, null, ['Garrosh'], 'quer guerra')
  addFact(b.id, null, ['Thrall'], 'outra campanha')
  assert.deepEqual(factsFor(a.id, ['Thrall']).map((f) => f.text), ['desconfia do grupo depois da emboscada', 'Jaina prometeu ajuda'])
  assert.deepEqual(factsFor(a.id, ['jaina']).map((f) => f.entities), [['Jaína', 'Thrall']])
  assert.deepEqual(factsFor(a.id, []), [])
})

test('factsFor não quebra com aspas e símbolos no nome', async () => {
  const a = await camp()
  addFact(a.id, null, ["O'Neil"], 'guarda o portão')
  assert.doesNotThrow(() => factsFor(a.id, ['"Mão"', "O'Neil", 'a*b', 'NEAR(x)', ' ']))
  assert.equal(factsFor(a.id, ["O'Neil"]).length, 1)
})

test('story devolve o último resumo da história; recentTurns só os feitos, em ordem', async () => {
  const a = await camp()
  assert.equal(story(a.id), '')
  addSummary(a.id, 'story', 'primeira versão')
  addSummary(a.id, 'scene', 'cena 1')
  addSummary(a.id, 'story', 'segunda versão')
  assert.equal(story(a.id), 'segunda versão')
  const ins = db.prepare("INSERT INTO turns (campaign_id, who, action, narration, status) VALUES (?,?,?,?,?)")
  for (let i = 1; i <= 8; i++) ins.run(a.id, 'Ana', `a${i}`, `n${i}`, i === 5 ? 'error' : 'done')
  assert.deepEqual(recentTurns(a.id, 3).map((t) => t.action), ['a6', 'a7', 'a8'])
  assert.deepEqual(recentTurns(a.id, 4).map((t) => t.action), ['a4', 'a6', 'a7', 'a8'])
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/memory.test.ts` (módulo `../src/server/mesa/memory` não existe).

- [ ] **Passo 3: tabelas**

Em `src/server/db.ts`, no fim do `db.exec` de criação, antes do `` ` ``):

```sql
CREATE TABLE IF NOT EXISTS mesas (
  campaign_id INTEGER PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
  config TEXT NOT NULL DEFAULT '{}', paused INTEGER NOT NULL DEFAULT 0,
  cur INTEGER REFERENCES characters(id) ON DELETE SET NULL, since TEXT,
  scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
  encounter_id INTEGER REFERENCES encounters(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL, who TEXT NOT NULL DEFAULT '',
  action TEXT, narration TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','error','skipped','undone')),
  usage TEXT NOT NULL DEFAULT '{}', snapshot TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS turns_campaign ON turns(campaign_id, id);
CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  turn_id INTEGER REFERENCES turns(id) ON DELETE CASCADE, entities TEXT NOT NULL DEFAULT '[]', text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
  entities, text, content='facts', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS facts_ai AFTER INSERT ON facts BEGIN
  INSERT INTO facts_fts(rowid, entities, text) VALUES (new.id, new.entities, new.text); END;
CREATE TRIGGER IF NOT EXISTS facts_ad AFTER DELETE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, entities, text) VALUES ('delete', old.id, old.entities, old.text); END;
CREATE TRIGGER IF NOT EXISTS facts_au AFTER UPDATE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, entities, text) VALUES ('delete', old.id, old.entities, old.text);
  INSERT INTO facts_fts(rowid, entities, text) VALUES (new.id, new.entities, new.text); END;
CREATE TABLE IF NOT EXISTS summaries (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('scene','session','story')),
  scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL, text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
```

Em `TABLES` (para o mestre ler pela CRUD; `mesas` fica de fora porque não tem `id`):

```ts
  turns: { json: ['usage', 'snapshot'] },
  facts: { json: ['entities'] },
  summaries: { json: [] },
```

- [ ] **Passo 4: tipos**

Em `src/shared/types.ts`:

```ts
/** GM setup of the autonomous table (mesas.config). */
export interface MesaConfig {
  tom?: string; ambientacao?: string; premissa?: string; ganchos?: string; regras_casa?: string; limites?: string
  /** Hours per turn before the turn is skipped. Default 24. */
  prazo_horas?: number
  /** Full turns sent to the narrator. Default 6. */
  recentes?: number
  /** Player order: character ids (pc). */
  ordem?: number[]
  cena_inicial?: { title?: string; text?: string }
}
/** Tokens of one turn, summed over every model call in it. */
export interface TurnUsage { input: number; output: number; cache_read: number; cache_write: number; calls: number }
```

- [ ] **Passo 5: `state.ts` e `memory.ts`**

`src/server/mesa/state.ts`:

```ts
import { db } from '../db'
import { one, parse } from '../engine/core'
import type { MesaConfig } from '../../shared/types'

export interface Mesa { campaign_id: number; config: MesaConfig; paused: boolean; cur: number | null; since: string | null; scene_id: number | null; encounter_id: number | null }

/** The autonomous-table row of a campaign; created on first read. */
export function mesaOf(campaignId: number): Mesa {
  db.prepare('INSERT OR IGNORE INTO mesas (campaign_id) VALUES (?)').run(campaignId)
  const r = one('SELECT * FROM mesas WHERE campaign_id = ?', campaignId)
  return { campaign_id: r.campaign_id, config: parse(r.config, {}), paused: !!r.paused, cur: r.cur, since: r.since, scene_id: r.scene_id, encounter_id: r.encounter_id }
}

export function saveMesa(campaignId: number, patch: Partial<Omit<Mesa, 'campaign_id'>>): Mesa {
  const m = { ...mesaOf(campaignId), ...patch }
  db.prepare('UPDATE mesas SET config = ?, paused = ?, cur = ?, since = ?, scene_id = ?, encounter_id = ? WHERE campaign_id = ?')
    .run(JSON.stringify(m.config), m.paused ? 1 : 0, m.cur, m.since, m.scene_id, m.encounter_id, campaignId)
  return mesaOf(campaignId)
}
```

`src/server/mesa/memory.ts`:

```ts
import { db } from '../db'
import { all, one, parse } from '../engine/core'

export function addFact(campaignId: number, turnId: number | null, entities: string[], text: string): number {
  return Number(db.prepare('INSERT INTO facts (campaign_id, turn_id, entities, text) VALUES (?,?,?,?)')
    .run(campaignId, turnId, JSON.stringify(entities), text).lastInsertRowid)
}

/** Facts that mention any of the names (entities or text), via FTS5. Each name is one quoted phrase, so no FTS syntax leaks in. */
export function factsFor(campaignId: number, names: string[], limit = 20): { entities: string[]; text: string }[] {
  const phrases = names.map((n) => n.replace(/"/g, ' ').trim()).filter(Boolean).map((n) => `"${n}"`)
  if (!phrases.length) return []
  const rows = all(`SELECT f.id, f.entities, f.text FROM facts_fts x JOIN facts f ON f.id = x.rowid
    WHERE facts_fts MATCH ? AND f.campaign_id = ? ORDER BY x.rank LIMIT ?`, phrases.join(' OR '), campaignId, limit)
  return rows.sort((a, b) => a.id - b.id).map((r) => ({ entities: parse(r.entities, []), text: r.text }))
}

export function addSummary(campaignId: number, kind: 'scene' | 'session' | 'story', text: string, sceneId: number | null = null) {
  db.prepare('INSERT INTO summaries (campaign_id, kind, scene_id, text) VALUES (?,?,?,?)').run(campaignId, kind, sceneId, text)
}

/** "A história até aqui": the latest story summary. */
export const story = (campaignId: number): string =>
  one("SELECT text FROM summaries WHERE campaign_id = ? AND kind = 'story' ORDER BY id DESC LIMIT 1", campaignId)?.text ?? ''

export const recentTurns = (campaignId: number, n: number): { id: number; who: string; action: string | null; narration: string | null }[] =>
  all("SELECT id, who, action, narration FROM turns WHERE campaign_id = ? AND status = 'done' ORDER BY id DESC LIMIT ?", campaignId, n).reverse()
```

Observação: um nome que vira só símbolos depois de tirar as aspas (`a*b`, `NEAR(x)`) continua seguro porque fica entre aspas, que no FTS5 é frase literal.

- [ ] **Passo 6: rodar e ver passar**

Run: `npm test 2>&1 | tail -20 && npm run typecheck`
Expected: todos passam, typecheck sem erro.

- [ ] **Passo 7: commit**

```bash
git add src/server/db.ts src/shared/types.ts src/server/mesa tests/memory.test.ts
git commit -m "Mesa: tabelas de turnos, fatos e resumos"
```

---

### Tarefa 2: motor ganha `ataque` e `iniciar_combate`; registro guarda o turno

**Arquivos:**
- Modificar: `src/server/engine/core.ts`, `src/server/engine/combat.ts`, `src/server/engine/character.ts`, `src/server/engine/index.ts`, `src/server/routes/combat.ts:24-47`, `docs/design.md` (linha das ops de `/acao`)
- Teste: `tests/attack.test.ts`

**Interfaces:**
- Consome: `combat`, `pick`, `characters`, `log`, `fail`, `int`, `one`, `all`, `parse` de `core.ts`; `advance` de `combat.ts`; `evaluate`, `rollData` de `shared/dice.ts`.
- Produz:
  - `Ctx.turnId?: number`; `log` grava `data.turn_id` quando há `turnId`.
  - `Comb` ganha `character_id: number | null; creature_id: number | null`.
  - `hurt(ctx: Ctx, c: Comb, amount: number): OpResult` (dano com armadura, mínimo 1; `dano` passa a usar).
  - `addToEncounter(encId: number, b: { creature_id?: number; character_id?: number; count?: number }): void` (lança `EngineError` com "Criatura não encontrada" / "Personagem não encontrado" / "Informe creature_id ou character_id").
  - `iniciar_combate(ctx, a: { name?: string; characters?: string[]; creatures?: { name?: string; qty?: unknown }[] }): OpResult` com `result: { encounter_id: number; order: string[] }`.
  - `rollExpr(expr: string, rng?: () => number): { total: number; dice: Die[] }` aceita `"2d6"`, `"d8+1"`, `"1d10-2"`, `"5"`.
  - `ataque(ctx, a: { attacker?: string; target?: string; skill?: string; attribute?: string; dt?: unknown; damage?: string; bonus?: unknown; modifier?: unknown; advantage?: string }, rng?): OpResult` com `result: { hit: boolean; total: number; damage?: number; hp?: number }`.
  - `OPS.ataque`, `OPS.iniciar_combate`.

- [ ] **Passo 1: escrever os testes que falham**

`tests/attack.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'attack.db')
const { app } = await import('../src/server/app')
const { ataque, rollExpr } = await import('../src/server/engine/character')
const { iniciar_combate } = await import('../src/server/engine/combat')
const { tx, EngineError } = await import('../src/server/engine/core')
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async (r: Response) => r.json() as Promise<any>
const seq = (...v: number[]) => () => v.shift() ?? 0

/** Ana (Físico d8, Luta d6, 9 PV) e o Carniçal da biblioteca (7 PV, armadura 2, dano 1d6, sem dados de perícia). */
async function mesa() {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'A' }))
  await req('POST', '/api/creatures', { system_id: 1, name: 'Carniçal', stats: { hp: 7, armor: 2, damage: '1d6' } })
  const ana = await json(await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Ana',
    data: { attributes: { fisico: 8 }, skills: { luta: 6 }, resources: { pv: { cur: 9, max: 9 } } } }))
  const ctx = { campaignId: camp.id }
  const start = tx(() => iniciar_combate(ctx, { characters: ['Ana'], creatures: [{ name: 'carnical', qty: 2 }] }))
  const combs = async () => (await json(await req('GET', `/api/combatants?encounter_id=${(start.result as any).encounter_id}`))) as any[]
  const logs = async () => (await json(await req('GET', `/api/log_entries?campaign_id=${camp.id}`))) as any[]
  return { camp, ana, ctx: { ...ctx, encounterId: (start.result as any).encounter_id }, start, combs, logs }
}

test('iniciar_combate cria o encontro com os PJs primeiro, criaturas numeradas e o primeiro ativo', async () => {
  const m = await mesa()
  assert.deepEqual((m.start.result as any).order, ['Ana', 'Carniçal 1', 'Carniçal 2'])
  const cs = await m.combs()
  assert.deepEqual(cs.map((c) => [c.name, c.hp_cur, c.hp_max, c.armor]), [['Ana', 9, 9, 0], ['Carniçal 1', 7, 7, 2], ['Carniçal 2', 7, 7, 2]])
  const enc = await json(await req('GET', `/api/encounters/${(m.start.result as any).encounter_id}`))
  assert.equal(enc.active_id, cs[0].id)
  assert.equal(m.start.entry.kind, 'combat')
})

test('iniciar_combate com criatura que não existe dá erro e não cria nada', async () => {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'B' }))
  assert.throws(() => tx(() => iniciar_combate({ campaignId: camp.id }, { creatures: [{ name: 'Dragão de Mentira' }] })), EngineError)
  assert.deepEqual(await json(await req('GET', `/api/encounters?campaign_id=${camp.id}`)), [])
})

test('ataque que acerta rola o dano e desconta a armadura', async () => {
  const m = await mesa()
  // d8 → 8, d6 → 6: total 14 contra DT 7. Dano 1d6+2 → 4+2 = 6, menos 2 de armadura = 4.
  const r = tx(() => ataque(m.ctx, { attacker: 'Ana', target: 'Carniçal 1', skill: 'Luta', dt: 7, damage: '1d6+2' }, seq(0.99, 0.99, 0.5)))
  assert.deepEqual(r.result, { hit: true, total: 14, damage: 6, hp: 3 })
  assert.equal((await m.combs())[1].hp_cur, 3)
  const kinds = (await m.logs()).map((e) => e.data.type)
  assert.deepEqual(kinds.slice(-2), ['roll', 'hp'])
})

test('ataque que erra não mexe no PV', async () => {
  const m = await mesa()
  const r = tx(() => ataque(m.ctx, { attacker: 'Ana', target: 'Carniçal 2', skill: 'Luta', dt: 'difícil', damage: '2d6' }, seq(0, 0)))
  assert.deepEqual(r.result, { hit: false, total: 2 })
  assert.equal((await m.combs())[2].hp_cur, 7)
})

test('criatura sem dados ataca com d6 + d6 e usa o dano do bestiário', async () => {
  const m = await mesa()
  const r = tx(() => ataque(m.ctx, { attacker: 'Carniçal 1', target: 'Ana', skill: 'Luta', dt: 7 }, seq(0.99, 0.99, 0.99)))
  assert.deepEqual(r.result, { hit: true, total: 12, damage: 6, hp: 3 })
})

test('ataque sem DT, sem dano ou com dano inválido dá erro', async () => {
  const m = await mesa()
  assert.throws(() => ataque(m.ctx, { attacker: 'Ana', target: 'Carniçal 1', skill: 'Luta', damage: '1d6' }), /DT/)
  assert.throws(() => ataque(m.ctx, { attacker: 'Ana', target: 'Carniçal 1', skill: 'Luta', dt: 7 }, seq(0.99, 0.99)), /dano/i)
  assert.throws(() => ataque(m.ctx, { attacker: 'Ana', target: 'Carniçal 1', skill: 'Luta', dt: 7, damage: 'muito' }, seq(0.99, 0.99)), /Dano inválido/)
})

test('rollExpr', () => {
  assert.deepEqual(rollExpr('2d6', seq(0, 0.99)), { total: 7, dice: [{ sides: 6, value: 1 }, { sides: 6, value: 6 }] })
  assert.equal(rollExpr('d8+1', seq(0.5)).total, 6)
  assert.equal(rollExpr('1d10 - 2', seq(0)).total, -1)
  assert.equal(rollExpr(' 5 ').total, 5)
  assert.throws(() => rollExpr('0d6'), /Dano inválido/)
  assert.throws(() => rollExpr('100d6'), /Dano inválido/)
})

test('o registro guarda o turno quando o contexto tem turnId', async () => {
  const m = await mesa()
  const r = tx(() => ataque({ ...m.ctx, turnId: 42 }, { attacker: 'Ana', target: 'Carniçal 1', skill: 'Luta', dt: 7, damage: '3' }, seq(0.99, 0.99)))
  assert.equal(r.entry.data.turn_id, 42)
  assert.equal((await m.logs()).filter((e) => e.data.turn_id === 42).length, 2)
})

test('/acao aceita ataque e iniciar_combate', async () => {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'C' }))
  await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Bia', data: { attributes: { fisico: 6 }, skills: { luta: 6 } } })
  const s = await req('POST', `/api/campaigns/${camp.id}/acao`, { op: 'iniciar_combate', args: { characters: ['Bia'], creatures: [{ name: 'Carniçal' }] } })
  assert.equal(s.status, 200)
  const a = await req('POST', `/api/campaigns/${camp.id}/acao`, { op: 'ataque', args: { attacker: 'Bia', target: 'Carniçal', skill: 'Luta', dt: 5, damage: '1' } })
  assert.equal(a.status, 200)
})
```

Nota: `/api/creatures` cria na biblioteca (sem `campaign_id`), por isso vários testes acham "Carniçal": `iniciar_combate` busca criaturas da campanha **ou** da biblioteca e, com nomes iguais, fica com a primeira (`ORDER BY campaign_id IS NULL, id`).

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/attack.test.ts` (`ataque`, `rollExpr`, `iniciar_combate` não exportados).

- [ ] **Passo 3: `core.ts`**

```ts
export interface Ctx { campaignId: number; sessionId?: number | null; encounterId?: number | null; cmd?: string; turnId?: number }
```

Em `log`, troque o `JSON.stringify({ ...data, cmd: ctx.cmd })` por `JSON.stringify({ ...data, cmd: ctx.cmd, turn_id: ctx.turnId })` (valores `undefined` somem no JSON, então os testes da fase 1 continuam iguais).

```ts
export interface Comb { id: number; name: string; hp_cur: number; hp_max: number; armor: number; conditions: string[]; acted: number; hidden: number; character_id: number | null; creature_id: number | null }
```

- [ ] **Passo 4: `combat.ts`**

Extraia o dano e acrescente `addToEncounter` e `iniciar_combate`:

```ts
/** Damage with armor, minimum 1, never below 0. Used by dano and ataque. */
export function hurt(ctx: Ctx, c: Comb, v: number): OpResult {
  const eff = Math.max(1, v - c.armor)
  return hp(ctx, c, Math.max(0, c.hp_cur - eff), { amount: v, armor: c.armor, sub: `${v} de dano${c.armor ? ` − ${c.armor} de armadura = ${eff}` : ''}` })
}

export function dano(ctx: Ctx, a: Amount): OpResult {
  const v = int(a.amount)
  if (v <= 0) fail('O dano precisa ser maior que zero.')
  const { rows } = combat(ctx)
  return hurt(ctx, pick(a.target ?? '', rows, (x) => x.name, 'o alvo'), v)
}

/** Adds combatants copying HP (and armor for creatures). Same rules the /encounters/:id/add route had. */
export function addToEncounter(encId: number, b: { creature_id?: number; character_id?: number; count?: number }) {
  const count = Math.min(Math.max(Math.floor(Number(b.count) || 1), 1), 50)
  let name: string, hpMax = 0, armor = 0, cur: number
  if (b.creature_id) {
    const cr = one('SELECT * FROM creatures WHERE id = ?', Number(b.creature_id))
    if (!cr) fail('Criatura não encontrada')
    const st = parse(cr.stats, {})
    name = cr.name; hpMax = Number(st.hp) || 0; armor = Number(st.armor) || 0; cur = hpMax
  } else if (b.character_id) {
    const ch = one('SELECT * FROM characters WHERE id = ?', Number(b.character_id))
    if (!ch) fail('Personagem não encontrado')
    const pv = parse(ch.data, {}).resources?.pv
    name = ch.name; hpMax = Number(pv?.max) || 0; cur = Number(pv?.cur ?? hpMax)
  } else fail('Informe creature_id ou character_id')
  let ord = one('SELECT COALESCE(MAX(ord), -1) m FROM combatants WHERE encounter_id = ?', encId).m
  const ins = db.prepare('INSERT INTO combatants (encounter_id, ord, creature_id, character_id, name, hp_cur, hp_max, armor) VALUES (?,?,?,?,?,?,?,?)')
  for (let i = 1; i <= count; i++)
    ins.run(encId, ++ord, b.creature_id ?? null, b.character_id ?? null, count > 1 ? `${name} ${i}` : name, cur, hpMax, armor)
}

/** Creates an encounter: the listed PCs in order, then the creatures (campaign or library) numbered by quantity. */
export function iniciar_combate(ctx: Ctx, a: { name?: string; characters?: string[]; creatures?: { name?: string; qty?: unknown }[] }): OpResult {
  const creatures = Array.isArray(a.creatures) ? a.creatures : []
  if (!creatures.length) fail('Informe as criaturas do combate.')
  const pcs = (Array.isArray(a.characters) ? a.characters : []).map((n) => character(ctx, n))
  const pool = all('SELECT id, name FROM creatures WHERE campaign_id = ? OR campaign_id IS NULL ORDER BY campaign_id IS NULL, id', ctx.campaignId)
  const picked = creatures.map((c) => ({ cr: pickFirst(String(c.name ?? ''), pool), qty: c.qty == null ? 1 : int(c.qty) }))
  for (const p of picked) if (p.qty < 1 || p.qty > 20) fail('A quantidade de criaturas vai de 1 a 20.')
  const name = a.name?.trim() || 'Combate'
  const encId = Number(db.prepare('INSERT INTO encounters (campaign_id, name) VALUES (?, ?)').run(ctx.campaignId, name).lastInsertRowid)
  for (const p of pcs) addToEncounter(encId, { character_id: p.id })
  for (const p of picked) addToEncounter(encId, { creature_id: p.cr.id, count: p.qty })
  advance(encId)
  const order = combatants(encId).map((c) => c.name)
  return { result: { encounter_id: encId, order }, entry: log({ ...ctx, encounterId: encId }, 'combat', `Combate: ${name}`, { type: 'combat_start', encounter_id: encId, order }) }
}

/** Like pick, but equal names (campaign copy + library original) resolve to the first instead of asking. */
function pickFirst(q: string, pool: { id: number; name: string }[]) {
  const k = norm(q)
  const exact = pool.find((x) => norm(x.name) === k)
  return exact ?? pick(q, pool.filter((x, i) => pool.findIndex((y) => norm(y.name) === norm(x.name)) === i), (x) => x.name, 'a criatura')
}
```

Importe `all`, `character`, `parse` de `./core` (o arquivo já importa os outros).

Em `src/server/routes/combat.ts`, a rota `/encounters/:id/add` passa a ser:

```ts
  api.post('/encounters/:id/add', async (c) => {
    const id = Number(c.req.param('id'))
    if (!one('SELECT id FROM encounters WHERE id = ?', id)) return c.json({ error: 'Encontro não encontrado' }, 404)
    const b = await c.req.json().catch(() => ({}))
    try { tx(() => addToEncounter(id, b)) }
    catch (e) {
      if (!(e instanceof EngineError)) throw e
      return c.json({ error: e.message }, /não encontrad/.test(e.message) ? 404 : 400)
    }
    return c.json(encounterOut(id), 201)
  })
```

(importe `addToEncounter` de `../engine/combat` e `EngineError` de `../engine/core`). `tests/combat.test.ts` continua passando sem mudança.

- [ ] **Passo 5: `character.ts`**

Troque `teste` por um núcleo que recebe a ficha, e acrescente `rollExpr` e `ataque`:

```ts
type Sheet = { attributes?: Record<string, number>; skills?: Record<string, number> }
type CheckArgs = { skill?: string; attribute?: string; dt?: unknown; bonus?: unknown; modifier?: unknown; advantage?: string }

/** Rolls a check for anyone with a sheet. `fallback` is the pool used when the sheet has no die (creatures without stats). */
function check(ctx: Ctx, who: string, sheet: Sheet, a: CheckArgs, rng: () => number, fallback?: number[]): OpResult & { result: RollResult } {
  // corpo do teste atual, trocando p.name por who e p.data por sheet; na montagem do pool:
  //   if (!sides.length && fallback) sides = [...fallback]
  //   if (!sides.length) fail(`${who} não tem dado em ${label}.`)
}

export function teste(ctx: Ctx, a: CheckArgs & { character?: string }, rng: () => number = Math.random): OpResult {
  const p = character(ctx, a.character)
  return check(ctx, p.name, p.data, a, rng)
}

/** "2d6", "d8+1", "1d10-2" or a plain number. The server rolls; the narrator never adds. */
export function rollExpr(expr: string, rng: () => number = Math.random): { total: number; dice: Die[] } {
  const s = String(expr ?? '').trim()
  if (/^[+-]?\d+$/.test(s)) return { total: Number(s), dice: [] }
  const m = /^(\d*)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?$/i.exec(s)
  const n = m ? Number(m[1] || 1) : 0, sides = m ? Number(m[2]) : 0
  if (!m || n < 1 || n > 20 || sides < 2 || sides > 100) fail('Dano inválido: use 2d6, d8+1 ou um número.')
  const dice = Array.from({ length: n }, () => ({ sides, value: 1 + Math.floor(rng() * sides) }))
  const mod = m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0
  return { total: dice.reduce((t, d) => t + d.value, 0) + mod, dice }
}

/** Attack in the active encounter: a check against the DT, then rolled damage through hurt() (armor applies). */
export function ataque(ctx: Ctx, a: CheckArgs & { attacker?: string; target?: string; damage?: string }, rng: () => number = Math.random): OpResult {
  const { rows } = combat(ctx)
  const atk = pick(String(a.attacker ?? ''), rows, (x) => x.name, 'o atacante')
  const tgt = pick(String(a.target ?? ''), rows, (x) => x.name, 'o alvo')
  if (a.dt == null || a.dt === '') fail('Informe a DT do ataque.')
  const cr = atk.creature_id ? one('SELECT stats FROM creatures WHERE id = ?', atk.creature_id) : undefined
  const st = cr ? parse(cr.stats, {}) : {}
  const sheet: Sheet = atk.character_id ? characters(ctx.campaignId).find((c) => c.id === atk.character_id)?.data ?? {} : st
  // ponytail: criatura sem dados no bestiário rola d6 + d6; trocar pelo dado do tier quando o bestiário tiver dados por criatura.
  const roll = check(ctx, atk.name, sheet, a, rng, atk.creature_id ? [6, 6] : undefined)
  if (!roll.result.success) return { entry: roll.entry, result: { hit: false, total: roll.result.total } }
  const expr = a.damage ?? st.damage
  if (!expr) fail('Informe o dano do ataque (ex.: 2d6).')
  const dmg = rollExpr(expr, rng)
  const hit = hurt(ctx, tgt, Math.max(1, dmg.total))
  return { entry: hit.entry, result: { hit: true, total: roll.result.total, damage: dmg.total, hp: hit.entry.data.after } }
}
```

Importe `combat`, `one`, `parse`, `characters` de `./core`, `hurt` de `./combat`, e os tipos `Die`, `RollResult` de `../../shared/types`.

Atenção à ordem dos dados no `rng` do teste "acerta": `check` sorteia os dados do pool primeiro (atributo, depois perícia), e só depois `rollExpr` sorteia o dano.

- [ ] **Passo 6: `engine/index.ts`**

```ts
import { ataque, dar_item, dar_xp, teste, tirar_item } from './character'
import { cond, cura, dano, iniciar_combate, pv, turno } from './combat'

export const OPS: Record<string, (ctx: Ctx, args: any) => OpResult> = {
  dano, cura, pv, cond, turno, dar_item, tirar_item, dar_xp, iniciar_combate,
  teste: (ctx, a) => teste(ctx, a), ataque: (ctx, a) => ataque(ctx, a),
}
```

Em `docs/design.md`, na linha do `/acao`, a lista de ops passa a terminar em `teste, ataque, iniciar_combate`, e acrescente embaixo do parágrafo do `teste`:

```
`ataque` recebe `{ attacker, target, skill?, attribute?, dt, damage?, bonus?, modifier?, advantage? }`: rola o teste do atacante (ficha do PJ ou dados da criatura; criatura sem dados rola d6 + d6) e, se passar da DT, rola o dano (`"2d6"`, `"d8+1"`, ou o dano do bestiário) e aplica com armadura. `iniciar_combate` recebe `{ name?, characters: [nomes], creatures: [{ name, qty? }] }` e cria o encontro com os PJs primeiro.
```

- [ ] **Passo 7: rodar e ver passar**

Run: `npm test 2>&1 | tail -20 && npm run typecheck`
Expected: todos passam (inclusive `engine.test.ts` e `combat.test.ts` da fase 1).

- [ ] **Passo 8: commit**

```bash
git add src/server/engine src/server/routes/combat.ts docs/design.md tests/attack.test.ts
git commit -m "Motor: ataque e iniciar_combate"
```

---

### Tarefa 3: provedor do narrador (SDK da Anthropic e provedor falso)

**Arquivos:**
- Modificar: `package.json`, `package-lock.json` (via `npm install @anthropic-ai/sdk`)
- Criar: `src/server/mesa/provider.ts`
- Teste: `tests/provider.test.ts`

**Interfaces:**
- Produz:
  - `interface NarratorRequest { system: Anthropic.TextBlockParam[]; tools: Anthropic.Tool[]; messages: Anthropic.MessageParam[] }`
  - `type NarratorReply = Pick<Anthropic.Message, 'content' | 'stop_reason' | 'usage'>`
  - `type Provider = (req: NarratorRequest) => Promise<NarratorReply>`
  - `MODEL: string` (`process.env.FABLELIGHT_MODELO || 'claude-haiku-5-5'`)
  - `anthropicRequest(req): Anthropic.MessageCreateParamsNonStreaming`, `anthropicProvider: Provider`
  - `reply.tool(name, input, id?) : NarratorReply`, `reply.tools([[name, input], ...])`, `reply.text(t): NarratorReply`
  - `fakeProvider(script: NarratorReply[] | ((req: NarratorRequest, i: number) => NarratorReply)): Provider & { calls: NarratorRequest[] }` (lança "Roteiro do narrador falso acabou." quando a lista acaba)
  - `echoProvider: Provider`: lê a ação (último bloco de texto da primeira mensagem do usuário, depois de `Ação: `); cada linha `!ferramenta {json}` vira uma chamada; sem linhas `!`, ou depois dos resultados, devolve texto `(narrador falso) ...`.
  - `getProvider(): Provider`, `setProvider(p: Provider): void` (padrão: `echoProvider` se `FABLELIGHT_NARRADOR === 'falso'`, senão `anthropicProvider`)

- [ ] **Passo 1: instalar o SDK**

Run: `npm install @anthropic-ai/sdk`
Expected: `package.json` ganha `"@anthropic-ai/sdk"` em `dependencies`.

- [ ] **Passo 2: escrever os testes que falham**

`tests/provider.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anthropicRequest, echoProvider, fakeProvider, reply, MODEL } from '../src/server/mesa/provider'
import type { NarratorRequest } from '../src/server/mesa/provider'

const req = (action: string, extra: NarratorRequest['messages'] = []): NarratorRequest => ({
  system: [{ type: 'text', text: 'fixo', cache_control: { type: 'ephemeral' } }],
  tools: [{ name: 'teste', description: 'd', input_schema: { type: 'object', properties: {} } }],
  messages: [{ role: 'user', content: [{ type: 'text', text: 'contexto' }, { type: 'text', text: `Vez de Ana. Ação: ${action}` }] }, ...extra],
})

test('anthropicRequest usa Haiku 5.5, esforço baixo e cache automático', () => {
  const r = anthropicRequest(req('olhar'))
  assert.equal(MODEL, 'claude-haiku-5-5')
  assert.equal(r.model, 'claude-haiku-5-5')
  assert.deepEqual(r.cache_control, { type: 'ephemeral' })
  assert.deepEqual(r.output_config, { effort: 'low' })
  assert.equal(r.tools?.length, 1)
  assert.equal('tools' in anthropicRequest({ ...req('x'), tools: [] }), false)
})

test('fakeProvider devolve o roteiro em ordem, guarda as chamadas e avisa quando acaba', async () => {
  const p = fakeProvider([reply.tool('teste', { character: 'Ana' }), reply.text('fim')])
  const a = await p(req('x'))
  assert.equal(a.stop_reason, 'tool_use')
  assert.deepEqual((a.content[0] as any).input, { character: 'Ana' })
  assert.equal(((await p(req('y'))).content[0] as any).text, 'fim')
  assert.equal(p.calls.length, 2)
  await assert.rejects(p(req('z')), /acabou/)
})

test('echoProvider transforma linhas "!ferramenta {json}" em chamadas', async () => {
  const r = await echoProvider(req('Ataco o carniçal\n!ataque {"attacker":"Ana","target":"Carniçal","dt":7}\n!registrar_fato {"entities":["Ana"],"text":"lutou"}'))
  assert.equal(r.stop_reason, 'tool_use')
  assert.deepEqual(r.content.map((b: any) => [b.type, b.name]), [['tool_use', 'ataque'], ['tool_use', 'registrar_fato']])
  assert.deepEqual((r.content[0] as any).input, { attacker: 'Ana', target: 'Carniçal', dt: 7 })
})

test('echoProvider narra a ação quando não há ferramenta e resume os resultados depois delas', async () => {
  const plain = await echoProvider(req('Abro a porta'))
  assert.equal(plain.stop_reason, 'end_turn')
  assert.match((plain.content[0] as any).text, /narrador falso.*Abro a porta/)
  const after = await echoProvider(req('x', [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'teste', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"ok":"Teste de Luta: 9"}' }] },
  ]))
  assert.match((after.content[0] as any).text, /Teste de Luta: 9/)
})

test('echoProvider com JSON quebrado devolve a chamada com input vazio (o motor recusa)', async () => {
  const r = await echoProvider(req('!teste {quebrado'))
  assert.deepEqual((r.content[0] as any).input, {})
})
```

- [ ] **Passo 3: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/provider.test.ts` (módulo não existe).

- [ ] **Passo 4: `provider.ts`**

```ts
import Anthropic from '@anthropic-ai/sdk'

export interface NarratorRequest { system: Anthropic.TextBlockParam[]; tools: Anthropic.Tool[]; messages: Anthropic.MessageParam[] }
export type NarratorReply = Pick<Anthropic.Message, 'content' | 'stop_reason' | 'usage'>
/** The only door to a model. Swap it to change provider. */
export type Provider = (req: NarratorRequest) => Promise<NarratorReply>

export const MODEL = process.env.FABLELIGHT_MODELO || 'claude-haiku-5-5'

/** Request body: cheap model, low effort, automatic cache breakpoint on the growing messages
 *  (the context builder already marks the fixed system block and the story block). */
export function anthropicRequest(req: NarratorRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: MODEL, max_tokens: 16000, output_config: { effort: 'low' }, cache_control: { type: 'ephemeral' },
    system: req.system, messages: req.messages, ...(req.tools.length ? { tools: req.tools } : {}),
  }
}

let client: Anthropic | undefined
/** Reads ANTHROPIC_API_KEY or the `ant auth login` profile. */
export const anthropicProvider: Provider = (req) => (client ??= new Anthropic()).messages.create(anthropicRequest(req))

const usage0 = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } as Anthropic.Usage
let n = 0
export const reply = {
  tools: (calls: [string, unknown][]): NarratorReply => ({
    stop_reason: 'tool_use', usage: { ...usage0 },
    content: calls.map(([name, input]) => ({ type: 'tool_use', id: `falso_${++n}`, name, input }) as Anthropic.ToolUseBlock),
  }),
  tool: (name: string, input: unknown): NarratorReply => reply.tools([[name, input]]),
  text: (text: string): NarratorReply => ({ stop_reason: 'end_turn', usage: { ...usage0 }, content: [{ type: 'text', text, citations: null } as Anthropic.TextBlock] }),
}

/** Scripted narrator for tests: a list of replies in order, or a function of the request. */
export function fakeProvider(script: NarratorReply[] | ((req: NarratorRequest, i: number) => NarratorReply)) {
  const calls: NarratorRequest[] = []
  const p = async (req: NarratorRequest) => {
    calls.push(structuredClone(req))
    if (typeof script === 'function') return script(req, calls.length - 1)
    const r = script[calls.length - 1]
    if (!r) throw new Error('Roteiro do narrador falso acabou.')
    return r
  }
  return Object.assign(p, { calls })
}

const textOf = (c: Anthropic.MessageParam['content']) => typeof c === 'string' ? c : c.map((b) => (b.type === 'text' ? b.text : '')).join('\n')

/** Local narrator for manual and visual tests (FABLELIGHT_NARRADOR=falso). Lines "!tool {json}" in the action become tool calls. */
export const echoProvider: Provider = async (req) => {
  const last = req.messages[req.messages.length - 1]
  if (req.messages.length > 1 && Array.isArray(last.content)) {
    const results = last.content.map((b) => (b.type === 'tool_result' ? (typeof b.content === 'string' ? b.content : '') : '')).filter(Boolean)
    return reply.text(`(narrador falso) Resultado: ${results.join(' · ')}`)
  }
  const action = textOf(req.messages[0].content).split('Ação: ').pop() ?? ''
  const calls = [...action.matchAll(/^!(\w+)\s*(.*)$/gm)].map(([, name, json]) => {
    try { return [name, JSON.parse(json || '{}')] as [string, unknown] } catch { return [name, {}] as [string, unknown] }
  })
  return calls.length ? reply.tools(calls) : reply.text(`(narrador falso) Você fez: ${action.trim()}`)
}

let current: Provider = process.env.FABLELIGHT_NARRADOR === 'falso' ? echoProvider : anthropicProvider
export const getProvider = () => current
export const setProvider = (p: Provider) => { current = p }
```

Se o `tsc` reclamar de algum campo do SDK (por exemplo `output_config` ou `cache_control` no topo), confira o tipo `MessageCreateParamsNonStreaming` instalado em `node_modules/@anthropic-ai/sdk/resources/messages/messages.d.ts` e ajuste os nomes conforme o SDK; não troque por `fetch`.

- [ ] **Passo 5: rodar e ver passar**

Run: `npm test 2>&1 | tail -20 && npm run typecheck`
Expected: todos passam.

- [ ] **Passo 6: commit**

```bash
git add package.json package-lock.json src/server/mesa/provider.ts tests/provider.test.ts
git commit -m "Mesa: provedor do narrador (Claude Haiku 5.5) e provedor falso"
```

---

### Tarefa 4: narrador (contexto, ferramentas e laço)

**Arquivos:**
- Criar: `src/server/mesa/narrator.ts`
- Teste: `tests/narrator.test.ts`

**Interfaces:**
- Consome: `mesaOf`, `saveMesa` (Tarefa 1); `addFact`, `factsFor`, `addSummary`, `story`, `recentTurns` (Tarefa 1); `OPS`, `dano`, `cura`, `pv`, `cond`, `iniciar_combate` do motor (Tarefa 2); `NarratorRequest`, `Provider` (Tarefa 3); `tx`, `log`, `fail`, `int`, `one`, `all`, `parse`, `characters`, `combatants`, `systemOf`, `EngineError`, `Ctx` de `engine/core.ts`.
- Produz:
  - `TOOLS: Anthropic.Tool[]` com, nesta ordem: `teste`, `ataque`, `dano`, `cura`, `condicao`, `dar_item`, `tirar_item`, `dar_xp`, `iniciar_combate`, `buscar_regra`, `registrar_fato`, `encerrar_cena`.
  - `buildContext(campaignId: number, who: string, action: string): NarratorRequest`
  - `narrate(ctx: Ctx & { turnId: number }, req: NarratorRequest, provider: Provider): Promise<{ narration: string; usage: TurnUsage; sceneClosed: boolean; combatStarted: boolean }>`
  - `rewriteStory(campaignId: number, provider: Provider): Promise<TurnUsage>`
  - `MAX_CALLS = 8`

- [ ] **Passo 1: escrever os testes que falham**

`tests/narrator.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'narrator.db')
const { app } = await import('../src/server/app')
const { db } = await import('../src/server/db')
const { buildContext, narrate, rewriteStory, TOOLS, MAX_CALLS } = await import('../src/server/mesa/narrator')
const { fakeProvider, reply } = await import('../src/server/mesa/provider')
const { mesaOf, saveMesa } = await import('../src/server/mesa/state')
const { addFact, story } = await import('../src/server/mesa/memory')
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async (r: Response) => r.json() as Promise<any>

/** Campanha com Ana e Bruno na ordem, uma cena aberta e um turno "running" para o narrador usar. */
async function mesa() {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'N', description: 'Fronteira gelada' }))
  const ana = await json(await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Ana', data: { attributes: { mente: 8 }, skills: { percepcao: 6 }, resources: { pv: { cur: 9, max: 9 } }, xp: 0 } }))
  const bruno = await json(await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Bruno', data: { resources: { pv: { cur: 6, max: 6 } } } }))
  await req('POST', '/api/creatures', { system_id: 1, name: 'Lobo', stats: { hp: 5, armor: 0, damage: '1d4' } })
  const scene = await json(await req('POST', '/api/scenes', { campaign_id: camp.id, title: 'A estrada', read_aloud: 'Neve e silêncio.' }))
  saveMesa(camp.id, { config: { tom: 'sombrio', ordem: [ana.id, bruno.id] }, cur: ana.id, scene_id: scene.id })
  const turn = () => Number(db.prepare("INSERT INTO turns (campaign_id, character_id, who, action) VALUES (?,?,?,?)").run(camp.id, ana.id, 'Ana', 'x').lastInsertRowid)
  const logs = async () => (await json(await req('GET', `/api/log_entries?campaign_id=${camp.id}`))) as any[]
  const char = async (id: number) => json(await req('GET', `/api/characters/${id}`))
  return { camp, ana, bruno, scene, turn, logs, char }
}

test('as ferramentas são as da spec, em ordem fixa', () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ['teste', 'ataque', 'dano', 'cura', 'condicao', 'dar_item', 'tirar_item', 'dar_xp', 'iniciar_combate', 'buscar_regra', 'registrar_fato', 'encerrar_cena'])
})

test('contexto: bloco fixo igual entre turnos, ação só no último bloco, fatos das entidades presentes', async () => {
  const m = await mesa()
  addFact(m.camp.id, null, ['Ana'], 'deve um favor ao ferreiro')
  addFact(m.camp.id, null, ['Garrosh'], 'não está aqui')
  const a = buildContext(m.camp.id, 'Ana', 'olho a estrada')
  const b = buildContext(m.camp.id, 'Bruno', 'acendo a tocha')
  assert.deepEqual(a.system, b.system)
  assert.deepEqual(a.system.map((s) => !!s.cache_control), [true, true])
  assert.match(a.system[0].text, /sombrio/)
  assert.match(a.system[0].text, /Percepção/)
  assert.match(a.system[1].text, /história até aqui/i)
  const blocks = a.messages[0].content as any[]
  assert.equal(blocks.length, 2)
  assert.equal(blocks[1].text, 'Vez de Ana. Ação: olho a estrada')
  assert.match(blocks[0].text, /A estrada/)
  assert.match(blocks[0].text, /deve um favor ao ferreiro/)
  assert.doesNotMatch(blocks[0].text, /não está aqui/)
  assert.doesNotMatch(blocks[0].text, /olho a estrada/)
})

test('narrate executa a ferramenta, grava com turn_id e soma os tokens', async () => {
  const m = await mesa()
  const turnId = m.turn()
  const p = fakeProvider([
    { ...reply.tool('dar_xp', { character: 'Ana', amount: 2 }), usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 5 } as any },
    { ...reply.text('Você aprende algo.'), usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 60, cache_creation_input_tokens: 0 } as any },
  ])
  const r = await narrate({ campaignId: m.camp.id, turnId }, buildContext(m.camp.id, 'Ana', 'estudo'), p)
  assert.equal(r.narration, 'Você aprende algo.')
  assert.deepEqual(r.usage, { input: 220, output: 40, cache_read: 110, cache_write: 5, calls: 2 })
  assert.equal((await m.char(m.ana.id)).data.xp, 2)
  assert.equal((await m.logs()).at(-1).data.turn_id, turnId)
  const second = p.calls[1].messages
  assert.equal(second.length, 3)
  assert.match(JSON.stringify(second[2]), /tool_result/)
})

test('um erro volta para o narrador corrigir; a correção vale', async () => {
  const m = await mesa()
  const p = fakeProvider([reply.tool('dar_xp', { character: 'Zé', amount: 1 }), reply.tool('dar_xp', { character: 'Ana', amount: 1 }), reply.text('ok')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  const err = JSON.stringify(p.calls[1].messages.at(-1))
  assert.match(err, /is_error/)
  assert.match(err, /Corrija/)
  assert.equal((await m.char(m.ana.id)).data.xp, 1)
  assert.equal((await m.logs()).filter((e) => e.data.type === 'narrador_erro').length, 1)
})

test('no segundo erro as ferramentas travam e o turno segue sem efeito mecânico', async () => {
  const m = await mesa()
  const p = fakeProvider([reply.tool('dar_xp', { character: 'Zé', amount: 1 }), reply.tool('dar_xp', { amount: 'muito' }), reply.tool('dar_xp', { character: 'Ana', amount: 5 }), reply.text('Nada acontece.')])
  const r = await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.equal(r.narration, 'Nada acontece.')
  assert.match(JSON.stringify(p.calls[2].messages.at(-1)), /sem efeito mecânico/)
  assert.equal((await m.char(m.ana.id)).data.xp, 0)
  // Só erros de verdade vão para o registro: a chamada travada não roda nem registra.
  assert.equal((await m.logs()).filter((e) => e.data.type === 'narrador_erro').length, 2)
})

test('dano e cura fora de combate mexem no PV da ficha; dentro, no combatente', async () => {
  const m = await mesa()
  const p = fakeProvider([reply.tool('dano', { target: 'Ana', amount: 3 }), reply.text('Ai.')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.equal((await m.char(m.ana.id)).data.resources.pv.cur, 6)
  const q = fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.tool('dano', { target: 'Lobo', amount: 2 }), reply.text('Luta!')])
  const r = await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), q)
  assert.equal(r.combatStarted, true)
  const enc = mesaOf(m.camp.id).encounter_id!
  const cs = await json(await req('GET', `/api/combatants?encounter_id=${enc}`))
  assert.deepEqual(cs.map((c: any) => [c.name, c.hp_cur]), [['Ana', 6], ['Bruno', 6], ['Lobo', 3]])
})

test('condicao fora de combate é erro', async () => {
  const m = await mesa()
  const p = fakeProvider([reply.tool('condicao', { target: 'Ana', cond: 'Caído' }), reply.text('.')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.match(JSON.stringify(p.calls[1].messages.at(-1)), /combate/)
})

test('registrar_fato grava com o turno; encerrar_cena resume, abre a próxima cena e reescreve a história', async () => {
  const m = await mesa()
  const turnId = m.turn()
  const p = fakeProvider([
    reply.tools([['registrar_fato', { entities: ['Ana', 'Ferreiro'], text: 'Ana pagou a dívida' }], ['encerrar_cena', { summary: 'O grupo cruzou a estrada.', next_title: 'O forte', next_text: 'Muralhas negras.' }]]),
    reply.text('Fim da cena.'),
    reply.text('Ana e Bruno cruzaram a estrada gelada até o forte.'),
  ])
  const r = await narrate({ campaignId: m.camp.id, turnId }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.equal(r.sceneClosed, true)
  const facts = await json(await req('GET', `/api/facts?campaign_id=${m.camp.id}`))
  assert.deepEqual(facts.map((f: any) => [f.turn_id, f.entities]), [[turnId, ['Ana', 'Ferreiro']]])
  const sc = await json(await req('GET', `/api/scenes/${mesaOf(m.camp.id).scene_id}`))
  assert.equal(sc.title, 'O forte')
  const usage = await rewriteStory(m.camp.id, p)
  assert.equal(usage.calls, 1)
  assert.equal(story(m.camp.id), 'Ana e Bruno cruzaram a estrada gelada até o forte.')
  assert.match(JSON.stringify(p.calls[2]), /O grupo cruzou a estrada/)
  assert.match(buildContext(m.camp.id, 'Ana', 'y').system[1].text, /até o forte/)
})

test('buscar_regra procura nos livros do sistema', async () => {
  const m = await mesa()
  const b = await json(await req('POST', '/api/books', { system_id: 1, title: 'Regras' }))
  db.prepare('INSERT INTO book_chunks (book_id, ord, heading, text) VALUES (?,?,?,?)').run(b.id, 0, 'Furtividade', 'Para se esconder, role Ladinagem contra a Percepção do guarda.')
  const p = fakeProvider([reply.tool('buscar_regra', { query: 'esconder' }), reply.text('.')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.match(JSON.stringify(p.calls[1].messages.at(-1)), /Ladinagem contra a Percep/)
})

test('modelo que só chama ferramenta para em MAX_CALLS e registra o erro', async () => {
  const m = await mesa()
  const p = fakeProvider(() => reply.tool('buscar_regra', { query: 'nada' }))
  const r = await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.equal(p.calls.length, MAX_CALLS)
  assert.equal(r.narration, '')
  assert.ok((await m.logs()).some((e) => e.data.type === 'narrador_erro' && /chamadas/.test(e.text)))
})

test('ferramenta desconhecida é erro do narrador', async () => {
  const m = await mesa()
  const p = fakeProvider([reply.tool('explodir', {}), reply.text('.')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.match(JSON.stringify(p.calls[1].messages.at(-1)), /Ferramenta desconhecida/)
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/narrator.test.ts` (módulo não existe).

- [ ] **Passo 3: `narrator.ts`**

```ts
import type Anthropic from '@anthropic-ai/sdk'
import { db } from '../db'
import { OPS } from '../engine'
import { cond, cura, dano, iniciar_combate, pv } from '../engine/combat'
import { all, characters, combatants, fail, int, log, one, parse, systemOf, tx, type Ctx, type OpResult } from '../engine/core'
import { norm } from '../../shared/text'
import type { TurnUsage } from '../../shared/types'
import { addFact, addSummary, factsFor, recentTurns, story } from './memory'
import { mesaOf, saveMesa } from './state'
import type { NarratorRequest, Provider } from './provider'

export const MAX_CALLS = 8

const RULES = `Você é o narrador de uma campanha de RPG de mesa jogada por texto, de forma assíncrona: um jogador por vez manda a ação do personagem dele.

Regras:
- Você nunca faz conta nem inventa número. Testes, ataques, dano, cura, condições, itens e XP passam pelas ferramentas; use o resultado que elas devolvem.
- Peça teste só quando houver risco ou incerteza. Escolha a DT pelas dificuldades do sistema.
- Se uma ferramenta devolver erro, corrija os argumentos e tente de novo uma vez. Se errar de novo, narre sem efeito mecânico.
- Registre com registrar_fato o que precisa ser lembrado depois: atitudes de NPCs, promessas, dívidas, segredos revelados, lugares descobertos.
- Quando a cena acabar (o grupo sai do lugar, o objetivo foi cumprido ou falhou), chame encerrar_cena com o resumo e a próxima cena.
- Em combate, quando a vez for de um NPC, decida o que ele faz e resolva com as ferramentas.
- Nunca decida o que os personagens dos jogadores fazem, falam ou sentem além da ação que o jogador mandou.
- Depois das ferramentas, escreva a narração em português, em segunda pessoa para o jogador da vez, com até 150 palavras, e termine com a cena aberta para o próximo jogador.
- Respeite o tom e os limites de conteúdo da campanha.`

const STORY_RULES = `Você mantém "a história até aqui" de uma campanha de RPG. Reescreva o texto juntando a história anterior e o resumo da cena que acabou. Português, terceira pessoa, até 300 palavras, só fatos que importam para o futuro: quem, onde, o que mudou, o que ficou pendente. Responda só com o texto novo.`

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object' as const, properties, required })
const s = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'integer', description })
const check = { skill: s('Perícia, ex.: Percepção'), attribute: s('Atributo, se não houver perícia'), dt: s('DT: número ou nome da dificuldade (Fácil, Padrão, Difícil...)'), bonus: s('Dado de bônus, ex.: d4 (só sistemas de pool)'), modifier: n('Modificador (sistemas d20)'), advantage: { type: 'string', enum: ['adv', 'dis'] } }

export const TOOLS: Anthropic.Tool[] = [
  { name: 'teste', description: 'Teste de perícia ou atributo de um personagem. O servidor rola os dados.', input_schema: obj({ character: s('Nome do personagem'), ...check }, ['character']) },
  { name: 'ataque', description: 'Ataque em combate: rola o teste do atacante contra a DT e, se acertar, rola e aplica o dano com armadura.', input_schema: obj({ attacker: s('Combatente que ataca'), target: s('Combatente alvo'), ...check, damage: s('Dano, ex.: 2d6 ou d8+1; sem ele usa o dano da criatura') }, ['attacker', 'target', 'dt']) },
  { name: 'dano', description: 'Dano direto (queda, armadilha, veneno). Em combate desconta a armadura do combatente; fora de combate tira PV da ficha.', input_schema: obj({ target: s('Nome'), amount: n('Quanto') }, ['target', 'amount']) },
  { name: 'cura', description: 'Cura PV, até o máximo.', input_schema: obj({ target: s('Nome'), amount: n('Quanto') }, ['target', 'amount']) },
  { name: 'condicao', description: 'Liga ou desliga uma condição de um combatente (só em combate).', input_schema: obj({ target: s('Combatente'), cond: s('Condição do sistema') }, ['target', 'cond']) },
  { name: 'dar_item', description: 'Dá um item ao personagem.', input_schema: obj({ character: s('Nome'), name: s('Item'), qty: n('Quantidade, padrão 1'), notes: s('Observação') }, ['character', 'name']) },
  { name: 'tirar_item', description: 'Tira um item do personagem (gastou, perdeu, entregou).', input_schema: obj({ character: s('Nome'), name: s('Item'), qty: n('Quantidade, padrão 1') }, ['character', 'name']) },
  { name: 'dar_xp', description: 'Dá XP a um personagem.', input_schema: obj({ character: s('Nome'), amount: n('XP') }, ['character', 'amount']) },
  { name: 'iniciar_combate', description: 'Começa um combate com criaturas do bestiário. Os personagens dos jogadores entram sozinhos.', input_schema: obj({ name: s('Nome do combate'), creatures: { type: 'array', items: obj({ name: s('Criatura do bestiário'), qty: n('Quantas') }, ['name']) } }, ['creatures']) },
  { name: 'buscar_regra', description: 'Busca nos livros de regras do sistema.', input_schema: obj({ query: s('Palavras da regra') }, ['query']) },
  { name: 'registrar_fato', description: 'Guarda um fato para lembrar nas próximas cenas.', input_schema: obj({ entities: { type: 'array', items: { type: 'string' }, description: 'Nomes de quem ou do que o fato fala' }, text: s('O fato, em uma frase') }, ['entities', 'text']) },
  { name: 'encerrar_cena', description: 'Encerra a cena atual com um resumo e abre a próxima.', input_schema: obj({ summary: s('Resumo da cena que acabou'), next_title: s('Título da próxima cena'), next_text: s('Abertura da próxima cena') }, ['summary', 'next_title']) },
]

type Exec = (ctx: Ctx, a: any) => unknown
const out = (r: OpResult) => ({ ok: r.entry.text, ...(r.result !== undefined ? { result: r.result } : {}) })
const inCombat = (ctx: Ctx) => mesaOf(ctx.campaignId).encounter_id
const positive = (v: unknown) => { const x = int(v); if (x <= 0) fail('O valor precisa ser maior que zero.'); return x }
const orderNames = (cid: number) => { const chars = characters(cid); return (mesaOf(cid).config.ordem ?? []).map((id) => chars.find((c) => c.id === id)?.name).filter((x): x is string => !!x) }

function bookRules(cid: number, q: string) {
  const words = String(q ?? '').match(/[\p{L}\p{N}]+/gu) ?? []
  if (!words.length) fail('Informe o que buscar.')
  const sys = one('SELECT system_id FROM campaigns WHERE id = ?', cid).system_id
  return all(`SELECT b.title, c.heading, c.text FROM book_fts f JOIN book_chunks c ON c.id = f.rowid JOIN books b ON b.id = c.book_id
    WHERE book_fts MATCH ? AND (b.campaign_id = ? OR (b.campaign_id IS NULL AND (b.system_id IS NULL OR b.system_id = ?)))
    ORDER BY f.rank LIMIT 3`, words.map((w) => `"${w}"*`).join(' '), cid, sys)
    .map((r) => ({ livro: r.title, secao: r.heading, texto: String(r.text).slice(0, 1500) }))
}

const EXEC: Record<string, Exec> = {
  teste: (ctx, a) => out(OPS.teste(ctx, a)),
  ataque: (ctx, a) => out(OPS.ataque(ctx, a)),
  dano: (ctx, a) => out(inCombat(ctx) ? dano(ctx, a) : pv(ctx, { target: a.target, amount: -positive(a.amount) })),
  cura: (ctx, a) => out(inCombat(ctx) ? cura(ctx, a) : pv(ctx, { target: a.target, amount: positive(a.amount) })),
  condicao: (ctx, a) => { if (!inCombat(ctx)) fail('Condição só vale em combate.'); return out(cond(ctx, { target: a.target, cond: a.cond })) },
  dar_item: (ctx, a) => out(OPS.dar_item(ctx, a)),
  tirar_item: (ctx, a) => out(OPS.tirar_item(ctx, a)),
  dar_xp: (ctx, a) => out(OPS.dar_xp(ctx, a)),
  iniciar_combate: (ctx, a) => {
    if (inCombat(ctx)) fail('Já há um combate em andamento.')
    const r = iniciar_combate(ctx, { name: a.name, creatures: a.creatures, characters: orderNames(ctx.campaignId) })
    saveMesa(ctx.campaignId, { encounter_id: (r.result as any).encounter_id })
    return out(r)
  },
  buscar_regra: (ctx, a) => bookRules(ctx.campaignId, a.query),
  registrar_fato: (ctx, a) => {
    const entities = Array.isArray(a.entities) ? a.entities.map(String).map((x: string) => x.trim()).filter(Boolean) : []
    const text = String(a.text ?? '').trim()
    if (!entities.length || !text) fail('Informe as entidades e o texto do fato.')
    addFact(ctx.campaignId, ctx.turnId ?? null, entities, text)
    return { ok: 'Fato registrado.' }
  },
  encerrar_cena: (ctx, a) => {
    const summary = String(a.summary ?? '').trim(), title = String(a.next_title ?? '').trim()
    if (!summary || !title) fail('Informe o resumo e o título da próxima cena.')
    const m = mesaOf(ctx.campaignId)
    addSummary(ctx.campaignId, 'scene', summary, m.scene_id)
    const ord = one('SELECT COALESCE(MAX(ord), -1) + 1 o FROM scenes WHERE campaign_id = ?', ctx.campaignId).o
    const id = Number(db.prepare('INSERT INTO scenes (campaign_id, ord, title, read_aloud) VALUES (?,?,?,?)').run(ctx.campaignId, ord, title, a.next_text ?? null).lastInsertRowid)
    saveMesa(ctx.campaignId, { scene_id: id })
    log(ctx, 'scene', `Cena encerrada. Próxima: ${title}`, { type: 'scene_end', summary, scene_id: id })
    return { ok: `Cena encerrada. Próxima: ${title}` }
  },
}

function systemText(cid: number) {
  const c = systemOf(cid)
  const attrs = (c.attributes ?? []).map((a) => a.label).join(', ')
  const skills = (c.skills ?? []).map((k) => `${k.label}${k.attribute ? ` (${c.attributes.find((a) => a.key === k.attribute)?.label ?? k.attribute})` : ''}`).join(', ')
  return [`Sistema. Rolagem: ${c.roll?.mode}. Dados: ${(c.dice ?? []).map((d) => 'd' + d).join(', ')}.`, `Atributos: ${attrs}.`, skills && `Perícias: ${skills}.`,
    `Dificuldades: ${(c.difficulties ?? []).map((d) => `${d.label} ${d.dt}`).join(', ')}.`, `Condições: ${(c.conditions ?? []).join(', ')}.`].filter(Boolean).join('\n')
}

function campaignText(cid: number) {
  const camp = one('SELECT name, description FROM campaigns WHERE id = ?', cid)
  const k = mesaOf(cid).config
  const line = (label: string, v?: string) => (v?.trim() ? `${label}: ${v.trim()}` : '')
  return [`Campanha: ${camp.name}`, line('Descrição', camp.description), line('Tom', k.tom), line('Ambientação', k.ambientacao), line('Premissa', k.premissa),
    line('Ganchos de história', k.ganchos), line('Regras da casa', k.regras_casa), line('Limites de conteúdo', k.limites)].filter(Boolean).join('\n')
}

function sheet(c: { name: string; data: any }) {
  const d = c.data ?? {}
  const kv = (o: Record<string, unknown> = {}) => Object.entries(o).map(([k, v]) => `${k} d${v}`).join(', ')
  const pvr = d.resources?.pv
  const inv = (d.inventory ?? []).map((i: any) => `${i.qty}× ${i.name}`).join(', ')
  return `- ${c.name}: PV ${pvr ? `${pvr.cur}/${pvr.max}` : '?'}; atributos ${kv(d.attributes) || '—'}; perícias ${kv(d.skills) || '—'}; inventário ${inv || 'vazio'}; XP ${d.xp ?? 0}`
}

/** Context in a fixed order (fixed rules, story, scene, recent turns, sheets, facts, action) so the prompt cache holds. */
export function buildContext(cid: number, who: string, action: string): NarratorRequest {
  const m = mesaOf(cid)
  const chars = characters(cid)
  const pcs = (m.config.ordem ?? []).map((id) => chars.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c)
  const scene = m.scene_id ? one('SELECT title, read_aloud FROM scenes WHERE id = ?', m.scene_id) : undefined
  const turns = recentTurns(cid, m.config.recentes ?? 6)
  const combat = m.encounter_id ? combatants(m.encounter_id) : []
  const enc = m.encounter_id ? one('SELECT round, active_id FROM encounters WHERE id = ?', m.encounter_id) : undefined
  const seen = norm([action, ...turns.map((t) => `${t.action} ${t.narration}`), scene?.read_aloud].join(' '))
  const npcs = chars.filter((c) => c.kind === 'npc' && seen.includes(norm(c.name)))
  const facts = factsFor(cid, [...pcs.map((c) => c.name), ...combat.map((c) => c.name), ...npcs.map((c) => c.name)])
  const ctxText = [
    `Cena atual: ${scene ? `${scene.title}${scene.read_aloud ? `\n${scene.read_aloud}` : ''}` : '(sem cena)'}`,
    `Últimos turnos:\n${turns.map((t) => `[${t.who}] ${t.action ?? ''}\n${t.narration ?? ''}`).join('\n\n') || '(nenhum)'}`,
    `Personagens dos jogadores:\n${pcs.map(sheet).join('\n') || '(nenhum)'}`,
    enc && `Combate, rodada ${enc.round}:\n${combat.map((c) => `- ${c.name}${c.id === enc.active_id ? ' (vez)' : ''}: PV ${c.hp_cur}/${c.hp_max}, armadura ${c.armor}${c.conditions.length ? `, ${c.conditions.join(', ')}` : ''}`).join('\n')}`,
    npcs.length && `NPCs citados:\n${npcs.map((c) => `- ${c.name}`).join('\n')}`,
    `Fatos lembrados:\n${facts.map((f) => `- [${f.entities.join(', ')}] ${f.text}`).join('\n') || '(nenhum)'}`,
  ].filter(Boolean).join('\n\n')
  return {
    system: [
      { type: 'text', text: [RULES, systemText(cid), campaignText(cid)].join('\n\n'), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `A história até aqui:\n${story(cid) || '(a campanha está começando)'}`, cache_control: { type: 'ephemeral' } },
    ],
    tools: TOOLS,
    messages: [{ role: 'user', content: [{ type: 'text', text: ctxText }, { type: 'text', text: `Vez de ${who}. Ação: ${action}` }] }],
  }
}

const addUsage = (u: TurnUsage, r: Anthropic.Usage) => {
  u.input += r.input_tokens ?? 0; u.output += r.output_tokens ?? 0
  u.cache_read += r.cache_read_input_tokens ?? 0; u.cache_write += r.cache_creation_input_tokens ?? 0; u.calls++
}
const zero = (): TurnUsage => ({ input: 0, output: 0, cache_read: 0, cache_write: 0, calls: 0 })
const narrError = (ctx: Ctx, text: string, data: Record<string, unknown> = {}) => tx(() => log(ctx, 'system', `Erro do narrador: ${text}`, { type: 'narrador_erro', ...data }))

/** Tool-use loop. One wrong call goes back to the model to fix; on the second, tools lock for the rest of the turn. */
export async function narrate(ctx: Ctx & { turnId: number }, req: NarratorRequest, provider: Provider) {
  const usage = zero()
  const messages = [...req.messages]
  let errors = 0, narration = '', sceneClosed = false, combatStarted = false
  for (let i = 0; i < MAX_CALLS; i++) {
    const r = await provider({ ...req, messages })
    addUsage(usage, r.usage)
    messages.push({ role: 'assistant', content: r.content })
    narration = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
    const uses = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    if (r.stop_reason === 'refusal') { narrError(ctx, 'o modelo recusou a ação.'); break }
    if (r.stop_reason !== 'tool_use' || !uses.length) break
    if (i === MAX_CALLS - 1) { narration = ''; narrError(ctx, `passou de ${MAX_CALLS} chamadas sem narrar.`); break }
    const results: Anthropic.ToolResultBlockParam[] = uses.map((u) => {
      if (errors >= 2) return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Ferramentas travadas neste turno. Narre sem efeito mecânico.' }
      try {
        const exec = EXEC[u.name]
        if (!exec) fail(`Ferramenta desconhecida: ${u.name}.`)
        const res = tx(() => exec({ ...ctx, encounterId: mesaOf(ctx.campaignId).encounter_id }, u.input ?? {}))
        if (u.name === 'encerrar_cena') sceneClosed = true
        if (u.name === 'iniciar_combate') combatStarted = true
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(res) }
      } catch (e) {
        const msg = (e as Error).message
        errors++
        narrError(ctx, msg, { tool: u.name, input: u.input })
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: errors >= 2 ? `Erro: ${msg} Não chame mais ferramentas: narre sem efeito mecânico.` : `Erro: ${msg} Corrija os argumentos e tente de novo uma vez.` }
      }
    })
    messages.push({ role: 'user', content: results })
  }
  return { narration, usage, sceneClosed, combatStarted }
}

/** Cheap call, no tools: folds the last scene summary into "a história até aqui". */
export async function rewriteStory(cid: number, provider: Provider): Promise<TurnUsage> {
  const usage = zero()
  const last = one("SELECT text FROM summaries WHERE campaign_id = ? AND kind = 'scene' ORDER BY id DESC LIMIT 1", cid)?.text ?? ''
  const r = await provider({ system: [{ type: 'text', text: STORY_RULES }], tools: [], messages: [{ role: 'user', content: `História até aqui:\n${story(cid) || '(vazia)'}\n\nCena que acabou:\n${last}` }] })
  addUsage(usage, r.usage)
  const text = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
  if (text) addSummary(cid, 'story', text)
  return usage
}
```

Nota: `EXEC` recebe o `ctx` com `encounterId` do encontro da mesa (ver `narrate`), para `dano`, `cura`, `cond` e `ataque` nunca caírem num encontro velho da campanha.

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test 2>&1 | tail -30 && npm run typecheck`
Expected: todos passam.

- [ ] **Passo 5: commit**

```bash
git add src/server/mesa/narrator.ts tests/narrator.test.ts
git commit -m "Mesa: narrador com ferramentas do motor, fatos e resumos"
```

---

### Tarefa 5: rodízio (vez, prazo, combate, pausa e desfazer turno)

**Arquivos:**
- Modificar: `src/server/engine/index.ts` (extrair `undoEntry`)
- Criar: `src/server/mesa/rodizio.ts`
- Teste: `tests/rodizio.test.ts`

**Interfaces:**
- Consome: `mesaOf`, `saveMesa`; `narrate`, `buildContext`, `rewriteStory`; `getProvider`, `Provider`; `advance` e `combatants`; `undoEntry`.
- Produz:
  - `undoEntry(row: { id: number; data: string }, campaignId: number): void` em `engine/index.ts` (`undoLast` passa a usar).
  - `iniciar(cid: number): Mesa` (erro "Escolha a ordem dos jogadores." sem ordem)
  - `agir(cid: number, characterId: number, text: string, provider = getProvider()): Promise<{ turn_id: number; narration: string }>`
  - `tick(cid: number, now = Date.now()): boolean` (pulou alguém?)
  - `pausar(cid: number, paused: boolean): Mesa`
  - `desfazer(cid: number): number | null` (id do turno desfeito)
  - Erros de regra da mesa usam `fail()` (`EngineError`): "A mesa não começou.", "A mesa está pausada.", "Não é a sua vez.", "O narrador ainda está narrando.", "Escreva a ação.", "A ação passou de 2000 caracteres.", "O narrador falhou: …".

- [ ] **Passo 1: escrever os testes que falham**

`tests/rodizio.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'rodizio.db')
const { app } = await import('../src/server/app')
const { iniciar, agir, tick, pausar, desfazer } = await import('../src/server/mesa/rodizio')
const { fakeProvider, reply } = await import('../src/server/mesa/provider')
const { mesaOf, saveMesa } = await import('../src/server/mesa/state')
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async (r: Response) => r.json() as Promise<any>

/** Ana, Bruno e Caio na ordem; Lobo no bestiário (5 PV, dano 1d4). */
async function mesa(prazo_horas?: number) {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'R' }))
  const mk = async (name: string) => json(await req('POST', '/api/characters', { campaign_id: camp.id, name, data: { attributes: { fisico: 6 }, skills: { luta: 6 }, resources: { pv: { cur: 8, max: 8 } }, xp: 0 } }))
  const [ana, bruno, caio] = [await mk('Ana'), await mk('Bruno'), await mk('Caio')]
  await req('POST', '/api/creatures', { system_id: 1, name: 'Lobo', stats: { hp: 5, armor: 0, damage: '1d4' } })
  saveMesa(camp.id, { config: { ordem: [ana.id, bruno.id, caio.id], prazo_horas, cena_inicial: { title: 'A estrada', text: 'Neve.' } } })
  const turns = async () => (await json(await req('GET', `/api/turns?campaign_id=${camp.id}`))) as any[]
  const logs = async () => (await json(await req('GET', `/api/log_entries?campaign_id=${camp.id}`))) as any[]
  const char = async (id: number) => json(await req('GET', `/api/characters/${id}`))
  return { cid: camp.id as number, ana, bruno, caio, turns, logs, char }
}
const narra = (t = 'Certo.') => fakeProvider(() => reply.text(t))

test('iniciar abre a cena inicial e dá a vez ao primeiro', async () => {
  const m = await mesa()
  const s = iniciar(m.cid)
  assert.equal(s.cur, m.ana.id)
  assert.ok(s.since)
  const sc = await json(await req('GET', `/api/scenes/${s.scene_id}`))
  assert.deepEqual([sc.title, sc.read_aloud], ['A estrada', 'Neve.'])
})

test('iniciar sem ordem dá erro', async () => {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'V' }))
  assert.throws(() => iniciar(camp.id), /ordem dos jogadores/)
})

test('a vez gira na ordem e só o jogador da vez age', async () => {
  const m = await mesa()
  iniciar(m.cid)
  await assert.rejects(agir(m.cid, m.bruno.id, 'eu primeiro', narra()), /Não é a sua vez/)
  await assert.rejects(agir(m.cid, m.ana.id, '   ', narra()), /Escreva a ação/)
  const r = await agir(m.cid, m.ana.id, 'olho em volta', narra('Você vê neve.'))
  assert.equal(r.narration, 'Você vê neve.')
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  await agir(m.cid, m.bruno.id, 'a', narra())
  await agir(m.cid, m.caio.id, 'b', narra())
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  const t = await m.turns()
  assert.deepEqual(t.map((x) => [x.who, x.status]), [['Ana', 'done'], ['Bruno', 'done'], ['Caio', 'done']])
  const nar = (await m.logs()).filter((e) => e.data.type === 'narracao')
  assert.equal(nar.length, 3)
  assert.deepEqual(Object.keys(nar[0].data.usage).sort(), ['cache_read', 'cache_write', 'calls', 'input', 'output'])
})

test('mesa pausada não aceita ação e não pula por prazo', async () => {
  const m = await mesa(1)
  iniciar(m.cid)
  pausar(m.cid, true)
  await assert.rejects(agir(m.cid, m.ana.id, 'x', narra()), /pausada/)
  assert.equal(tick(m.cid, Date.now() + 5 * 3600e3), false)
  pausar(m.cid, false)
  await agir(m.cid, m.ana.id, 'x', narra())
})

test('prazo estourado pula a vez e registra; dentro do prazo nada muda', async () => {
  const m = await mesa(24)
  iniciar(m.cid)
  assert.equal(tick(m.cid, Date.now() + 23 * 3600e3), false)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  assert.equal(tick(m.cid, Date.now() + 25 * 3600e3), true)
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  assert.deepEqual((await m.turns()).map((t) => [t.who, t.status]), [['Ana', 'skipped']])
  assert.match((await m.logs()).at(-1).text, /Ana.*prazo/)
})

test('segunda ação enquanto o narrador escreve é recusada', async () => {
  const m = await mesa()
  iniciar(m.cid)
  let release!: () => void
  const slow = fakeProvider(async () => { await new Promise<void>((r) => (release = r)); return reply.text('ok') }) as any
  const first = agir(m.cid, m.ana.id, 'a', slow)
  await new Promise((r) => setTimeout(r, 10))
  await assert.rejects(agir(m.cid, m.ana.id, 'de novo', narra()), /ainda está narrando/)
  release()
  await first
  assert.equal((await m.turns()).length, 1)
})

test('provedor com erro: turno em erro, a vez não anda e o jogador pode tentar de novo', async () => {
  const m = await mesa()
  iniciar(m.cid)
  const broken = async () => { throw new Error('sem chave') }
  await assert.rejects(agir(m.cid, m.ana.id, 'a', broken), /O narrador falhou: sem chave/)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  assert.deepEqual((await m.turns()).map((t) => t.status), ['error'])
  assert.ok((await m.logs()).some((e) => e.data.type === 'narrador_erro'))
  await agir(m.cid, m.ana.id, 'a', narra())
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
})

test('cena encerrada reescreve a história', async () => {
  const m = await mesa()
  iniciar(m.cid)
  const p = fakeProvider([reply.tool('encerrar_cena', { summary: 'Cruzaram a estrada.', next_title: 'O forte' }), reply.text('Fim.'), reply.text('O grupo chegou ao forte.')])
  await agir(m.cid, m.ana.id, 'sigo', p)
  const sums = await json(await req('GET', `/api/summaries?campaign_id=${m.cid}`))
  assert.deepEqual(sums.map((s: any) => s.kind), ['scene', 'story'])
})

test('combate: quem começou já agiu, NPC age sozinho entre jogadores e o combate acaba quando os inimigos caem', async () => {
  const m = await mesa()
  iniciar(m.cid)
  // Ana começa o combate. Ordem do encontro: Ana, Bruno, Caio, Lobo.
  await agir(m.cid, m.ana.id, 'saco a espada', fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.text('Um lobo!')]))
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  await agir(m.cid, m.bruno.id, 'defendo', narra())
  // Caio age; depois o Lobo (NPC) age sozinho e a rodada volta para Ana.
  const npc = fakeProvider((r, i) => (i === 0 ? reply.text('Caio espera.') : reply.text('O lobo rosna.')))
  await agir(m.cid, m.caio.id, 'espero', npc)
  assert.equal(npc.calls.length, 2)
  assert.match(JSON.stringify(npc.calls[1].messages[0]), /Vez de Lobo/)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  assert.deepEqual((await m.turns()).map((t) => t.who), ['Ana', 'Bruno', 'Caio', 'Lobo'])
  // Ana derruba o lobo: o combate acaba e a vez segue a ordem (Bruno).
  await agir(m.cid, m.ana.id, 'golpe', fakeProvider([reply.tool('dano', { target: 'Lobo', amount: 50 }), reply.tool('dano', { target: 'Ana', amount: 3 }), reply.text('O lobo cai.')]))
  assert.equal(mesaOf(m.cid).encounter_id, null)
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  assert.equal((await m.char(m.ana.id)).data.resources.pv.cur, 5)
  assert.match((await m.logs()).at(-1).text, /Fim do combate/)
})

test('desfazer volta a ficha, apaga os fatos e devolve a vez', async () => {
  const m = await mesa()
  iniciar(m.cid)
  await agir(m.cid, m.ana.id, 'treino', fakeProvider([reply.tools([['dar_xp', { character: 'Ana', amount: 3 }], ['registrar_fato', { entities: ['Ana'], text: 'treinou' }]]), reply.text('ok')]))
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  const id = desfazer(m.cid)
  assert.ok(id)
  assert.equal((await m.char(m.ana.id)).data.xp, 0)
  assert.deepEqual(await json(await req('GET', `/api/facts?campaign_id=${m.cid}`)), [])
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  assert.equal((await m.turns())[0].status, 'undone')
  assert.equal((await m.logs()).find((e) => e.data.type === 'narracao').data.undone, true)
  assert.equal(desfazer(m.cid), null)
})

test('desfazer no combate leva junto os turnos de NPC e devolve rodada e ativo', async () => {
  const m = await mesa()
  iniciar(m.cid)
  await agir(m.cid, m.ana.id, 'luta', fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.text('.')]))
  await agir(m.cid, m.bruno.id, 'b', narra())
  const enc = mesaOf(m.cid).encounter_id!
  const before = await json(await req('GET', `/api/encounters/${enc}`))
  await agir(m.cid, m.caio.id, 'c', fakeProvider((r, i) => (i === 1 ? reply.tool('dano', { target: 'Caio', amount: 2 }) : reply.text('.'))))
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  desfazer(m.cid)
  assert.equal(mesaOf(m.cid).cur, m.caio.id)
  const after = await json(await req('GET', `/api/encounters/${enc}`))
  assert.deepEqual([after.round, after.active_id], [before.round, before.active_id])
  const caio = (await json(await req('GET', `/api/combatants?encounter_id=${enc}`))).find((c: any) => c.name === 'Caio')
  assert.equal(caio.hp_cur, 8)
  assert.deepEqual((await m.turns()).map((t) => t.status), ['done', 'done', 'undone', 'undone'])
})
```

No teste "desfazer no combate", o roteiro do provedor é: chamada 0 (turno do Caio) texto; chamada 1 (turno do Lobo) `dano` no Caio; chamada 2 (fecho do Lobo) texto.

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/rodizio.test.ts`.

- [ ] **Passo 3: `undoEntry` em `engine/index.ts`**

```ts
/** Reverts one log entry that carries data.undo and marks it undone. */
export function undoEntry(row: { id: number; data: string }, campaignId: number) {
  const data = parse(row.data, {})
  const u = data.undo
  if (u.combatant_id) db.prepare('UPDATE combatants SET hp_cur = ? WHERE id = ?').run(u.hp_cur, u.combatant_id)
  else if (u.character_id) {
    const ch = characters(campaignId).find((c) => c.id === u.character_id)
    if (ch && u.field) saveData(ch.id, { ...ch.data, [u.field]: u.value })
    else if (ch && u.key) saveData(ch.id, { ...ch.data, resources: { ...ch.data.resources, [u.key]: { ...ch.data.resources?.[u.key], cur: u.cur } } })
  }
  db.prepare('UPDATE log_entries SET data = ? WHERE id = ?').run(JSON.stringify({ ...data, undone: true }), row.id)
}

export function undoLast(campaignId: number): LogEntry | null {
  const row = one(`SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.undo') IS NOT NULL
    AND COALESCE(json_extract(data, '$.undone'), 0) = 0 ORDER BY id DESC LIMIT 1`, campaignId)
  if (!row) return null
  undoEntry(row, campaignId)
  return logRow(row.id)
}
```

- [ ] **Passo 4: `rodizio.ts`**

```ts
import { db } from '../db'
import { advance } from '../engine/combat'
import { all, characters, combatants, fail, log, one, parse, tx, type Ctx } from '../engine/core'
import { undoEntry } from '../engine'
import { broadcast } from '../ws'
import { buildContext, narrate, rewriteStory } from './narrator'
import { getProvider, type Provider } from './provider'
import { mesaOf, saveMesa, type Mesa } from './state'

const now = () => new Date().toISOString()
const changed = (cid: number) => broadcast({ type: 'autonoma', campaign_id: cid })
const order = (m: Mesa) => m.config.ordem ?? []
const nextAfter = (m: Mesa, id: number | null) => { const o = order(m); return o.length ? o[(o.indexOf(id ?? -1) + 1) % o.length] : null }
const nameOf = (cid: number, id: number | null) => characters(cid).find((c) => c.id === id)?.name ?? '?'

/** Snapshot taken before a player turn; desfazer restores it. */
function snapshot(m: Mesa) {
  const enc = m.encounter_id ? one('SELECT id, round, active_id FROM encounters WHERE id = ?', m.encounter_id) : null
  return { cur: m.cur, scene_id: m.scene_id, encounter_id: m.encounter_id,
    enc: enc && { ...enc, acted: combatants(enc.id).filter((c) => c.acted).map((c) => c.id) } }
}

export function iniciar(cid: number): Mesa {
  const m = mesaOf(cid)
  if (!order(m).length) fail('Escolha a ordem dos jogadores.')
  const c = m.config.cena_inicial ?? {}
  const scene = Number(db.prepare('INSERT INTO scenes (campaign_id, title, read_aloud) VALUES (?,?,?)').run(cid, c.title?.trim() || 'Começo', c.text ?? null).lastInsertRowid)
  const r = saveMesa(cid, { cur: order(m)[0], since: now(), paused: false, scene_id: scene, encounter_id: null })
  tx(() => log({ campaignId: cid }, 'scene', `Mesa autônoma começou: ${c.title?.trim() || 'Começo'}`, { type: 'mesa_inicio', scene_id: scene }))
  changed(cid)
  return r
}

export function pausar(cid: number, paused: boolean): Mesa {
  const r = saveMesa(cid, { paused, ...(paused ? {} : { since: now() }) })
  changed(cid)
  return r
}

const running = (cid: number) => !!one("SELECT id FROM turns WHERE campaign_id = ? AND status = 'running'", cid)

/** Runs one narrated turn (player or NPC) and records it. Throws "O narrador falhou" if the provider throws. */
async function turn(cid: number, characterId: number | null, who: string, action: string, snap: unknown, provider: Provider) {
  const id = Number(db.prepare('INSERT INTO turns (campaign_id, character_id, who, action, snapshot) VALUES (?,?,?,?,?)')
    .run(cid, characterId, who, action, JSON.stringify(snap ?? {})).lastInsertRowid)
  const ctx: Ctx & { turnId: number } = { campaignId: cid, turnId: id }
  try {
    const r = await narrate(ctx, buildContext(cid, who, action), provider)
    db.prepare("UPDATE turns SET narration = ?, status = 'done', usage = ? WHERE id = ?").run(r.narration, JSON.stringify(r.usage), id)
    tx(() => log(ctx, 'scene', r.narration || '(sem narração)', { type: 'narracao', who, action, usage: r.usage }))
    if (r.sceneClosed) {
      try { const u = await rewriteStory(cid, provider); tx(() => log(ctx, 'system', 'História até aqui atualizada', { type: 'historia', usage: u })) }
      catch (e) { tx(() => log(ctx, 'system', `Erro do narrador: história não atualizada (${(e as Error).message})`, { type: 'narrador_erro' })) }
    }
    return { id, narration: r.narration, combatStarted: r.combatStarted }
  } catch (e) {
    db.prepare("UPDATE turns SET status = 'error' WHERE id = ?").run(id)
    const msg = (e as Error).message
    tx(() => log(ctx, 'system', `Erro do narrador: ${msg}`, { type: 'narrador_erro' }))
    fail(`O narrador falhou: ${msg}`)
  }
}

```

`passar` (passa a vez: ordem simples fora de combate; em combate, a ordem do encontro, rodando os turnos de NPC no caminho):

```ts
/** Passes the turn: plain order out of combat; in combat, the encounter's order, running NPC turns on the way. */
async function passar(cid: number, after: number, combatStarted: boolean, provider: Provider) {
  const pcs = new Set(order(mesaOf(cid)))
  // Quem acabou de agir já agiu: avança, exceto quando o combate acabou de começar e o ativo não é quem agiu.
  let step = true
  if (combatStarted) {
    const m = mesaOf(cid)
    const enc = one('SELECT active_id FROM encounters WHERE id = ?', m.encounter_id)
    step = combatants(m.encounter_id!).find((c) => c.id === enc.active_id)?.character_id === after
  }
  for (let guard = 0; guard < 50; guard++) {
    const m = mesaOf(cid)
    if (!m.encounter_id) { saveMesa(cid, { cur: nextAfter(m, after), since: now() }); return }
    const isPc = (c: { character_id: number | null }) => c.character_id != null && pcs.has(c.character_id)
    const alive = (c: { hp_cur: number; hp_max: number }) => c.hp_cur > 0 || c.hp_max === 0
    const rows = combatants(m.encounter_id)
    if (!rows.some((c) => !isPc(c) && alive(c)) || !rows.some((c) => isPc(c) && alive(c))) { endCombat(cid, m.encounter_id); continue }
    if (step) tx(() => advance(m.encounter_id!))
    step = true
    const enc = one('SELECT active_id FROM encounters WHERE id = ?', m.encounter_id)
    const cur = combatants(m.encounter_id).find((c) => c.id === enc.active_id)
    if (!cur || !alive(cur)) continue
    if (isPc(cur)) { saveMesa(cid, { cur: cur.character_id, since: now() }); return }
    try { await turn(cid, null, cur.name, `Turno de ${cur.name} (NPC). Decida e resolva a ação dele.`, null, provider) } catch { /* erro já registrado; a rodada segue */ }
  }
  fail('O combate não achou a vez de ninguém.')
}

/** Ends combat: PC HP goes back to the sheets. */
function endCombat(cid: number, encId: number) {
  tx(() => {
    for (const c of combatants(encId)) if (c.character_id) {
      const ch = characters(cid).find((x) => x.id === c.character_id)
      const pv = ch?.data.resources?.pv
      if (ch && pv) db.prepare('UPDATE characters SET data = ? WHERE id = ?').run(JSON.stringify({ ...ch.data, resources: { ...ch.data.resources, pv: { ...pv, cur: c.hp_cur } } }), ch.id)
    }
    log({ campaignId: cid, encounterId: encId }, 'combat', 'Fim do combate', { type: 'combat_end', encounter_id: encId })
  })
  saveMesa(cid, { encounter_id: null })
}

export async function agir(cid: number, characterId: number, text: string, provider: Provider = getProvider()) {
  const m = mesaOf(cid)
  const action = String(text ?? '').trim()
  if (!m.cur) fail('A mesa não começou.')
  if (m.paused) fail('A mesa está pausada.')
  if (running(cid)) fail('O narrador ainda está narrando.')
  if (m.cur !== characterId) fail('Não é a sua vez.')
  if (!action) fail('Escreva a ação.')
  if (action.length > 2000) fail('A ação passou de 2000 caracteres.')
  const t = await turn(cid, characterId, nameOf(cid, characterId), action, snapshot(m), provider)
  changed(cid)
  await passar(cid, characterId, t.combatStarted, provider)
  changed(cid)
  return { turn_id: t.id, narration: t.narration }
}
```

Atenção à corrida do Foco da revisão 1: `running(cid)` é lido e o `INSERT` do turno acontece **antes** do primeiro `await` (dentro de `turn`, o `INSERT` vem antes de `await narrate`), então duas chamadas no mesmo processo não passam as duas pela checagem. Não coloque `await` entre a checagem e o `INSERT`.

```ts
/** Skips the current player when the deadline passed. Called on every read of the table. */
export function tick(cid: number, at = Date.now()): boolean {
  const m = mesaOf(cid)
  if (!m.cur || m.paused || !m.since || running(cid)) return false
  if (at < Date.parse(m.since) + (m.config.prazo_horas ?? 24) * 3600e3) return false
  const who = nameOf(cid, m.cur)
  db.prepare("INSERT INTO turns (campaign_id, character_id, who, status, narration) VALUES (?,?,?,'skipped',?)").run(cid, m.cur, who, 'Vez pulada: prazo estourado.')
  tx(() => log({ campaignId: cid }, 'system', `Vez de ${who} pulada: prazo estourado`, { type: 'vez_pulada', character_id: m.cur }))
  if (m.encounter_id) tx(() => advance(m.encounter_id!))
  // ponytail: em combate o prazo só avança o encontro; se o próximo for NPC, ele age na próxima ação de jogador. Rodar NPC aqui exige tick assíncrono.
  const after = mesaOf(cid)
  const enc = after.encounter_id ? one('SELECT active_id FROM encounters WHERE id = ?', after.encounter_id) : null
  const pcNext = enc ? combatants(after.encounter_id!).find((c) => c.id === enc.active_id)?.character_id : null
  saveMesa(cid, { cur: pcNext && order(after).includes(pcNext) ? pcNext : nextAfter(after, m.cur), since: new Date(at).toISOString() })
  changed(cid)
  return true
}

/** Undoes the last player turn and every NPC turn after it; restores turn, scene and encounter position. */
export function desfazer(cid: number): number | null {
  if (running(cid)) fail('O narrador ainda está narrando.')
  const last = one("SELECT * FROM turns WHERE campaign_id = ? AND status = 'done' AND character_id IS NOT NULL ORDER BY id DESC LIMIT 1", cid)
  if (!last) return null
  const ids = all("SELECT id FROM turns WHERE campaign_id = ? AND id >= ? AND status = 'done'", cid, last.id).map((t) => t.id)
  tx(() => {
    for (const row of all(`SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.turn_id') IN (${ids.map(() => '?').join(',')}) ORDER BY id DESC`, cid, ...ids)) {
      const d = parse(row.data, {})
      if (d.undone) continue
      if (d.undo) undoEntry(row, cid)
      else db.prepare('UPDATE log_entries SET data = ? WHERE id = ?').run(JSON.stringify({ ...d, undone: true }), row.id)
    }
    db.prepare(`DELETE FROM facts WHERE turn_id IN (${ids.map(() => '?').join(',')})`).run(...ids)
    db.prepare(`UPDATE turns SET status = 'undone' WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids)
    const s = parse(last.snapshot, {})
    if (s.enc) {
      db.prepare('UPDATE encounters SET round = ?, active_id = ? WHERE id = ?').run(s.enc.round, s.enc.active_id, s.enc.id)
      db.prepare('UPDATE combatants SET acted = 0 WHERE encounter_id = ?').run(s.enc.id)
      for (const id of s.enc.acted) db.prepare('UPDATE combatants SET acted = 1 WHERE id = ?').run(id)
    }
    saveMesa(cid, { cur: s.cur, scene_id: s.scene_id, encounter_id: s.encounter_id, since: now() })
    log({ campaignId: cid }, 'system', `Turno de ${last.who} desfeito`, { type: 'turno_desfeito', turn_id: last.id })
  })
  changed(cid)
  return last.id
}
```

Limite conhecido (deixe o comentário `ponytail:` em `desfazer`): condições (`cond`) e a criação de cena/encontro não têm `undo` no motor; desfazer devolve a mesa para a cena e o encontro de antes, mas a cena nova e o encontro novo ficam no banco, sem uso.

- [ ] **Passo 5: rodar e ver passar**

Run: `npm test 2>&1 | tail -30 && npm run typecheck`
Expected: todos passam.

- [ ] **Passo 6: commit**

```bash
git add src/server/engine/index.ts src/server/mesa/rodizio.ts tests/rodizio.test.ts
git commit -m "Mesa: rodízio com prazo, combate, pausa e desfazer turno"
```

---

### Tarefa 6: rotas da mesa autônoma

**Arquivos:**
- Criar: `src/server/routes/autonoma.ts`
- Modificar: `src/server/app.ts` (import + `autonomaRoutes(api)`), `src/shared/types.ts`, `docs/design.md` (lista de rotas)
- Teste: `tests/autonoma.test.ts`

**Interfaces:**
- Consome: `iniciar`, `agir`, `tick`, `pausar`, `desfazer` (Tarefa 5); `mesaOf`, `saveMesa`; `story`; `setProvider` (nos testes).
- Produz (rotas sob `/api`; todo erro de regra vira 400 `{ error }`; campanha inexistente vira 404):
  - `GET /autonoma/:id?personagem=<id>` → `AutonomaEstado` (chama `tick` antes)
  - `PUT /autonoma/:id/config` corpo `MesaConfig` → `AutonomaEstado`
  - `POST /autonoma/:id/iniciar` → `AutonomaEstado`
  - `POST /autonoma/:id/pausar` `{ paused: boolean }` → `AutonomaEstado`
  - `POST /autonoma/:id/acao` `{ character_id, text }` → `{ turn_id, narration }`
  - `POST /autonoma/:id/desfazer` → `{ turn_id: number | null }`
  - `GET /autonoma/:id/registro` → `AutonomaRegistro`
  - Tipos em `src/shared/types.ts`:

```ts
export interface AutonomaTurno { id: number; character_id: number | null; who: string; action: string | null; narration: string | null; status: 'running' | 'done' | 'error' | 'skipped' | 'undone'; created_at: string }
export interface AutonomaEstado {
  config: MesaConfig; paused: boolean; started: boolean; ocupado: boolean
  vez: { character_id: number; name: string; since: string; prazo: string } | null
  cena: { title: string; text: string | null } | null
  combate: { round: number; ativo: string | null; combatentes: { name: string; pc: boolean; hp_cur: number | null; hp_max: number | null; estado: string; conditions: string[] }[] } | null
  turnos: AutonomaTurno[]
  historia: string
  personagens: { id: number; name: string }[]
  pcs: { id: number; name: string }[]
  personagem: { id: number; name: string; data: CharacterData } | null
}
export interface AutonomaRegistro {
  turnos: (AutonomaTurno & { usage: Partial<TurnUsage> })[]
  erros: LogEntry[]
  total: TurnUsage
}
```

`personagens` é a ordem dos jogadores; `pcs` são todos os PJs da campanha (para a tela do mestre montar a ordem). Para NPCs no combate, `hp_cur`/`hp_max` vão `null` e `estado` é `'de pé'`, `'ferido'` (abaixo da metade) ou `'caído'`; para PJs `estado` também vem preenchido.

- [ ] **Passo 1: escrever os testes que falham**

`tests/autonoma.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'autonoma.db')
const { app } = await import('../src/server/app')
const { setProvider, fakeProvider, reply } = await import('../src/server/mesa/provider')
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async (r: Response) => r.json() as Promise<any>

async function mesa() {
  const camp = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'T' }))
  const mk = async (name: string) => json(await req('POST', '/api/characters', { campaign_id: camp.id, name, data: { resources: { pv: { cur: 5, max: 5 } }, inventory: [{ name: 'Tocha', qty: 1 }] } }))
  const ana = await mk('Ana'), bruno = await mk('Bruno')
  const base = `/api/autonoma/${camp.id}`
  return { camp, ana, bruno, base }
}

test('estado de uma mesa nova, config e início', async () => {
  const m = await mesa()
  let s = await json(await req('GET', m.base))
  assert.equal(s.started, false)
  assert.deepEqual(s.pcs.map((p: any) => p.name), ['Ana', 'Bruno'])
  assert.equal((await req('POST', `${m.base}/iniciar`)).status, 400)
  const cfg = await req('PUT', `${m.base}/config`, { tom: 'leve', prazo_horas: 12, ordem: [m.bruno.id, m.ana.id], cena_inicial: { title: 'Taverna', text: 'Fumaça.' } })
  assert.equal(cfg.status, 200)
  s = await json(await req('POST', `${m.base}/iniciar`))
  assert.equal(s.started, true)
  assert.deepEqual(s.personagens.map((p: any) => p.name), ['Bruno', 'Ana'])
  assert.equal(s.vez.name, 'Bruno')
  assert.deepEqual(s.cena, { title: 'Taverna', text: 'Fumaça.' })
  assert.equal(Date.parse(s.vez.prazo) - Date.parse(s.vez.since), 12 * 3600e3)
  const mine = await json(await req('GET', `${m.base}?personagem=${m.ana.id}`))
  assert.deepEqual(mine.personagem.data.inventory, [{ name: 'Tocha', qty: 1 }])
})

test('config recusa ordem com quem não é PJ da campanha e prazo inválido', async () => {
  const m = await mesa()
  const other = await mesa()
  assert.equal((await req('PUT', `${m.base}/config`, { ordem: [other.ana.id] })).status, 400)
  assert.equal((await req('PUT', `${m.base}/config`, { ordem: [m.ana.id], prazo_horas: 0 })).status, 400)
  assert.equal((await req('PUT', `${m.base}/config`, { ordem: [m.ana.id, m.ana.id] })).status, 400)
})

test('ação, vez, registro com tokens e desfazer pela API', async () => {
  const m = await mesa()
  await req('PUT', `${m.base}/config`, { ordem: [m.ana.id, m.bruno.id] })
  await req('POST', `${m.base}/iniciar`)
  setProvider(fakeProvider([{ ...reply.text('Você entra.'), usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 1 } as any }]))
  const wrong = await req('POST', `${m.base}/acao`, { character_id: m.bruno.id, text: 'eu' })
  assert.equal(wrong.status, 400)
  assert.match((await json(wrong)).error, /sua vez/)
  const ok = await json(await req('POST', `${m.base}/acao`, { character_id: m.ana.id, text: 'entro' }))
  assert.equal(ok.narration, 'Você entra.')
  const s = await json(await req('GET', m.base))
  assert.equal(s.vez.name, 'Bruno')
  assert.deepEqual(s.turnos.map((t: any) => [t.who, t.action, t.narration]), [['Ana', 'entro', 'Você entra.']])
  const reg = await json(await req('GET', `${m.base}/registro`))
  assert.deepEqual(reg.total, { input: 10, output: 5, cache_read: 3, cache_write: 1, calls: 1 })
  assert.equal(reg.turnos[0].usage.input, 10)
  assert.deepEqual((await json(await req('POST', `${m.base}/desfazer`))).turn_id, ok.turn_id)
  assert.equal((await json(await req('GET', m.base))).vez.name, 'Ana')
})

test('pausar e retomar', async () => {
  const m = await mesa()
  await req('PUT', `${m.base}/config`, { ordem: [m.ana.id] })
  await req('POST', `${m.base}/iniciar`)
  assert.equal((await json(await req('POST', `${m.base}/pausar`, { paused: true }))).paused, true)
  const r = await req('POST', `${m.base}/acao`, { character_id: m.ana.id, text: 'x' })
  assert.match((await json(r)).error, /pausada/)
  assert.equal((await json(await req('POST', `${m.base}/pausar`, { paused: false }))).paused, false)
})

test('erros do narrador aparecem no registro do mestre', async () => {
  const m = await mesa()
  await req('PUT', `${m.base}/config`, { ordem: [m.ana.id] })
  await req('POST', `${m.base}/iniciar`)
  setProvider(fakeProvider([reply.tool('dar_xp', { character: 'Ninguém', amount: 1 }), reply.text('ok')]))
  await req('POST', `${m.base}/acao`, { character_id: m.ana.id, text: 'x' })
  const reg = await json(await req('GET', `${m.base}/registro`))
  assert.equal(reg.erros.length, 1)
  assert.match(reg.erros[0].text, /Ninguém/)
})

test('campanha inexistente dá 404', async () => {
  assert.equal((await req('GET', '/api/autonoma/99999')).status, 404)
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test 2>&1 | tail -20`
Expected: FAIL em `tests/autonoma.test.ts` (404 em todas as rotas).

- [ ] **Passo 3: `routes/autonoma.ts`**

```ts
import type { Context, Hono } from 'hono'
import { all, characters, combatants, EngineError, fail, one, parse } from '../engine/core'
import { story } from '../mesa/memory'
import { agir, desfazer, iniciar, pausar, tick } from '../mesa/rodizio'
import { mesaOf, saveMesa } from '../mesa/state'
import type { AutonomaEstado, AutonomaRegistro, MesaConfig, TurnUsage } from '../../shared/types'

const TURN_COLS = 'id, character_id, who, action, narration, status, created_at'

function estado(cid: number, personagem?: number): AutonomaEstado {
  tick(cid)
  const m = mesaOf(cid)
  const chars = characters(cid)
  const pcs = chars.filter((c) => c.kind === 'pc')
  const byId = (id: number) => chars.find((c) => c.id === id)
  const scene = m.scene_id ? one('SELECT title, read_aloud FROM scenes WHERE id = ?', m.scene_id) : undefined
  const enc = m.encounter_id ? one('SELECT round, active_id FROM encounters WHERE id = ?', m.encounter_id) : undefined
  const ordem = new Set(m.config.ordem ?? [])
  const estadoDe = (c: { hp_cur: number; hp_max: number }) => (c.hp_max && c.hp_cur <= 0 ? 'caído' : c.hp_max && c.hp_cur < c.hp_max / 2 ? 'ferido' : 'de pé')
  const p = personagem ? byId(personagem) : undefined
  return {
    config: m.config, paused: m.paused, started: !!m.cur,
    ocupado: !!one("SELECT id FROM turns WHERE campaign_id = ? AND status = 'running'", cid),
    vez: m.cur && m.since ? { character_id: m.cur, name: byId(m.cur)?.name ?? '?', since: m.since, prazo: new Date(Date.parse(m.since) + (m.config.prazo_horas ?? 24) * 3600e3).toISOString() } : null,
    cena: scene ? { title: scene.title, text: scene.read_aloud } : null,
    combate: enc ? {
      round: enc.round,
      ativo: combatants(m.encounter_id!).find((c) => c.id === enc.active_id)?.name ?? null,
      combatentes: combatants(m.encounter_id!).map((c) => {
        const pc = c.character_id != null && ordem.has(c.character_id)
        return { name: c.name, pc, hp_cur: pc ? c.hp_cur : null, hp_max: pc ? c.hp_max : null, estado: estadoDe(c), conditions: c.conditions }
      }),
    } : null,
    turnos: all(`SELECT ${TURN_COLS} FROM turns WHERE campaign_id = ? AND status != 'error' ORDER BY id DESC LIMIT 60`, cid).reverse(),
    historia: story(cid),
    personagens: (m.config.ordem ?? []).map((id) => ({ id, name: byId(id)?.name ?? '?' })),
    pcs: pcs.map((c) => ({ id: c.id, name: c.name })),
    personagem: p ? { id: p.id, name: p.name, data: p.data } : null,
  }
}

function checkConfig(cid: number, b: any): MesaConfig {
  const pcs = new Set(characters(cid).filter((c) => c.kind === 'pc').map((c) => c.id))
  const ordem = Array.isArray(b.ordem) ? b.ordem.map(Number) : []
  if (ordem.some((id: number) => !pcs.has(id))) fail('A ordem só pode ter personagens de jogador desta campanha.')
  if (new Set(ordem).size !== ordem.length) fail('Um personagem aparece duas vezes na ordem.')
  if (b.prazo_horas != null && !(Number(b.prazo_horas) > 0)) fail('O prazo precisa ser maior que zero.')
  if (b.recentes != null && !(Number.isInteger(Number(b.recentes)) && Number(b.recentes) >= 1 && Number(b.recentes) <= 20)) fail('Turnos recentes vai de 1 a 20.')
  const txt = (k: string) => (typeof b[k] === 'string' ? { [k]: b[k] } : {})
  return {
    ...txt('tom'), ...txt('ambientacao'), ...txt('premissa'), ...txt('ganchos'), ...txt('regras_casa'), ...txt('limites'),
    ordem, ...(b.prazo_horas != null ? { prazo_horas: Number(b.prazo_horas) } : {}), ...(b.recentes != null ? { recentes: Number(b.recentes) } : {}),
    ...(b.cena_inicial ? { cena_inicial: { title: String(b.cena_inicial.title ?? ''), text: String(b.cena_inicial.text ?? '') } } : {}),
  }
}

function registro(cid: number): AutonomaRegistro {
  const turnos = all(`SELECT ${TURN_COLS}, usage FROM turns WHERE campaign_id = ? ORDER BY id DESC LIMIT 200`, cid).map((t) => ({ ...t, usage: parse(t.usage, {}) }))
  const total: TurnUsage = { input: 0, output: 0, cache_read: 0, cache_write: 0, calls: 0 }
  const logs = all("SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.usage') IS NOT NULL", cid)
  for (const l of logs) { const u = parse(l.data, {}).usage ?? {}; for (const k of Object.keys(total) as (keyof TurnUsage)[]) total[k] += u[k] ?? 0 }
  const erros = all("SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.type') = 'narrador_erro' ORDER BY id DESC LIMIT 100", cid).map((e) => ({ ...e, data: parse(e.data, {}) }))
  return { turnos, erros, total }
}

/** Runs fn for an existing campaign; rule errors become 400. */
async function guard(c: Context, fn: (cid: number) => unknown) {
  const cid = Number(c.req.param('id'))
  if (!one('SELECT id FROM campaigns WHERE id = ?', cid)) return c.json({ error: 'Campanha não encontrada' }, 404)
  try { return c.json(await fn(cid) as any) }
  catch (e) { if (e instanceof EngineError) return c.json({ error: e.message }, 400); throw e }
}

export default function (api: Hono) {
  api.get('/autonoma/:id', (c) => guard(c, (cid) => estado(cid, Number(c.req.query('personagem')) || undefined)))
  api.put('/autonoma/:id/config', (c) => guard(c, async (cid) => { saveMesa(cid, { config: checkConfig(cid, await c.req.json().catch(() => ({}))) }); return estado(cid) }))
  api.post('/autonoma/:id/iniciar', (c) => guard(c, (cid) => { iniciar(cid); return estado(cid) }))
  api.post('/autonoma/:id/pausar', (c) => guard(c, async (cid) => { pausar(cid, !!(await c.req.json().catch(() => ({}))).paused); return estado(cid) }))
  api.post('/autonoma/:id/acao', (c) => guard(c, async (cid) => { const b = await c.req.json().catch(() => ({})); return agir(cid, Number(b.character_id), b.text) }))
  api.post('/autonoma/:id/desfazer', (c) => guard(c, (cid) => ({ turn_id: desfazer(cid) })))
  api.get('/autonoma/:id/registro', (c) => guard(c, registro))
}
```

O total de tokens soma `data.usage` de todo o registro (narrações e reescritas da história), inclusive turnos desfeitos: o custo já foi pago.

Em `src/server/app.ts`, junto das outras: `import autonomaRoutes from './routes/autonoma'` e `autonomaRoutes(api)`.

Em `docs/design.md`, na lista de rotas, acrescente:

```
GET  /api/autonoma/:id?personagem=  estado da mesa autônoma (vez, cena, combate, turnos, história, ficha); pula a vez se o prazo estourou
PUT  /api/autonoma/:id/config       { tom, ambientacao, premissa, ganchos, regras_casa, limites, prazo_horas, recentes, ordem, cena_inicial }
POST /api/autonoma/:id/iniciar      abre a cena inicial e dá a vez ao primeiro da ordem
POST /api/autonoma/:id/pausar       { paused }
POST /api/autonoma/:id/acao         { character_id, text } → { turn_id, narration }; só na vez do personagem
POST /api/autonoma/:id/desfazer     desfaz o último turno de jogador e os turnos de NPC depois dele
GET  /api/autonoma/:id/registro     turnos com tokens, erros do narrador e o total de tokens
WS   /ws                            também { type: 'autonoma', campaign_id } a cada mudança da mesa
```

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test 2>&1 | tail -30 && npm run typecheck`
Expected: todos passam.

- [ ] **Passo 5: commit**

```bash
git add src/server/routes/autonoma.ts src/server/app.ts src/shared/types.ts docs/design.md tests/autonoma.test.ts
git commit -m "Mesa: rotas da mesa autônoma"
```

---

### Tarefa 7: tela do jogador

**Arquivos:**
- Criar: `src/web/autonoma/Jogar.tsx`, `src/web/autonoma/autonoma.css`
- Modificar: `src/web/App.tsx` (rotas `/jogar/:id` e `/jogar/:id/:pid`, fora do `Layout`)

**Interfaces:**
- Consome: `GET /api/autonoma/:id?personagem=`, `POST /api/autonoma/:id/acao`, WS `{ type: 'autonoma', campaign_id }`; `getJson`, `postJson`, `useWs` de `src/web/api.ts`; tipos `AutonomaEstado`, `AutonomaTurno` de `src/shared/types.ts`.
- Produz: componente `Jogar` (default export).

Sem teste automatizado de UI (o repositório não tem); a verificação é `npm run typecheck`, `npm run build` e o teste visual da Tarefa 9.

Comportamento (spec, seção Jogador; celular primeiro, largura máxima ~640px centrada):
1. `/jogar/:id` sem personagem: título "Quem é você?" e um botão por personagem da ordem (`estado.personagens`), que leva a `/jogar/:id/:pid`.
2. Cabeçalho: nome do personagem, título da cena; à direita uma etiqueta de status: "Sua vez" (indigo) quando `vez.character_id === pid`; "Vez de {nome}" quando não; "Pausada" quando `paused`; "O narrador está escrevendo…" quando `ocupado`. Mostre o prazo em hora local quando for a vez dele (`Prazo: qua 18:30`).
3. "Desde a sua última vez": os turnos depois do último turno `done` deste personagem (todos, se ele ainda não jogou), cada um com quem agiu, a ação (em `--dim`) e a narração (texto de leitura, 16px/1.65 como `read-aloud` do DESIGN.md). Turnos `skipped` aparecem como linha discreta "Vez de X pulada". Turnos `undone` não aparecem.
4. Combate (se `combate`): rodada, quem está ativo, lista de combatentes com PV para PJs e `estado` para NPCs, condições como etiquetas.
5. Caixa de ação: `<textarea>` com rótulo "Sua ação", botão "Agir" (primário). Desabilitada fora da vez, em pausa ou com o narrador ocupado; enquanto envia, o botão mostra "Narrando…". Erro do servidor aparece embaixo em `--bad`. Ctrl/Cmd+Enter envia. Depois do envio, limpa o texto.
6. Abas embaixo (botões, `role="tablist"`): "Ficha" (PV e recursos `cur/max`, atributos e perícias como `d8`, XP), "Inventário" (lista `qty× nome — notas`, ou "Vazio"), "Histórico" (todos os turnos em ordem, mais `estado.historia` no topo como "A história até aqui").
7. Recarrega o estado ao montar, a cada mensagem WS `autonoma` com o mesmo `campaign_id` e a cada 60 s (para o prazo).

- [ ] **Passo 1: escrever `Jogar.tsx` e `autonoma.css`**

```tsx
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getJson, postJson, useWs } from '../api'
import type { AutonomaEstado, AutonomaTurno } from '../../shared/types'
import './autonoma.css'

const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })

export function useEstado(cid: number, pid?: number) {
  const [s, setS] = useState<AutonomaEstado | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => getJson<AutonomaEstado>(`/api/autonoma/${cid}${pid ? `?personagem=${pid}` : ''}`).then((x) => { setS(x); setErr('') }, (e) => setErr(e.message)), [cid, pid])
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t) }, [load])
  useWs((m) => { if (m.type === 'autonoma' && m.campaign_id === cid) load() })
  return { s, err, load }
}

export function Turno({ t }: { t: AutonomaTurno }) {
  if (t.status === 'skipped') return <p className="au-skip">Vez de {t.who} pulada (prazo).</p>
  return (
    <article className="au-turn">
      <header><b>{t.who}</b>{t.status === 'running' && <span className="au-dim"> · narrando…</span>}</header>
      {t.action && <p className="au-act">{t.action}</p>}
      {t.narration && <p className="au-nar">{t.narration}</p>}
    </article>
  )
}

export default function Jogar() {
  const cid = Number(useParams().id), pid = Number(useParams().pid) || undefined
  const { s, err, load } = useEstado(cid, pid)
  const [text, setText] = useState(''), [sending, setSending] = useState(false), [sendErr, setSendErr] = useState('')
  const [tab, setTab] = useState<'ficha' | 'inv' | 'hist'>('ficha')
  const turnos = useMemo(() => (s?.turnos ?? []).filter((t) => t.status !== 'undone'), [s])
  const desde = useMemo(() => {
    const last = turnos.map((t) => t.character_id === pid && t.status === 'done').lastIndexOf(true)
    return turnos.slice(last + 1)
  }, [turnos, pid])
  if (err) return <main className="au"><p className="au-bad">{err}</p></main>
  if (!s) return <main className="au"><p className="au-dim">Carregando…</p></main>
  if (!pid) return (
    <main className="au">
      <h1>Quem é você?</h1>
      <div className="au-pick">{s.personagens.map((p) => <Link key={p.id} className="au-btn" to={`/jogar/${cid}/${p.id}`}>{p.name}</Link>)}</div>
      {!s.personagens.length && <p className="au-dim">O mestre ainda não escolheu a ordem dos jogadores.</p>}
    </main>
  )
  const mine = s.vez?.character_id === pid
  const can = mine && !s.paused && !s.ocupado && !sending
  const status = s.paused ? 'Pausada' : s.ocupado ? 'O narrador está escrevendo…' : !s.started ? 'A mesa não começou' : mine ? 'Sua vez' : `Vez de ${s.vez?.name}`
  const send = async () => {
    if (!can || !text.trim()) return
    setSending(true); setSendErr('')
    try { await postJson(`/api/autonoma/${cid}/acao`, { character_id: pid, text }); setText('') } catch (e) { setSendErr((e as Error).message) }
    setSending(false); load()
  }
  const d = s.personagem?.data
  return (
    <main className="au">
      <header className="au-top">
        <div><h1>{s.personagem?.name ?? '?'}</h1>{s.cena && <p className="au-dim">{s.cena.title}</p>}</div>
        <span className={'au-tag' + (mine && !s.paused ? ' on' : '')}>{status}</span>
      </header>
      {mine && s.vez && !s.paused && <p className="au-dim au-small">Prazo: {hora(s.vez.prazo)}</p>}
      {s.cena?.text && !desde.length && <p className="au-nar">{s.cena.text}</p>}
      {desde.length > 0 && <section><h2>Desde a sua última vez</h2>{desde.map((t) => <Turno key={t.id} t={t} />)}</section>}
      {s.combate && (
        <section className="au-box">
          <h2>Combate · rodada {s.combate.round}</h2>
          <ul className="au-comb">{s.combate.combatentes.map((c) => (
            <li key={c.name} className={c.name === s.combate!.ativo ? 'on' : ''}>
              <span>{c.name}</span>
              <span className="au-dim">{c.pc ? `${c.hp_cur}/${c.hp_max} PV` : c.estado}{c.conditions.map((x) => <i key={x} className="au-cond">{x}</i>)}</span>
            </li>))}</ul>
        </section>
      )}
      <section className="au-box">
        <label htmlFor="acao"><h2>Sua ação</h2></label>
        <textarea id="acao" rows={4} value={text} disabled={!can} placeholder={can ? 'O que você faz?' : ''} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
        <div className="au-row"><button className="au-btn pri" disabled={!can || !text.trim()} onClick={send}>{sending ? 'Narrando…' : 'Agir'}</button></div>
        {sendErr && <p className="au-bad">{sendErr}</p>}
      </section>
      <nav className="au-tabs" role="tablist">
        {([['ficha', 'Ficha'], ['inv', 'Inventário'], ['hist', 'Histórico']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>))}
      </nav>
      {tab === 'ficha' && d && (
        <section className="au-box au-sheet">
          {Object.entries(d.resources ?? {}).map(([k, r]) => <p key={k}><b>{k.toUpperCase()}</b> {r.cur}/{r.max}</p>)}
          {Object.entries({ ...d.attributes, ...d.skills }).map(([k, v]) => <p key={k}><b>{k}</b> d{v}</p>)}
          <p><b>XP</b> {d.xp ?? 0}</p>
        </section>
      )}
      {tab === 'inv' && <section className="au-box">{d?.inventory?.length ? <ul>{d.inventory.map((i) => <li key={i.name}>{i.qty}× {i.name}{i.notes ? ` — ${i.notes}` : ''}</li>)}</ul> : <p className="au-dim">Vazio</p>}</section>}
      {tab === 'hist' && (
        <section>
          {s.historia && <article className="au-box"><h2>A história até aqui</h2><p className="au-nar">{s.historia}</p></article>}
          {turnos.map((t) => <Turno key={t.id} t={t} />)}
        </section>
      )}
    </main>
  )
}
```

As chaves de atributo e perícia aparecem como estão na ficha (`fisico`, `luta`); se ficar feio no teste visual, troque pelos rótulos do sistema (`GET /api/campaigns/:id` → `system_id` → `GET /api/systems/:id`), sem mudar a API da mesa.

`src/web/autonoma/autonoma.css` (só variáveis de `styles.css`; sem cor nova):

```css
.au { max-width: 640px; margin: 0 auto; padding: 18px 16px 48px; display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
.au h1 { font-size: 20px; } .au h2 { font-size: 12.5px; color: var(--dim); font-weight: 600; margin-bottom: 8px; }
.au-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.au-tag { flex: none; font-size: 12.5px; font-weight: 600; padding: 4px 10px; border-radius: 12px; background: var(--raise); color: var(--dim); }
.au-tag.on { background: var(--ac2); color: var(--acl); }
.au-dim { color: var(--dim); } .au-small { font-size: 12.5px; } .au-bad { color: var(--bad); margin-top: 6px; }
.au-box { background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); padding: 12px 14px; }
.au-turn { padding: 12px 0; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }
.au-act { color: var(--dim); }
.au-nar { font-size: 16px; line-height: 1.65; color: #e4e0d8; white-space: pre-wrap; }
.au-skip { color: var(--faint); font-size: 12.5px; padding: 6px 0; }
.au textarea { width: 100%; resize: vertical; background: var(--bg); border: 1px solid var(--line2); border-radius: 6px; padding: 10px; font-size: 16px; }
.au textarea:disabled { opacity: .5; }
.au-row { display: flex; justify-content: flex-end; margin-top: 8px; }
.au-btn { display: inline-flex; align-items: center; height: 36px; padding: 0 14px; border-radius: 6px; border: 1px solid var(--line2); background: var(--raise); color: var(--text); font-weight: 600; }
.au-btn:hover { background: var(--raise2); text-decoration: none; }
.au-btn.pri { background: var(--ac); border-color: var(--ac); color: var(--ink); }
.au-btn:disabled { opacity: .45; }
.au-pick { display: flex; flex-wrap: wrap; gap: 8px; }
.au-comb { list-style: none; margin: 0; padding: 0; } .au-comb li { display: flex; justify-content: space-between; padding: 4px 0; }
.au-comb li.on span:first-child { color: var(--acl); font-weight: 600; }
.au-cond { font-style: normal; font-size: 11px; margin-left: 6px; padding: 1px 6px; border-radius: 4px; background: var(--raise2); color: var(--crit); }
.au-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--line); }
.au-tabs button { background: none; border: 0; padding: 8px 12px; color: var(--dim); font-weight: 600; border-bottom: 2px solid transparent; }
.au-tabs button[aria-selected=true] { color: var(--text); border-bottom-color: var(--ac); }
.au-sheet { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px 12px; }
.au-sheet b { color: var(--dim); font-weight: 600; margin-right: 6px; }
```

Em `src/web/App.tsx`, antes de `<Route path="/c/:id" ...>`:

```tsx
      <Route path="/jogar/:id" element={<Jogar />} />
      <Route path="/jogar/:id/:pid" element={<Jogar />} />
```

(import `Jogar from './autonoma/Jogar'`).

- [ ] **Passo 2: verificar**

Run: `npm run typecheck && npm run build 2>&1 | tail -5 && npm test 2>&1 | tail -5`
Expected: sem erro.

- [ ] **Passo 3: commit**

```bash
git add src/web/autonoma src/web/App.tsx
git commit -m "Mesa: tela do jogador"
```

---

### Tarefa 8: tela de configuração do mestre

**Arquivos:**
- Criar: `src/web/autonoma/Mestre.tsx`
- Modificar: `src/web/App.tsx` (rota `/c/:id/autonoma`, **antes** de `/c/:id/*`), `src/web/workspace/Workspace.tsx` (item "Mesa autônoma" no menu da campanha), `src/web/autonoma/autonoma.css` (classes de formulário)

**Interfaces:**
- Consome: `useEstado` e `Turno` de `Jogar.tsx`; `GET /api/autonoma/:id/registro`, `PUT /config`, `POST /iniciar`, `/pausar`, `/desfazer`; tipos `MesaConfig`, `AutonomaRegistro`.
- Produz: componente `Mestre` (default export).

Comportamento (spec, seção Mestre):
1. Cabeçalho: "Mesa autônoma · {campanha}" com link "Voltar à campanha" (`/c/:id`); etiqueta de status igual à do jogador (vez, pausa, narrando).
2. Formulário "Campanha" com `<textarea>` para Tom, Ambientação, Premissa, Ganchos de história, Regras da casa, Limites de conteúdo; `<input type=number>` para Prazo por turno (horas, padrão 24) e Turnos recentes no contexto (padrão 6); Cena inicial (título e texto). Botão "Salvar". Mensagem "Salvo." ou o erro do servidor.
3. "Ordem dos jogadores": cada PJ da campanha (`estado.pcs`) com checkbox "joga" e botões ↑ ↓ para mudar a posição; a ordem salva junto com o formulário. Um link "Abrir a aba de {nome}" por jogador da ordem (`/jogar/:id/:pid`, `target="_blank"`), para fingir os jogadores. O mestre pode pôr o próprio PJ na ordem.
4. Controles: "Começar" (quando `!started`; com `started` vira "Recomeçar", que pede confirmação com `confirm()` nativo — o servidor abre uma cena nova e dá a vez ao primeiro), "Pausar"/"Retomar", "Desfazer último turno" (desabilitado se ocupado). Erros aparecem embaixo em `--bad`.
5. "Registro": total de tokens (`entrada · saída · cache lido · cache escrito · chamadas`); lista de turnos (mais novo em cima) com `Turno` + linha mono com os tokens do turno e o status (`desfeito`, `erro`, `pulado`); lista "Erros do narrador" com `text` e hora.
6. Recarrega estado e registro ao montar e a cada WS `autonoma` da campanha.

- [ ] **Passo 1: escrever `Mestre.tsx`**

```tsx
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getJson, postJson, useWs } from '../api'
import type { AutonomaRegistro, MesaConfig } from '../../shared/types'
import { Turno, useEstado } from './Jogar'
import './autonoma.css'

const TEXTOS: [keyof MesaConfig, string][] = [['tom', 'Tom'], ['ambientacao', 'Ambientação'], ['premissa', 'Premissa'], ['ganchos', 'Ganchos de história'], ['regras_casa', 'Regras da casa'], ['limites', 'Limites de conteúdo']]
const fmt = (n = 0) => n.toLocaleString('pt-BR')

export default function Mestre() {
  const cid = Number(useParams().id)
  const { s, err, load } = useEstado(cid)
  const [cfg, setCfg] = useState<MesaConfig | null>(null)
  const [reg, setReg] = useState<AutonomaRegistro | null>(null)
  const [msg, setMsg] = useState(''), [bad, setBad] = useState('')
  const [nome, setNome] = useState('')
  const loadReg = () => getJson<AutonomaRegistro>(`/api/autonoma/${cid}/registro`).then(setReg, () => {})
  useEffect(() => { loadReg(); getJson<{ name: string }>(`/api/campaigns/${cid}`).then((c) => setNome(c.name), () => {}) }, [cid])
  useWs((m) => { if (m.type === 'autonoma' && m.campaign_id === cid) loadReg() })
  useEffect(() => { if (s && !cfg) setCfg(s.config) }, [s, cfg])
  if (err) return <main className="au au-wide"><p className="au-bad">{err}</p></main>
  if (!s || !cfg) return <main className="au au-wide"><p className="au-dim">Carregando…</p></main>
  const ordem = cfg.ordem ?? []
  const set = (patch: Partial<MesaConfig>) => { setCfg({ ...cfg, ...patch }); setMsg('') }
  const move = (id: number, d: -1 | 1) => { const o = [...ordem], i = o.indexOf(id), j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; set({ ordem: o }) }
  const run = async (f: () => Promise<unknown>, ok = '') => { setBad(''); setMsg(''); try { await f(); setMsg(ok); load(); loadReg() } catch (e) { setBad((e as Error).message) } }
  const salvar = () => run(() => fetch(`/api/autonoma/${cid}/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cfg) })
    .then(async (r) => { if (!r.ok) throw new Error((await r.json()).error) }), 'Salvo.')
  const status = s.paused ? 'Pausada' : s.ocupado ? 'Narrando…' : !s.started ? 'Não começou' : `Vez de ${s.vez?.name}`
  return (
    <main className="au au-wide">
      <header className="au-top">
        <div><h1>Mesa autônoma · {nome}</h1><Link to={`/c/${cid}`}>Voltar à campanha</Link></div>
        <span className="au-tag on">{status}</span>
      </header>
      <section className="au-box au-form">
        <h2>Campanha</h2>
        {TEXTOS.map(([k, l]) => <label key={k}><span>{l}</span><textarea rows={2} value={(cfg[k] as string) ?? ''} onChange={(e) => set({ [k]: e.target.value })} /></label>)}
        <div className="au-row2">
          <label><span>Prazo por turno (horas)</span><input type="number" min={1} value={cfg.prazo_horas ?? 24} onChange={(e) => set({ prazo_horas: Number(e.target.value) })} /></label>
          <label><span>Turnos recentes no contexto</span><input type="number" min={1} max={20} value={cfg.recentes ?? 6} onChange={(e) => set({ recentes: Number(e.target.value) })} /></label>
        </div>
        <label><span>Cena inicial: título</span><input value={cfg.cena_inicial?.title ?? ''} onChange={(e) => set({ cena_inicial: { ...cfg.cena_inicial, title: e.target.value } })} /></label>
        <label><span>Cena inicial: texto</span><textarea rows={3} value={cfg.cena_inicial?.text ?? ''} onChange={(e) => set({ cena_inicial: { ...cfg.cena_inicial, text: e.target.value } })} /></label>
        <h2>Ordem dos jogadores</h2>
        <ul className="au-order">{s.pcs.map((p) => {
          const i = ordem.indexOf(p.id)
          return (
            <li key={p.id}>
              <label className="au-check"><input type="checkbox" checked={i >= 0} onChange={(e) => set({ ordem: e.target.checked ? [...ordem, p.id] : ordem.filter((x) => x !== p.id) })} />{i >= 0 ? `${i + 1}. ` : ''}{p.name}</label>
              {i >= 0 && <span><button className="au-btn sm" aria-label={`Subir ${p.name}`} onClick={() => move(p.id, -1)}>↑</button><button className="au-btn sm" aria-label={`Descer ${p.name}`} onClick={() => move(p.id, 1)}>↓</button><a href={`/jogar/${cid}/${p.id}`} target="_blank" rel="noreferrer">Abrir a aba de {p.name}</a></span>}
            </li>)
        })}</ul>
        {!s.pcs.length && <p className="au-dim">A campanha não tem personagens de jogador.</p>}
        <div className="au-row"><button className="au-btn pri" onClick={salvar}>Salvar</button></div>
      </section>
      <section className="au-box au-ctl">
        <button className="au-btn pri" onClick={() => (!s.started || confirm('Recomeçar abre uma cena nova e dá a vez ao primeiro da ordem. Continuar?')) && run(() => postJson(`/api/autonoma/${cid}/iniciar`))}>{s.started ? 'Recomeçar' : 'Começar'}</button>
        <button className="au-btn" disabled={!s.started} onClick={() => run(() => postJson(`/api/autonoma/${cid}/pausar`, { paused: !s.paused }))}>{s.paused ? 'Retomar' : 'Pausar'}</button>
        <button className="au-btn" disabled={!s.started || s.ocupado} onClick={() => run(() => postJson(`/api/autonoma/${cid}/desfazer`), 'Turno desfeito.')}>Desfazer último turno</button>
      </section>
      {msg && <p className="au-dim">{msg}</p>}{bad && <p className="au-bad">{bad}</p>}
      {reg && (
        <section>
          <h2>Registro</h2>
          <p className="au-mono">Tokens: {fmt(reg.total.input)} entrada · {fmt(reg.total.output)} saída · {fmt(reg.total.cache_read)} cache lido · {fmt(reg.total.cache_write)} cache escrito · {fmt(reg.total.calls)} chamadas</p>
          {reg.erros.length > 0 && <div className="au-box"><h2>Erros do narrador</h2>{reg.erros.map((e) => <p key={e.id} className="au-bad au-small">{new Date(e.created_at).toLocaleString('pt-BR')} · {e.text}</p>)}</div>}
          {reg.turnos.map((t) => (
            <div key={t.id} className={t.status === 'undone' ? 'au-undone' : ''}>
              <Turno t={t} />
              <p className="au-mono">{{ done: '', running: 'narrando', error: 'erro', skipped: 'pulado', undone: 'desfeito' }[t.status]} {t.usage.calls ? `· ${fmt(t.usage.input)} in · ${fmt(t.usage.output)} out · ${fmt(t.usage.cache_read)} cache` : ''}</p>
            </div>))}
        </section>
      )}
    </main>
  )
}
```

Acrescente em `autonoma.css`:

```css
.au-wide { max-width: 860px; }
.au-form { display: flex; flex-direction: column; gap: 10px; }
.au-form label { display: flex; flex-direction: column; gap: 4px; } .au-form label > span { font-size: 12.5px; font-weight: 600; color: var(--dim); }
.au-form input:not([type=checkbox]) { background: var(--bg); border: 1px solid var(--line2); border-radius: 6px; height: 34px; padding: 0 10px; }
.au-form textarea { font-size: 13.5px; }
.au-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.au-order { list-style: none; margin: 0; padding: 0; } .au-order li { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 4px 0; }
.au-order li span { display: flex; gap: 6px; align-items: center; }
.au-check { flex-direction: row !important; align-items: center; gap: 8px !important; }
.au-btn.sm { height: 26px; padding: 0 8px; }
.au-ctl { display: flex; gap: 8px; flex-wrap: wrap; }
.au-mono { font: 500 12px var(--mono); color: var(--faint); }
.au-undone { opacity: .45; }
```

Em `App.tsx`, antes de `<Route path="/c/:id/*" ...>`: `<Route path="/c/:id/autonoma" element={<Mestre />} />` (import `Mestre from './autonoma/Mestre'`).

Em `Workspace.tsx`, no menu da campanha (`menu === 'camp'`), depois do `<hr />` que segue "Todas as campanhas", acrescente:

```tsx
                <button role="menuitem" onClick={() => { setMenu(null); nav(`/c/${cid}/autonoma`) }}>Mesa autônoma</button>
                <hr />
```

- [ ] **Passo 2: verificar**

Run: `npm run typecheck && npm run build 2>&1 | tail -5 && npm test 2>&1 | tail -5`
Expected: sem erro.

- [ ] **Passo 3: commit**

```bash
git add src/web/autonoma src/web/App.tsx src/web/workspace/Workspace.tsx
git commit -m "Mesa: tela de configuração do mestre"
```

---

### Tarefa 9: documentação, roteiro manual e teste visual

**Arquivos:**
- Modificar: `README.md`
- Criar: `docs/mesa-autonoma-roteiro.md`

- [ ] **Passo 1: README**

Acrescente uma seção "Mesa autônoma (fase 2, local)" com:
- o que é, em duas frases;
- as variáveis de ambiente:
  - `FABLELIGHT_NARRADOR=falso`: narrador falso, sem API. Repete a ação; linhas `!ferramenta {json}` na ação viram chamadas do motor (ex.: `!teste {"character":"Ana","skill":"Percepção","dt":"Padrão"}`).
  - `ANTHROPIC_API_KEY=...` (ou `ant auth login`): narrador de verdade.
  - `FABLELIGHT_MODELO`: padrão `claude-haiku-5-5`.
  - `RPGTABLE_DB=/caminho/teste.db`: banco separado para testar sem mexer no seu.
- como rodar com o falso: `RPGTABLE_DB=/tmp/fl-teste/rpg.db FABLELIGHT_NARRADOR=falso npm run dev`, abrir `http://localhost:5173/c/<id>/autonoma` e uma aba `/jogar/<id>/<pid>` por jogador;
- como rodar com o de verdade: copiar o banco (`cp data/rpgtable.db /tmp/fl-teste/rpg.db`), `ant auth login` ou `export ANTHROPIC_API_KEY=...`, `RPGTABLE_DB=/tmp/fl-teste/rpg.db npm run dev`, e seguir `docs/mesa-autonoma-roteiro.md`;
- onde ver o custo: tela do mestre, "Registro" (tokens por turno e total).

- [ ] **Passo 2: roteiro manual**

`docs/mesa-autonoma-roteiro.md`: roteiro da spec (3 jogadores, exploração e um combate), em passos numerados com o que conferir em cada um:
1. Preparar: cópia do banco, servidor com a chave, campanha no sistema Núcleo d4–d12 com três PJs (Ana, Bruno, Caio) com atributos, perícias e PV; criatura "Lobo" no bestiário (PV 6, armadura 1, dano 1d6).
2. Tela do mestre: preencher tom, ambientação, premissa, ganchos, limites; prazo 24h; ordem Ana, Bruno, Caio; cena inicial "Estrada do norte"; Começar. Conferir: aba de Ana diz "Sua vez".
3. Exploração, uma rodada (uma ação por jogador, cada um na sua aba): Ana procura rastros (espera um `teste` de Percepção no registro), Bruno fala com um NPC inventado pelo narrador (espera `registrar_fato`), Caio pega algo (espera `dar_item`, inventário de Caio muda). Conferir em cada turno: a vez passou, a aba dos outros mostra "Desde a sua última vez", o registro do mestre mostra tokens e, a partir do segundo turno, `cache lido` maior que zero.
4. Errar de propósito: Ana escreve "uso a perícia Voar"; conferir que o narrador corrige ou narra sem efeito e que o erro aparece em "Erros do narrador".
5. Combate: Bruno provoca os lobos ("Grito para os lobos virem"); espera `iniciar_combate`. Conferir: bloco de combate nas abas, NPC age sozinho entre Caio e Ana, ataques usam `ataque` (rolagem e dano no registro), PV muda.
6. Fim do combate: lutar até os lobos caírem; conferir "Fim do combate", PV dos PJs volta para a ficha, a vez segue a ordem.
7. Fechar a cena: alguém diz "seguimos para a vila"; espera `encerrar_cena`; conferir nova cena no cabeçalho e "A história até aqui" no Histórico.
8. Mestre: Pausar (aba do jogador bloqueia), Retomar, Desfazer último turno (efeito volta, vez volta).
9. Anotar o custo: total de tokens no registro; multiplicar pelos preços do Haiku 5.5 (US$ 0,10/M entrada, US$ 0,50/M saída; leitura de cache mais barata) e escrever o custo por turno no fim do arquivo.

- [ ] **Passo 3: teste visual (quem coordena faz, no navegador)**

Run: `RPGTABLE_DB=/tmp/fl-visual/rpg.db FABLELIGHT_NARRADOR=falso npm run dev`
Montar pela API uma campanha com 3 PJs e um Lobo; abrir a tela do mestre, configurar, começar; abrir 3 abas de jogador; jogar uma rodada com ações simples e com `!teste {...}`, `!iniciar_combate {...}` e `!ataque {...}`; conferir pausa e desfazer. Tirar screenshot das duas telas (celular ~390px na do jogador). Corrigir o que estiver quebrado antes de seguir.

- [ ] **Passo 4: verificação final e commit**

Run: `npm test 2>&1 | tail -5 && npm run typecheck && npm run build 2>&1 | tail -3`

```bash
git add README.md docs/mesa-autonoma-roteiro.md
git commit -m "Mesa: README e roteiro de teste manual da fase 2"
```

---

## Fora desta fase (de propósito)

- Resumo por sessão (`summaries.kind = 'session'`): a tabela aceita, mas na mesa assíncrona não há sessão marcada. Entra quando o mestre puder fechar uma sessão.
- `trocar_trilha`: é da fase 5 (ambientação).
- `proximo_turno` como ferramenta: a vez anda em código ao fim de cada turno (inclusive em combate). Dar essa ferramenta ao narrador faria a vez andar duas vezes.
- Turno de NPC quando o prazo de um jogador estoura em combate: o encontro avança e o NPC age na próxima ação de jogador (ver `ponytail:` em `tick`).
- Desfazer não apaga cena nova nem encontro novo criados no turno, e não reverte condições (o motor não tem `undo` para `cond`).
- Login, convites e trava da CRUD: fase 3. Os jogadores escolhem o personagem pela URL.
- Telegram: fase 4.
