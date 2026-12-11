# Mesa autônoma, fase 1: motor no servidor. Plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** levar as regras de `/dano`, `/cura`, `/pv`, `/cond`, `/turno` e o desfazer para `src/server/engine/`, expor por `POST /api/campaigns/:id/acao` e `POST /api/campaigns/:id/desfazer`, fazer a tela do mestre usar essas rotas sem mudar o comportamento, e somar teste de perícia com dados digitais, inventário e XP.

**Arquitetura:** o motor é um conjunto de funções síncronas `op(ctx, args) => { entry, result? }` sobre `node:sqlite`. Cada função valida, grava e escreve a entrada em `log_entries` dentro de uma transação. Erro de regra é `EngineError` e vira HTTP 400 com a mesma mensagem que o mestre vê hoje. O navegador continua fazendo só o parse do texto do comando (`tail`, `need`) e manda argumentos estruturados; são os mesmos argumentos que o narrador vai mandar na fase 2.

**Stack:** React + Vite, Hono, `node:sqlite`, TypeScript, testes `node:test` com `tsx` (`npm test`), `npm run typecheck`.

**Spec:** `docs/superpowers/specs/2026-12-10-mesa-autonoma-design.md` (seções "O que muda", "Fases de entrega" item 1 e "Testes").

## Restrições globais

- A IA nunca faz conta: regras, dados, PV, inventário e XP ficam em código (`src/server/engine/`).
- Comportamento dos comandos do mestre igual ao de hoje: mesmas mensagens de erro, mesmo texto e mesmo `data` em `log_entries`, mesmo desfazer.
- Inventário entra como `inventory: { name, qty, notes? }[]` e XP como `xp: number` em `CharacterData`.
- Dados digitais: o servidor sorteia e passa os valores para `evaluate` de `src/shared/dice.ts`. O modo de dados físicos (`/rolar`, calculadora) continua igual.
- Nenhuma dependência nova.
- Testes do motor com `node:test`, uma regra por teste.
- Textos da interface e mensagens de erro em português, no tom das mensagens atuais.

## Foco da revisão

1. **Número vindo como texto** (`"5"`): o narrador da fase 2 vai mandar JSON de modelo. `amount: "5"` deve funcionar como 5; `"abc"` deve dar "Falta o número." (teste na Tarefa 2).
2. **Encontro ativo velho no navegador**: o `localStorage` pode apontar para um encontro apagado ou de outra campanha. O servidor deve cair no último encontro da campanha, como o navegador faz hoje (teste na Tarefa 2).
3. **Desfazer depois de o mestre editar a ficha**: desfazer `dar_item` ou `dar_xp` não pode apagar outras edições feitas na ficha depois (teste na Tarefa 7).
4. **Entradas antigas do registro**: entradas gravadas antes desta fase têm `undo: { character_id, key, cur }` e precisam continuar desfazíveis (teste na Tarefa 5, que usa o mesmo formato).
5. **Nomes parecidos e acentos**: `carnical` acha `Carniçal`; `carn` com `Carniçal 1` e `Carniçal 10` pede para especificar (testes na Tarefa 1 e na Tarefa 2).

---

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `src/shared/text.ts` (novo) | `norm` e `pickOne`, usados no navegador e no servidor |
| `src/shared/dice.ts` | ganha `rollData` (formato do cartão de rolagem no registro) |
| `src/shared/types.ts` | ganha `LogKind`, `LogEntry`, `InventoryItem`; `CharacterData` ganha `inventory?` e `xp?` |
| `src/server/engine/core.ts` (novo) | `EngineError`, `fail`, `tx`, `log`, `int`, `pick`, leitura de sistema, encontro e personagens |
| `src/server/engine/combat.ts` (novo) | `dano`, `cura`, `pv`, `cond`, `advance`, `turno` |
| `src/server/engine/character.ts` (novo) | `dar_item`, `tirar_item`, `dar_xp`, `teste` |
| `src/server/engine/index.ts` (novo) | tabela `OPS` e `undoLast` |
| `src/server/routes/engine.ts` (novo) | `POST /campaigns/:id/acao` e `POST /campaigns/:id/desfazer` |
| `src/server/routes/combat.ts` | `/encounters/:id/next` passa a usar `advance` do motor |
| `src/server/app.ts` | registra `engineRoutes` |
| `src/web/workspace/util.ts` | `norm` passa a vir de `src/shared/text.ts` |
| `src/web/workspace/log.ts` | tipos vêm do shared; ganha `act`; `undoLast` chama a API |
| `src/web/workspace/commands.ts` | `/dano`, `/cura`, `/pv`, `/cond`, `/turno` chamam `act` |
| `docs/design.md` | lista das rotas da API |
| `tests/text.test.ts` (novo), `tests/dice.test.ts`, `tests/engine.test.ts` (novo) | testes |

Fica como está, de propósito: `/rodada`, `/rolar`, `/cena`, `/nota`, `/abrir`, `/layout`, a calculadora e a CRUD genérica. Nenhum deles está na lista da fase 1.

---

### Tarefa 1: helpers compartilhados (`norm`, `pickOne`, `rollData`, tipos do registro)

**Arquivos:**
- Criar: `src/shared/text.ts`
- Modificar: `src/shared/dice.ts`, `src/shared/types.ts`, `src/web/workspace/util.ts:1-2`, `src/web/workspace/log.ts:1-35`, `src/web/workspace/commands.ts:1-50`
- Teste: `tests/text.test.ts` (novo), `tests/dice.test.ts`

**Interfaces:**
- Produz: `norm(s: string | null | undefined): string`; `pickOne<T>(q: string, list: T[], name: (x: T) => string, what: string): T` (lança `Error` com as mensagens de hoje); `rollData(res: RollResult, dice: Die[], extra?: { dt?; modifier?; label?; who?; mode? })`; tipos `LogKind`, `LogEntry`, `InventoryItem`; `CharacterData.inventory?: InventoryItem[]`, `CharacterData.xp?: number`.

- [ ] **Passo 1: escrever os testes que falham**

`tests/text.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { norm, pickOne } from '../src/shared/text'

const l = ['Carniçal 1', 'Carniçal 10', 'Ana']
const id = (x: string) => x

test('norm tira acento e caixa', () => {
  assert.equal(norm('Carniçal ÁGIL'), 'carnical agil')
  assert.equal(norm(null), '')
})

test('pickOne: exato vence parcial, acento e caixa não importam', () => {
  assert.equal(pickOne('carnical 1', l, id, 'o alvo'), 'Carniçal 1')
  assert.equal(pickOne('an', l, id, 'o alvo'), 'Ana')
})

test('pickOne: mensagens de erro de hoje', () => {
  assert.throws(() => pickOne('carn', l, id, 'o alvo'), { message: '“carn” combina com Carniçal 1, Carniçal 10. Seja mais específico.' })
  assert.throws(() => pickOne('  ', l, id, 'o alvo'), { message: 'Informe o alvo. Opções: Carniçal 1, Carniçal 10, Ana.' })
  assert.throws(() => pickOne('zumbi', [], id, 'o item'), { message: 'Nada encontrado para “zumbi”. Opções: (nenhuma).' })
})
```

No fim de `tests/dice.test.ts` (o arquivo já define `pool` e `d`; acrescente `rollData` ao import de `../src/shared/dice`):

```ts
test('rollData: cartão do registro marca os dados mantidos', () => {
  const dice = d(7, 6, 6, 2)
  const r = evaluate(pool, dice, { dt: 10 })
  const c = rollData(r, dice, { dt: 10, label: 'Luta', who: 'Ana', mode: 'pool' })
  assert.equal(c.type, 'roll')
  assert.equal(c.total, 19)
  assert.equal(c.success, true)
  assert.equal(c.margin, 9)
  assert.equal(c.who, 'Ana')
  assert.deepEqual(c.dice.map((x) => x.kept), [true, true, true, false])
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL, `Cannot find module '../src/shared/text'` e `rollData` não exportado.

- [ ] **Passo 3: implementar**

`src/shared/text.ts` (o corpo de `pickOne` é o de `commands.ts:40-49`, movido sem mudança):

```ts
/** Accent- and case-insensitive text for matching. */
export const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Picks one item by name: exact match first, then a unique partial match. Throws the message the GM sees. */
export function pickOne<T>(q: string, list: T[], name: (x: T) => string, what: string): T {
  const k = norm(q.trim())
  if (!k) throw new Error(`Informe ${what}. Opções: ${list.map(name).join(', ') || '(nenhuma)'}.`)
  const exact = list.filter((x) => norm(name(x)) === k)
  if (exact.length === 1) return exact[0]
  const m = list.filter((x) => norm(name(x)).includes(k))
  if (m.length === 1) return m[0]
  if (!m.length) throw new Error(`Nada encontrado para “${q.trim()}”. Opções: ${list.map(name).join(', ') || '(nenhuma)'}.`)
  throw new Error(`“${q.trim()}” combina com ${m.map(name).join(', ')}. Seja mais específico.`)
}
```

`src/web/workspace/util.ts`: troque a linha 2 (`export const norm = ...`) por:

```ts
export { norm } from '../../shared/text'
```

`src/web/workspace/commands.ts`: apague a função `pickOne` (linhas 40-49) e troque `import { norm } from './util'` por:

```ts
import { norm, pickOne } from '../../shared/text'
```

`src/shared/dice.ts`: acrescente no fim (a função sai de `src/web/workspace/log.ts:26-33` sem mudança; ajuste o import de tipos para incluir `RollResult` se faltar):

```ts
/** Card data for a roll in the campaign log, shared by /rolar, the calculator and the engine's teste. */
export function rollData(res: RollResult, dice: Die[], extra: { dt?: number; modifier?: number; label?: string; who?: string; mode?: string } = {}) {
  return {
    type: 'roll', total: res.total, sum: res.sum, high: res.high, low: res.low, critical: res.critical, fumble: res.fumble,
    success: res.success, margin: res.margin, dt: extra.dt, modifier: extra.modifier || undefined, label: extra.label, who: extra.who, mode: extra.mode,
    dice: dice.map((d) => ({ sides: d.sides, value: d.value, kept: res.kept.includes(d) })),
  }
}
```

`src/shared/types.ts`: acrescente e mude `CharacterData`:

```ts
export type LogKind = 'combat' | 'roll' | 'scene' | 'note' | 'system'
export interface LogEntry { id: number; campaign_id: number; session_id: number | null; kind: LogKind; text: string; data: Record<string, any>; created_at: string }
export interface InventoryItem { name: string; qty: number; notes?: string }
```

e dentro de `CharacterData`, depois de `tracks`:

```ts
  /** Optional: sheets created before the autonomous table have neither. */
  inventory?: InventoryItem[]
  xp?: number
```

`src/web/workspace/log.ts`: apague `rollData` e as definições locais de `LogKind`/`LogEntry` (linhas 5-6) e use:

```ts
import { rollData } from '../../shared/dice'
import type { LogEntry, LogKind } from '../../shared/types'
export { rollData }
export type { LogEntry, LogKind }
```

(Os imports `Die` e `RollResult` de `log.ts` ficam sem uso; apague.)

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: tudo PASS, typecheck sem erros.

- [ ] **Passo 5: commit**

```bash
git add src/shared tests/text.test.ts tests/dice.test.ts src/web/workspace/util.ts src/web/workspace/log.ts src/web/workspace/commands.ts
git commit -m "Motor: norm, pickOne e rollData no shared"
```

---

### Tarefa 2: núcleo do motor, rota `/acao`, `dano` e `cura`

**Arquivos:**
- Criar: `src/server/engine/core.ts`, `src/server/engine/combat.ts`, `src/server/engine/index.ts`, `src/server/routes/engine.ts`
- Modificar: `src/server/app.ts` (import e registro, antes da CRUD)
- Teste: `tests/engine.test.ts` (novo)

**Interfaces:**
- Consome: `pickOne`, `norm` (Tarefa 1), `LogEntry`, `LogKind`, `CharacterData`, `SystemConfig`.
- Produz:
  - `core.ts`: `class EngineError extends Error`; `fail(msg: string): never`; `one(sql, ...a): any`; `all(sql, ...a): any[]`; `parse(s: string, d: any): any`; `tx<T>(fn: () => T): T`; `interface Ctx { campaignId: number; sessionId?: number | null; encounterId?: number | null; cmd?: string }`; `interface OpResult { entry: LogEntry; result?: unknown }`; `log(ctx, kind: LogKind, text, data): LogEntry`; `logRow(id: number | bigint): LogEntry`; `int(v: unknown): number`; `pick<T>(q: string, list: T[], name: (x: T) => string, what: string): T` (como `pickOne`, mas lança `EngineError`); `systemOf(campaignId): SystemConfig`; `interface Comb`; `combatants(encId): Comb[]`; `combat(ctx): { enc: any; rows: Comb[] }`; `interface Char { id: number; name: string; kind: 'pc' | 'npc'; data: CharacterData }`; `characters(campaignId): Char[]`; `character(ctx, q: unknown): Char`; `saveData(id: number, data: CharacterData): void`; `sgn(n: number): string`.
  - `combat.ts`: `dano(ctx, { target, amount })`, `cura(ctx, { target, amount })`, ambos `OpResult`.
  - `index.ts`: `OPS: Record<string, (ctx: Ctx, args: any) => OpResult>`.
  - HTTP: `POST /api/campaigns/:id/acao` com corpo `{ op: string, args?: object, cmd?: string, session_id?: number | null, encounter_id?: number | null }` → `200 { entry, result? }`, `400 { error }` (regra), `404 { error }` (campanha).

- [ ] **Passo 1: escrever os testes que falham**

`tests/engine.test.ts` (este arquivo cresce nas próximas tarefas; o cabeçalho e `mesa()` ficam no topo):

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'engine.db')
const { app } = await import('../src/server/app')
const req = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const json = async (r: Response) => r.json() as Promise<any>

/** Campanha nova (sistema 1 = Núcleo d4–d12, sistema 2 = D20) com o encontro "Emboscada":
 *  Carniçal (7 PV, armadura 2) e Ana (PJ, 4/9 PV, armadura 0), nessa ordem. */
async function mesa(system_id = 1) {
  const camp = await json(await req('POST', '/api/campaigns', { system_id, name: 'E' }))
  const cr = await json(await req('POST', '/api/creatures', { system_id, name: 'Carniçal', stats: { hp: 7, armor: 2 } }))
  const pc = await json(await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Ana', data: { resources: { pv: { cur: 4, max: 9 } } } }))
  const enc = await json(await req('POST', '/api/encounters', { campaign_id: camp.id, name: 'Emboscada' }))
  await req('POST', `/api/encounters/${enc.id}/add`, { creature_id: cr.id })
  await req('POST', `/api/encounters/${enc.id}/add`, { character_id: pc.id })
  const acao = (op: string, args: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    req('POST', `/api/campaigns/${camp.id}/acao`, { op, args, ...extra })
  const erro = async (op: string, args: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const r = await acao(op, args, extra)
    assert.equal(r.status, 400)
    return (await json(r)).error as string
  }
  const combs = async () => (await json(await req('GET', `/api/combatants?encounter_id=${enc.id}`))) as any[]
  const char = async (id = pc.id) => json(await req('GET', `/api/characters/${id}`))
  const logs = async () => (await json(await req('GET', `/api/log_entries?campaign_id=${camp.id}`))) as any[]
  return { camp, enc, pc, acao, erro, combs, char, logs }
}

test('dano desconta a armadura, mínimo 1, não passa de 0, e registra com undo', async () => {
  const m = await mesa()
  const r = await m.acao('dano', { target: 'carnical', amount: 5 }, { cmd: '/dano carnical 5' })
  assert.equal(r.status, 200)
  const { entry } = await json(r)
  const [carn] = await m.combs()
  assert.equal(carn.hp_cur, 4)
  assert.equal(entry.kind, 'combat')
  assert.equal(entry.text, 'Carniçal −3 PV')
  assert.deepEqual(entry.data, {
    type: 'hp', name: 'Carniçal', combatant_id: carn.id, before: 7, after: 4, max: 7,
    undo: { combatant_id: carn.id, hp_cur: 7 }, amount: 5, armor: 2, sub: '5 de dano − 2 de armadura = 3', cmd: '/dano carnical 5',
  })
  await m.acao('dano', { target: 'carn', amount: 1 })
  assert.equal((await m.combs())[0].hp_cur, 3)
  await m.acao('dano', { target: 'carn', amount: 50 })
  assert.equal((await m.combs())[0].hp_cur, 0)
  assert.equal((await m.logs()).length, 3)
})

test('dano aceita número em texto', async () => {
  const m = await mesa()
  assert.equal((await m.acao('dano', { target: 'ana', amount: '2' })).status, 200)
  assert.equal((await m.combs())[1].hp_cur, 2)
  assert.equal(await m.erro('dano', { target: 'ana', amount: 'abc' }), 'Falta o número.')
})

test('dano: erros com a mensagem de hoje, sem gravar nada', async () => {
  const m = await mesa()
  assert.equal(await m.erro('dano', { target: 'carn' }), 'Falta o número.')
  assert.equal(await m.erro('dano', { target: 'carn', amount: 0 }), 'O dano precisa ser maior que zero.')
  assert.equal(await m.erro('dano', { target: 'zumbi', amount: 2 }), 'Nada encontrado para “zumbi”. Opções: Carniçal, Ana.')
  assert.equal(await m.erro('dano', { target: '', amount: 2 }), 'Informe o alvo. Opções: Carniçal, Ana.')
  assert.equal((await m.logs()).length, 0)
  assert.equal((await m.combs())[0].hp_cur, 7)
})

test('cura até o máximo', async () => {
  const m = await mesa()
  const { entry } = await json(await m.acao('cura', { target: 'ana', amount: 3 }))
  assert.equal(entry.text, 'Ana +3 PV')
  assert.equal(entry.data.amount, 3)
  await m.acao('cura', { target: 'ana', amount: 10 })
  assert.equal((await m.combs())[1].hp_cur, 9)
  assert.equal(await m.erro('cura', { target: 'ana', amount: -1 }), 'A cura precisa ser maior que zero.')
})

test('acao: op desconhecida, campanha inexistente, sem encontro, encontro vazio', async () => {
  const m = await mesa()
  assert.equal(await m.erro('constructor'), 'Ação desconhecida: constructor')
  assert.equal((await req('POST', '/api/campaigns/999999/acao', { op: 'dano', args: {} })).status, 404)
  const vazia = await json(await req('POST', '/api/campaigns', { system_id: 1, name: 'V' }))
  const r = await json(await req('POST', `/api/campaigns/${vazia.id}/acao`, { op: 'dano', args: { target: 'x', amount: 1 } }))
  assert.equal(r.error, 'Nenhum encontro ativo. Crie um no explorador.')
  await req('POST', '/api/encounters', { campaign_id: vazia.id, name: 'Vazio' })
  const r2 = await json(await req('POST', `/api/campaigns/${vazia.id}/acao`, { op: 'dano', args: { target: 'x', amount: 1 } }))
  assert.equal(r2.error, 'O encontro ativo não tem combatentes.')
})

test('encounter_id escolhe o encontro; id inválido ou de outra campanha cai no último', async () => {
  const m = await mesa()
  const outra = await mesa()
  await req('POST', '/api/encounters', { campaign_id: m.camp.id, name: 'Depois' }) // último, vazio
  assert.equal(await m.erro('dano', { target: 'ana', amount: 1 }), 'O encontro ativo não tem combatentes.')
  assert.equal((await m.acao('dano', { target: 'ana', amount: 1 }, { encounter_id: m.enc.id })).status, 200)
  assert.equal(await m.erro('dano', { target: 'ana', amount: 1 }, { encounter_id: outra.enc.id }), 'O encontro ativo não tem combatentes.')
  assert.equal(await m.erro('dano', { target: 'ana', amount: 1 }, { encounter_id: 999999 }), 'O encontro ativo não tem combatentes.')
})

test('session_id vai para a entrada do registro', async () => {
  const m = await mesa()
  const s = await json(await req('POST', '/api/sessions', { campaign_id: m.camp.id, number: 1 }))
  const { entry } = await json(await m.acao('dano', { target: 'ana', amount: 1 }, { session_id: s.id }))
  assert.equal(entry.session_id, s.id)
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL em `tests/engine.test.ts`: `POST /api/campaigns/:id/acao` ainda não existe e responde 404.

- [ ] **Passo 3: implementar**

`src/server/engine/core.ts`:

```ts
import { db } from '../db'
import { pickOne } from '../../shared/text'
import type { CharacterData, LogEntry, LogKind, SystemConfig } from '../../shared/types'

/** A rule broke: becomes HTTP 400 with this message, for the GM (or the narrator) to fix. */
export class EngineError extends Error {}
export function fail(msg: string): never { throw new EngineError(msg) }

export const one = (sql: string, ...a: any[]) => db.prepare(sql).get(...a) as any
export const all = (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[]
export const parse = (s: string, d: any) => { try { return JSON.parse(s) } catch { return d } }

/** Runs fn in one SQLite transaction: an op either writes everything (state + log) or nothing. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}

export interface Ctx { campaignId: number; sessionId?: number | null; encounterId?: number | null; cmd?: string }
export interface OpResult { entry: LogEntry; result?: unknown }

export const logRow = (id: number | bigint): LogEntry => {
  const e = one('SELECT * FROM log_entries WHERE id = ?', id)
  return { ...e, data: parse(e.data, {}) }
}
/** Same shape the browser's logEvent wrote: data plus the command text in data.cmd. */
export function log(ctx: Ctx, kind: LogKind, text: string, data: Record<string, any>): LogEntry {
  const r = db.prepare('INSERT INTO log_entries (campaign_id, session_id, kind, text, data) VALUES (?,?,?,?,?)')
    .run(ctx.campaignId, ctx.sessionId ?? null, kind, text, JSON.stringify({ ...data, cmd: ctx.cmd }))
  return logRow(r.lastInsertRowid)
}

/** Integer from the GM or the narrator; accepts "5". */
export function int(v: unknown): number {
  const n = typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n)) fail('Falta o número.')
  return n
}

export function pick<T>(q: string, list: T[], name: (x: T) => string, what: string): T {
  try { return pickOne(q, list, name, what) } catch (e) { fail((e as Error).message) }
}

export const sgn = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n)

export function systemOf(campaignId: number): SystemConfig {
  const r = one('SELECT s.config FROM campaigns c JOIN systems s ON s.id = c.system_id WHERE c.id = ?', campaignId)
  if (!r) fail('Campanha não encontrada.')
  return parse(r.config, {})
}

export interface Comb { id: number; name: string; hp_cur: number; hp_max: number; armor: number; conditions: string[]; acted: number; hidden: number }
export const combatants = (encId: number): Comb[] =>
  all('SELECT * FROM combatants WHERE encounter_id = ? ORDER BY ord, id', encId).map((c) => ({ ...c, conditions: parse(c.conditions, []) }))

/** Active encounter: the one the screen sent, if it belongs to this campaign; otherwise the last one created (same fallback as the browser). */
export function combat(ctx: Ctx) {
  const enc = (ctx.encounterId ? one('SELECT * FROM encounters WHERE id = ? AND campaign_id = ?', ctx.encounterId, ctx.campaignId) : undefined)
    ?? one('SELECT * FROM encounters WHERE campaign_id = ? ORDER BY id DESC LIMIT 1', ctx.campaignId)
  if (!enc) fail('Nenhum encontro ativo. Crie um no explorador.')
  const rows = combatants(enc.id)
  if (!rows.length) fail('O encontro ativo não tem combatentes.')
  return { enc, rows }
}

export interface Char { id: number; name: string; kind: 'pc' | 'npc'; data: CharacterData }
export const characters = (campaignId: number): Char[] =>
  all('SELECT id, name, kind, data FROM characters WHERE campaign_id = ? ORDER BY id', campaignId).map((c) => ({ ...c, data: parse(c.data, {}) }))
export const character = (ctx: Ctx, q: unknown) => pick(String(q ?? ''), characters(ctx.campaignId), (x) => x.name, 'o personagem')
export const saveData = (id: number, data: CharacterData) => { db.prepare('UPDATE characters SET data = ? WHERE id = ?').run(JSON.stringify(data), id) }
```

`src/server/engine/combat.ts`:

```ts
import { db } from '../db'
import { combat, fail, int, log, pick, type Comb, type Ctx, type OpResult } from './core'

type Amount = { target?: string; amount?: unknown }

function hp(ctx: Ctx, c: Comb, after: number, extra: Record<string, any> = {}): OpResult {
  const before = c.hp_cur
  db.prepare('UPDATE combatants SET hp_cur = ? WHERE id = ?').run(after, c.id)
  return { entry: log(ctx, 'combat', `${c.name} ${after >= before ? '+' : '−'}${Math.abs(after - before)} PV`, {
    type: 'hp', name: c.name, combatant_id: c.id, before, after, max: c.hp_max, undo: { combatant_id: c.id, hp_cur: before }, ...extra,
  }) }
}

export function dano(ctx: Ctx, a: Amount): OpResult {
  const v = int(a.amount)
  if (v <= 0) fail('O dano precisa ser maior que zero.')
  const { rows } = combat(ctx)
  const c = pick(a.target ?? '', rows, (x) => x.name, 'o alvo')
  const eff = Math.max(1, v - c.armor)
  return hp(ctx, c, Math.max(0, c.hp_cur - eff), { amount: v, armor: c.armor, sub: `${v} de dano${c.armor ? ` − ${c.armor} de armadura = ${eff}` : ''}` })
}

export function cura(ctx: Ctx, a: Amount): OpResult {
  const v = int(a.amount)
  if (v <= 0) fail('A cura precisa ser maior que zero.')
  const { rows } = combat(ctx)
  const c = pick(a.target ?? '', rows, (x) => x.name, 'o alvo')
  return hp(ctx, c, c.hp_max ? Math.min(c.hp_max, c.hp_cur + v) : c.hp_cur + v, { amount: v })
}
```

`src/server/engine/index.ts`:

```ts
import { cura, dano } from './combat'
import type { Ctx, OpResult } from './core'

/** Every rule the GM screen and (from phase 2) the narrator can call. Keys are the tool names. */
export const OPS: Record<string, (ctx: Ctx, args: any) => OpResult> = { dano, cura }
```

`src/server/routes/engine.ts`:

```ts
import type { Hono } from 'hono'
import { OPS } from '../engine'
import { EngineError, one, tx, type Ctx } from '../engine/core'

export default function (api: Hono) {
  api.post('/campaigns/:id/acao', async (c) => {
    const campaignId = Number(c.req.param('id'))
    if (!one('SELECT id FROM campaigns WHERE id = ?', campaignId)) return c.json({ error: 'Campanha não encontrada' }, 404)
    const b = await c.req.json().catch(() => ({}))
    const op = typeof b.op === 'string' && Object.hasOwn(OPS, b.op) ? OPS[b.op] : undefined
    if (!op) return c.json({ error: `Ação desconhecida: ${b.op}` }, 400)
    const ctx: Ctx = { campaignId, sessionId: b.session_id ?? null, encounterId: Number(b.encounter_id) || null, cmd: b.cmd }
    try { return c.json(tx(() => op(ctx, b.args ?? {}))) }
    catch (e) { if (e instanceof EngineError) return c.json({ error: e.message }, 400); throw e }
  })
}
```

`src/server/app.ts`: no bloco de imports de rotas, `import engineRoutes from './routes/engine'`; no bloco de registro, `engineRoutes(api)` (antes de `api.route('/', crud)`, como as outras).

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

- [ ] **Passo 5: commit**

```bash
git add src/server/engine src/server/routes/engine.ts src/server/app.ts tests/engine.test.ts
git commit -m "Motor: dano e cura no servidor, rota /acao"
```

---

### Tarefa 3: `pv`

**Arquivos:**
- Modificar: `src/server/engine/combat.ts`, `src/server/engine/index.ts`
- Teste: `tests/engine.test.ts`

**Interfaces:**
- Consome: `combat`, `characters`, `pick`, `saveData`, `systemOf`, `sgn`, `int`, `log` (Tarefa 2), `norm` (Tarefa 1).
- Produz: `pv(ctx, { target?: string; amount?: unknown; set?: boolean }): OpResult`. Regra de hoje: se algum combatente do encontro contém o nome, mexe no combatente (sem armadura, limitado a `[0, hp_max]`); senão mexe no recurso `pv` de um PJ da campanha (limitado a `[0, max]`), com `undo: { character_id, key: 'pv', cur }`. Funciona sem encontro.

- [ ] **Passo 1: escrever os testes que falham**

```ts
test('pv em combatente: soma ou define, sem armadura, entre 0 e o máximo', async () => {
  const m = await mesa()
  const { entry } = await json(await m.acao('pv', { target: 'carn', amount: 3, set: true }))
  assert.equal(entry.text, 'Carniçal −4 PV')
  assert.equal((await m.combs())[0].hp_cur, 3)
  await m.acao('pv', { target: 'carn', amount: 10 })
  assert.equal((await m.combs())[0].hp_cur, 7)
  await m.acao('pv', { target: 'carn', amount: -10 })
  assert.equal((await m.combs())[0].hp_cur, 0)
})

test('pv: combatente tem prioridade sobre o PJ de mesmo nome', async () => {
  const m = await mesa()
  await m.acao('pv', { target: 'ana', amount: 2 })
  assert.equal((await m.combs())[1].hp_cur, 6)
  assert.equal((await m.char()).data.resources.pv.cur, 4)
})

test('pv em PJ fora do combate mexe na ficha e guarda undo', async () => {
  const m = await mesa()
  const b = await json(await req('POST', '/api/characters', { campaign_id: m.camp.id, name: 'Bruno', data: { resources: { pv: { cur: 5, max: 10 } }, xp: 3 } }))
  const { entry } = await json(await m.acao('pv', { target: 'bruno', amount: 3 }))
  assert.equal(entry.text, 'Bruno +3 PV')
  assert.deepEqual(entry.data.undo, { character_id: b.id, key: 'pv', cur: 5 })
  let d = (await m.char(b.id)).data
  assert.deepEqual(d.resources.pv, { cur: 8, max: 10 })
  assert.equal(d.xp, 3)
  await m.acao('pv', { target: 'bruno', amount: 20, set: true })
  assert.equal((await m.char(b.id)).data.resources.pv.cur, 10)
  const z = await json(await m.acao('pv', { target: 'bruno', amount: 0, set: true }))
  assert.equal(z.entry.text, 'Bruno −10 PV')
})

test('pv funciona sem encontro e exige o recurso PV no sistema', async () => {
  const sys = await json(await req('POST', '/api/systems', { name: 'Sem PV', config: { resources: [], conditions: [], roll: { mode: 'sum' } } }))
  const camp = await json(await req('POST', '/api/campaigns', { system_id: sys.id, name: 'S' }))
  await req('POST', '/api/characters', { campaign_id: camp.id, name: 'Cid' })
  const r = await json(await req('POST', `/api/campaigns/${camp.id}/acao`, { op: 'pv', args: { target: 'cid', amount: 1 } }))
  assert.equal(r.error, 'O sistema não tem o recurso PV.')
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL com `Ação desconhecida: pv`.

- [ ] **Passo 3: implementar**

Em `src/server/engine/combat.ts`, amplie o import de `./core` para `characters, combat, fail, int, log, pick, saveData, sgn, systemOf, EngineError, type Comb, type Ctx, type OpResult` e acrescente `import { norm } from '../../shared/text'`. Depois:

```ts
export function pv(ctx: Ctx, a: Amount & { set?: boolean }): OpResult {
  const v = int(a.amount)
  const target = a.target ?? ''
  let comb: ReturnType<typeof combat> | null = null
  try { comb = combat(ctx) } catch (e) { if (!(e instanceof EngineError)) throw e }
  const k = norm(target)
  if (k && comb && comb.rows.some((x) => norm(x.name).includes(k))) {
    const c = pick(target, comb.rows, (x) => x.name, 'o alvo')
    const raw = a.set ? v : c.hp_cur + v
    return hp(ctx, c, Math.max(0, c.hp_max ? Math.min(c.hp_max, raw) : raw))
  }
  const p = pick(target, characters(ctx.campaignId).filter((x) => x.kind === 'pc'), (x) => x.name, 'o alvo')
  if (!systemOf(ctx.campaignId).resources?.some((x) => x.key === 'pv')) fail('O sistema não tem o recurso PV.')
  const r = p.data.resources?.pv ?? { cur: 0, max: 0 }
  const after = Math.max(0, Math.min(r.max || Infinity, a.set ? v : r.cur + v))
  saveData(p.id, { ...p.data, resources: { ...p.data.resources, pv: { ...r, cur: after } } })
  return { entry: log(ctx, 'combat', `${p.name} ${sgn(after - r.cur)} PV`, {
    type: 'hp', name: p.name, before: r.cur, after, max: r.max, undo: { character_id: p.id, key: 'pv', cur: r.cur },
  }) }
}
```

Em `index.ts`: `import { cura, dano, pv } from './combat'` e `OPS = { dano, cura, pv }`.

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

- [ ] **Passo 5: commit**

```bash
git add src/server/engine tests/engine.test.ts
git commit -m "Motor: /pv no servidor"
```

---

### Tarefa 4: `cond` e `turno`

**Arquivos:**
- Modificar: `src/server/engine/combat.ts`, `src/server/engine/index.ts`, `src/server/routes/combat.ts:43-56`
- Teste: `tests/engine.test.ts` (o `tests/combat.test.ts` existente prova que `/encounters/:id/next` não mudou)

**Interfaces:**
- Produz:
  - `cond(ctx, { target?: string; cond?: string }): OpResult`. Com `cond` ausente, `target` é o texto cru do comando (`"Carniçal caído"`) e o alvo é o nome de combatente mais longo que é prefixo dele, como hoje. Com `cond` presente (uso do narrador), `target` é só o nome. Liga ou desliga; sem `undo`, como hoje.
  - `advance(encId: number): void` (lógica de `/encounters/:id/next`, sem a checagem 404).
  - `turno(ctx, {}): OpResult`, entrada `{ type: 'turn', round, name, newRound, order: { name, state: 'a' | 'd' | '' }[] }`.

- [ ] **Passo 1: escrever os testes que falham**

```ts
test('cond liga e desliga, aceita texto cru do comando ou alvo + condição', async () => {
  const m = await mesa()
  let { entry } = await json(await m.acao('cond', { target: 'Carniçal caido' }))
  assert.equal(entry.text, 'Carniçal com Caído')
  assert.deepEqual(entry.data, { type: 'cond', name: 'Carniçal', cond: 'Caído', on: true })
  assert.deepEqual((await m.combs())[0].conditions, ['Caído'])
  ;({ entry } = await json(await m.acao('cond', { target: 'carn', cond: 'CAÍDO' })))
  assert.equal(entry.text, 'Carniçal sem Caído')
  assert.deepEqual((await m.combs())[0].conditions, [])
  await m.acao('cond', { target: 'ana', cond: 'Sangrando' })
  assert.deepEqual((await m.combs())[1].conditions, ['Sangrando'])
})

test('cond: erros de hoje', async () => {
  const m = await mesa()
  assert.equal(await m.erro('cond', { target: 'zzz caído' }), 'Informe o alvo e a condição. Alvos: Carniçal, Ana.')
  assert.equal(await m.erro('cond', { target: 'Carniçal' }), 'Qual condição? −1 passo Físico, −1 passo Mente, −1 passo Espírito, Sem ação, Caído, Preso.')
  assert.equal(await m.erro('cond', { target: 'Carniçal passo' }), 'Qual delas? −1 passo Físico, −1 passo Mente, −1 passo Espírito.')
})

test('turno avança, pula escondidos, vira a rodada e registra a ordem', async () => {
  const m = await mesa()
  let { entry } = await json(await m.acao('turno'))
  assert.equal(entry.text, 'Turno de Carniçal')
  assert.deepEqual(entry.data, { type: 'turn', round: 1, name: 'Carniçal', newRound: false, order: [{ name: 'Carniçal', state: 'a' }, { name: 'Ana', state: '' }] })
  ;({ entry } = await json(await m.acao('turno')))
  assert.equal(entry.text, 'Turno de Ana')
  assert.deepEqual(entry.data.order, [{ name: 'Carniçal', state: 'd' }, { name: 'Ana', state: 'a' }])
  ;({ entry } = await json(await m.acao('turno')))
  assert.equal(entry.data.round, 2)
  assert.equal(entry.data.newRound, true)
  assert.equal(entry.data.name, 'Carniçal')
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL com `Ação desconhecida: cond` / `turno`.

- [ ] **Passo 3: implementar**

Em `src/server/engine/combat.ts` (amplie o import de `./core` com `combatants`, `one` e `systemOf` se faltar):

```ts
export function cond(ctx: Ctx, a: { target?: string; cond?: string }): OpResult {
  const { rows } = combat(ctx)
  const known = systemOf(ctx.campaignId).conditions ?? []
  const text = String(a.target ?? '').trim()
  let c: Comb, raw: string
  if (a.cond == null) {
    const q = norm(text)
    const hit = rows.filter((x) => q.startsWith(norm(x.name))).sort((x, y) => y.name.length - x.name.length)[0]
    if (!hit) fail('Informe o alvo e a condição. Alvos: ' + rows.map((x) => x.name).join(', ') + '.')
    c = hit
    raw = text.slice(c.name.length).trim()
  } else {
    c = pick(text, rows, (x) => x.name, 'o alvo')
    raw = String(a.cond).trim()
  }
  if (!raw) fail('Qual condição? ' + known.join(', ') + '.')
  const exact = known.find((x) => norm(x) === norm(raw))
  const m = known.filter((x) => norm(x).includes(norm(raw)))
  if (!exact && m.length > 1) fail('Qual delas? ' + m.join(', ') + '.')
  const name = exact ?? (m.length === 1 ? m[0] : raw)
  const had = c.conditions.includes(name)
  db.prepare('UPDATE combatants SET conditions = ? WHERE id = ?').run(JSON.stringify(had ? c.conditions.filter((x) => x !== name) : [...c.conditions, name]), c.id)
  return { entry: log(ctx, 'combat', `${c.name} ${had ? 'sem' : 'com'} ${name}`, { type: 'cond', name: c.name, cond: name, on: !had }) }
}

/** Marks the active combatant as acted and picks the next one; a new round starts when everyone acted. */
export function advance(encId: number) {
  const enc = one('SELECT * FROM encounters WHERE id = ?', encId)
  if (enc.active_id) db.prepare('UPDATE combatants SET acted = 1 WHERE id = ?').run(enc.active_id)
  const next = () => one('SELECT id FROM combatants WHERE encounter_id = ? AND acted = 0 AND hidden = 0 ORDER BY ord, id LIMIT 1', encId)
  let n = next()
  if (!n) {
    db.prepare('UPDATE combatants SET acted = 0 WHERE encounter_id = ?').run(encId)
    db.prepare('UPDATE encounters SET round = round + 1 WHERE id = ?').run(encId)
    n = next()
  }
  db.prepare('UPDATE encounters SET active_id = ? WHERE id = ?').run(n?.id ?? null, encId)
}

export function turno(ctx: Ctx): OpResult {
  const { enc: before } = combat(ctx)
  advance(before.id)
  const enc = one('SELECT * FROM encounters WHERE id = ?', before.id)
  const rows = combatants(before.id)
  const cur = rows.find((x) => x.id === enc.active_id)
  const order = rows.map((x) => ({ name: x.name, state: x.id === enc.active_id ? 'a' : x.hidden || x.acted ? 'd' : '' }))
  return { entry: log(ctx, 'combat', cur ? `Turno de ${cur.name}` : 'Turno', { type: 'turn', round: enc.round, name: cur?.name, newRound: enc.round > before.round, order }) }
}
```

`src/server/routes/combat.ts`: troque o corpo de `/encounters/:id/next` por:

```ts
  api.post('/encounters/:id/next', (c) => {
    const id = Number(c.req.param('id'))
    if (!one('SELECT id FROM encounters WHERE id = ?', id)) return c.json({ error: 'Encontro não encontrado' }, 404)
    tx(() => advance(id))
    return c.json(encounterOut(id))
  })
```

com `import { advance } from '../engine/combat'` e `import { tx } from '../engine/core'`.

Em `index.ts`: `import { cond, cura, dano, pv, turno } from './combat'` e `OPS = { dano, cura, pv, cond, turno }`.

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS, inclusive `tests/combat.test.ts`.

- [ ] **Passo 5: commit**

```bash
git add src/server tests/engine.test.ts
git commit -m "Motor: /cond e /turno no servidor"
```

---

### Tarefa 5: desfazer no servidor

**Arquivos:**
- Modificar: `src/server/engine/index.ts`, `src/server/routes/engine.ts`
- Teste: `tests/engine.test.ts`

**Interfaces:**
- Produz: `undoLast(campaignId: number): LogEntry | null` (desfaz a entrada mais recente com `data.undo` e sem `data.undone`, marca `undone: true`, devolve a entrada atualizada); `POST /api/campaigns/:id/desfazer` → `{ entry: LogEntry | null }`. Formatos de `undo` aceitos: `{ combatant_id, hp_cur }` e `{ character_id, key, cur }` (os de hoje). A Tarefa 7 soma `{ character_id, field, value }`.

- [ ] **Passo 1: escrever o teste que falha**

```ts
test('desfazer volta o último efeito com undo, pulando os que não têm', async () => {
  const m = await mesa()
  const b = await json(await req('POST', '/api/characters', { campaign_id: m.camp.id, name: 'Bruno', data: { resources: { pv: { cur: 5, max: 10 } } } }))
  const desfazer = async () => (await json(await req('POST', `/api/campaigns/${m.camp.id}/desfazer`))).entry
  await m.acao('dano', { target: 'carn', amount: 5 })
  await m.acao('pv', { target: 'bruno', amount: 3 })
  await m.acao('cond', { target: 'Carniçal caído' })
  let e = await desfazer()
  assert.equal(e.text, 'Bruno +3 PV')
  assert.equal(e.data.undone, true)
  assert.deepEqual((await m.char(b.id)).data.resources.pv, { cur: 5, max: 10 })
  e = await desfazer()
  assert.equal(e.text, 'Carniçal −3 PV')
  assert.equal((await m.combs())[0].hp_cur, 7)
  assert.equal(await desfazer(), null)
  assert.deepEqual((await m.combs())[0].conditions, ['Caído'])
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL (rota `/desfazer` não existe).

- [ ] **Passo 3: implementar**

Em `src/server/engine/index.ts`:

```ts
import { db } from '../db'
import type { LogEntry } from '../../shared/types'
import { characters, logRow, one, parse, saveData } from './core'

/** Reverts the most recent log entry that carries data.undo. Same rules the browser used. */
export function undoLast(campaignId: number): LogEntry | null {
  const row = one(`SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.undo') IS NOT NULL
    AND COALESCE(json_extract(data, '$.undone'), 0) = 0 ORDER BY id DESC LIMIT 1`, campaignId)
  if (!row) return null
  const data = parse(row.data, {})
  const u = data.undo
  if (u.combatant_id) db.prepare('UPDATE combatants SET hp_cur = ? WHERE id = ?').run(u.hp_cur, u.combatant_id)
  else if (u.character_id) {
    const ch = characters(campaignId).find((c) => c.id === u.character_id)
    if (ch && u.key) saveData(ch.id, { ...ch.data, resources: { ...ch.data.resources, [u.key]: { ...ch.data.resources?.[u.key], cur: u.cur } } })
  }
  db.prepare('UPDATE log_entries SET data = ? WHERE id = ?').run(JSON.stringify({ ...data, undone: true }), row.id)
  return logRow(row.id)
}
```

Em `src/server/routes/engine.ts`, importe `undoLast` junto com `OPS` e acrescente:

```ts
  api.post('/campaigns/:id/desfazer', (c) => c.json({ entry: tx(() => undoLast(Number(c.req.param('id')))) }))
```

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

- [ ] **Passo 5: commit**

```bash
git add src/server tests/engine.test.ts
git commit -m "Motor: desfazer no servidor"
```

---

### Tarefa 6: a tela do mestre passa a chamar o motor

**Arquivos:**
- Modificar: `src/web/workspace/log.ts` (ganha `act`; `undoLast` chama a API), `src/web/workspace/commands.ts` (`dano`, `cura`, `pv`, `cond`, `turno`, `nextTurn`), `docs/design.md:146-152` (lista de rotas)
- Teste: sem teste automático de UI no projeto. A prova é `npm test`, `npm run typecheck` e o roteiro manual do Passo 4.

**Interfaces:**
- Consome: `POST /api/campaigns/:id/acao`, `POST /api/campaigns/:id/desfazer` (Tarefas 2 a 5).
- Produz: `act<T = unknown>(op: string, args: Record<string, unknown>, cmd?: string): Promise<{ entry: LogEntry; result?: T }>` em `log.ts`. `undoLast()` mantém a assinatura `Promise<string | null>`; `nextTurn(ctx: CmdCtx)` mantém a assinatura (Workspace não muda).

- [ ] **Passo 1: `act` e `undoLast` em `log.ts`**

Acrescente `postJson` ao import de `../api` e troque `undoLast` inteiro por:

```ts
/** Runs an engine op on the server (src/server/engine) and shows its log entry. */
export async function act<T = unknown>(op: string, args: Record<string, unknown>, cmd?: string): Promise<{ entry: LogEntry; result?: T }> {
  if (!ctx) throw new Error('Nenhuma campanha aberta.')
  const r = await postJson<{ entry: LogEntry; result?: T }>(`/api/campaigns/${ctx.campaignId}/acao`, {
    op, args, cmd, session_id: ctx.sessionId, encounter_id: Number(lsGet(encKey(ctx.campaignId))) || null,
  })
  emit(EV, { type: 'add', entry: r.entry })
  combatChanged()
  return r
}

/** Reverts the most recent log entry that carries data.undo. Returns a short description, or null if nothing to undo. */
export async function undoLast(): Promise<string | null> {
  if (!ctx) return null
  const { entry } = await postJson<{ entry: LogEntry | null }>(`/api/campaigns/${ctx.campaignId}/desfazer`)
  if (!entry) return null
  emit(EV, { type: 'update', entry })
  combatChanged()
  return entry.text
}
```

(O servidor cai no último encontro quando o id salvo não existe, igual a `activeEncounterId`, por isso basta mandar o valor do `localStorage`.)

- [ ] **Passo 2: comandos em `commands.ts`**

Troque `nextTurn` e as entradas `dano`, `cura`, `pv`, `cond`, `turno` de `COMMANDS` (mantendo `u`, `d` e `arg` de cada uma) por:

```ts
export async function nextTurn(ctx: CmdCtx) { await act('turno', {}, ctx.cmd) }
```

```ts
  dano: { u: '/dano <alvo> <n>', d: 'Aplica dano descontando a armadura (mínimo 1)', arg: 'alvo', async run(a, ctx) {
    const { rest, n } = tail(a)
    await act('dano', { target: rest, amount: need(n) }, ctx.cmd)
  } },
  cura: { u: '/cura <alvo> <n>', d: 'Recupera PV até o máximo', arg: 'alvo', async run(a, ctx) {
    const { rest, n } = tail(a)
    await act('cura', { target: rest, amount: need(n) }, ctx.cmd)
  } },
  pv: { u: '/pv <alvo> <n|=n>', d: 'Soma ou define PV direto, sem armadura', arg: 'alvo', async run(a, ctx) {
    const { rest, n, abs } = tail(a)
    await act('pv', { target: rest, amount: need(n), set: abs }, ctx.cmd)
  } },
  cond: { u: '/cond <alvo> <condição>', d: 'Liga ou desliga uma condição', arg: 'cond', async run(a, ctx) {
    await act('cond', { target: a }, ctx.cmd)
  } },
  turno: { u: '/turno', d: 'Passa para o próximo turno', run: (_a, ctx) => nextTurn(ctx) },
```

Apague de `commands.ts` o que ficou sem uso: `hp`, `order`, `interface Pc`, `sgn`, e `postJson` do import de `../api`. Fica `combat()` (e `Comb`, `Enc`), porque `/rodada` ainda usa. Acrescente `act` ao import de `./log`.

- [ ] **Passo 3: rotas em `docs/design.md`**

Depois da linha de `POST /api/encounters/:id/next`, acrescente:

```
POST /api/campaigns/:id/acao       { op, args, cmd?, session_id?, encounter_id? } → { entry, result? }; ops: dano, cura, pv, cond, turno, teste, dar_item, tirar_item, dar_xp
POST /api/campaigns/:id/desfazer   desfaz o último efeito com undo → { entry | null }
```

- [ ] **Passo 4: verificar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

Roteiro manual com `npm run dev` (abrir uma campanha com um encontro que tenha uma criatura com armadura e um PJ):
1. `/dano <criatura> 5`: PV cai 5 menos a armadura; o cartão de PV aparece no Registro com a linha "5 de dano − N de armadura = M".
2. `/cura <pj> 3`, `/pv <pj> =1`, `/pv <pj fora do encontro> +2`: valores e cartões iguais aos de antes.
3. `/cond <criatura> caído` duas vezes: liga e desliga, a pílula aparece no Registro.
4. Botão de próximo turno e `/turno`: cartão de turno com a ordem.
5. Botão desfazer: o toast "Desfeito: …" aparece, o PV volta, o cartão fica marcado como desfeito.
6. `/dano zumbi 3`: erro em vermelho com a linha de uso, como antes.
7. Recarregar a página: o Registro mostra as mesmas entradas.

- [ ] **Passo 5: commit**

```bash
git add src/web/workspace/log.ts src/web/workspace/commands.ts docs/design.md
git commit -m "Mesa: comandos de combate e desfazer chamam o motor"
```

---

### Tarefa 7: inventário e XP (`dar_item`, `tirar_item`, `dar_xp`)

**Arquivos:**
- Criar: `src/server/engine/character.ts`
- Modificar: `src/server/engine/index.ts` (OPS e o formato novo de undo)
- Teste: `tests/engine.test.ts`

**Interfaces:**
- Consome: `character`, `saveData`, `int`, `pick`, `fail`, `log`, `sgn` (Tarefa 2), `norm`, `InventoryItem` (Tarefa 1).
- Produz:
  - `dar_item(ctx, { character, name, qty?: 1, notes? })`: soma no item de mesmo nome (sem acento/caixa) ou cria um novo; `notes` novo substitui o antigo.
  - `tirar_item(ctx, { character, name, qty?: 1 })`: acha o item com `pick`; erro se a quantidade passa do que tem; item some ao chegar em 0.
  - `dar_xp(ctx, { character, amount })`: inteiro diferente de zero; XP nunca fica negativo.
  - Os três gravam `kind: 'system'` com `data.type` `'item'` ou `'xp'` e `undo: { character_id, field: 'inventory' | 'xp', value }`. O desfazer troca só aquele campo da ficha.

- [ ] **Passo 1: escrever os testes que falham**

```ts
test('dar_item soma no mesmo item e tirar_item tira até sumir', async () => {
  const m = await mesa()
  let { entry } = await json(await m.acao('dar_item', { character: 'ana', name: 'Corda' }))
  assert.equal(entry.text, 'Ana recebe 1× Corda')
  assert.equal(entry.kind, 'system')
  await m.acao('dar_item', { character: 'ana', name: 'corda', qty: 2, notes: '10 m' })
  assert.deepEqual((await m.char()).data.inventory, [{ name: 'Corda', qty: 3, notes: '10 m' }])
  ;({ entry } = await json(await m.acao('tirar_item', { character: 'ana', name: 'cord', qty: 2 })))
  assert.equal(entry.text, 'Ana perde 2× Corda')
  assert.deepEqual((await m.char()).data.inventory, [{ name: 'Corda', qty: 1, notes: '10 m' }])
  await m.acao('tirar_item', { character: 'ana', name: 'corda' })
  assert.deepEqual((await m.char()).data.inventory, [])
})

test('itens: erros', async () => {
  const m = await mesa()
  assert.equal(await m.erro('tirar_item', { character: 'ana', name: 'Espada' }), 'Nada encontrado para “Espada”. Opções: (nenhuma).')
  await m.acao('dar_item', { character: 'ana', name: 'Tocha', qty: 2 })
  assert.equal(await m.erro('tirar_item', { character: 'ana', name: 'tocha', qty: 5 }), 'Ana só tem 2× Tocha.')
  assert.equal(await m.erro('dar_item', { character: 'ana', name: 'Tocha', qty: 0 }), 'A quantidade precisa ser um inteiro maior que zero.')
  assert.equal(await m.erro('dar_item', { character: 'ana', name: '  ' }), 'Informe o item.')
  assert.equal(await m.erro('dar_item', { character: 'zé', name: 'Tocha' }), 'Nada encontrado para “zé”. Opções: Ana.')
})

test('dar_xp soma, não fica negativo, e zero é erro', async () => {
  const m = await mesa()
  let { entry } = await json(await m.acao('dar_xp', { character: 'ana', amount: 10 }))
  assert.equal(entry.text, 'Ana +10 XP')
  ;({ entry } = await json(await m.acao('dar_xp', { character: 'ana', amount: -15 })))
  assert.equal(entry.text, 'Ana −10 XP')
  assert.equal((await m.char()).data.xp, 0)
  assert.equal(await m.erro('dar_xp', { character: 'ana', amount: 0 }), 'O XP precisa ser diferente de zero.')
})

test('desfazer item ou XP troca só aquele campo da ficha', async () => {
  const m = await mesa()
  const desfazer = () => req('POST', `/api/campaigns/${m.camp.id}/desfazer`)
  await m.acao('dar_item', { character: 'ana', name: 'Corda' })
  await m.acao('dar_xp', { character: 'ana', amount: 5 })
  const d = (await m.char()).data
  await req('PATCH', `/api/characters/${m.pc.id}`, { data: { ...d, resources: { pv: { cur: 1, max: 9 } } } }) // mestre edita a ficha
  await desfazer()
  let now = (await m.char()).data
  assert.equal(now.xp, 0)
  assert.deepEqual(now.inventory, [{ name: 'Corda', qty: 1 }])
  assert.equal(now.resources.pv.cur, 1)
  await desfazer()
  now = (await m.char()).data
  assert.deepEqual(now.inventory, [])
  assert.equal(now.resources.pv.cur, 1)
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL com `Ação desconhecida: dar_item`.

- [ ] **Passo 3: implementar**

`src/server/engine/character.ts`:

```ts
import { norm } from '../../shared/text'
import type { InventoryItem } from '../../shared/types'
import { character, fail, int, log, pick, saveData, sgn, type Ctx, type OpResult } from './core'

const qtyOf = (v: unknown) => {
  const q = v == null ? 1 : int(v)
  if (q <= 0) fail('A quantidade precisa ser um inteiro maior que zero.')
  return q
}

export function dar_item(ctx: Ctx, a: { character?: string; name?: string; qty?: unknown; notes?: string }): OpResult {
  const p = character(ctx, a.character)
  const name = String(a.name ?? '').trim()
  if (!name) fail('Informe o item.')
  const qty = qtyOf(a.qty)
  const notes = a.notes?.trim() || undefined
  const before = p.data.inventory ?? []
  const inv = [...before]
  const i = inv.findIndex((x) => norm(x.name) === norm(name))
  const item: InventoryItem = i >= 0 ? { ...inv[i], qty: inv[i].qty + qty, ...(notes ? { notes } : {}) } : { name, qty, ...(notes ? { notes } : {}) }
  if (i >= 0) inv[i] = item
  else inv.push(item)
  saveData(p.id, { ...p.data, inventory: inv })
  return { entry: log(ctx, 'system', `${p.name} recebe ${qty}× ${item.name}`, {
    type: 'item', name: p.name, item: item.name, qty, undo: { character_id: p.id, field: 'inventory', value: before },
  }) }
}

export function tirar_item(ctx: Ctx, a: { character?: string; name?: string; qty?: unknown }): OpResult {
  const p = character(ctx, a.character)
  const inv = p.data.inventory ?? []
  const it = pick(String(a.name ?? ''), inv, (x) => x.name, 'o item')
  const qty = qtyOf(a.qty)
  if (qty > it.qty) fail(`${p.name} só tem ${it.qty}× ${it.name}.`)
  const next = inv.flatMap((x) => (x !== it ? [x] : x.qty > qty ? [{ ...x, qty: x.qty - qty }] : []))
  saveData(p.id, { ...p.data, inventory: next })
  return { entry: log(ctx, 'system', `${p.name} perde ${qty}× ${it.name}`, {
    type: 'item', name: p.name, item: it.name, qty: -qty, undo: { character_id: p.id, field: 'inventory', value: inv },
  }) }
}

export function dar_xp(ctx: Ctx, a: { character?: string; amount?: unknown }): OpResult {
  const p = character(ctx, a.character)
  const v = int(a.amount)
  if (!v) fail('O XP precisa ser diferente de zero.')
  const before = p.data.xp ?? 0
  const after = Math.max(0, before + v)
  saveData(p.id, { ...p.data, xp: after })
  return { entry: log(ctx, 'system', `${p.name} ${sgn(after - before)} XP`, {
    type: 'xp', name: p.name, before, after, undo: { character_id: p.id, field: 'xp', value: before },
  }) }
}
```

Em `src/server/engine/index.ts`: `import { dar_item, dar_xp, tirar_item } from './character'`, `OPS = { dano, cura, pv, cond, turno, dar_item, tirar_item, dar_xp }`, e no `undoLast` troque o ramo de personagem por:

```ts
    if (ch && u.field) saveData(ch.id, { ...ch.data, [u.field]: u.value })
    else if (ch && u.key) saveData(ch.id, { ...ch.data, resources: { ...ch.data.resources, [u.key]: { ...ch.data.resources?.[u.key], cur: u.cur } } })
```

(O registro mostra `kind: 'system'` como linha de texto simples, que já existe em `LogPanel.tsx:78`; não precisa mexer na tela.)

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

- [ ] **Passo 5: commit**

```bash
git add src/server/engine tests/engine.test.ts
git commit -m "Motor: inventário e XP"
```

---

### Tarefa 8: teste de perícia com dados digitais

**Arquivos:**
- Modificar: `src/server/engine/character.ts`, `src/server/engine/index.ts`
- Teste: `tests/engine.test.ts`

**Interfaces:**
- Consome: `evaluate`, `rollData` (`src/shared/dice.ts`), `systemOf`, `character`, `pick`, `int`, `log` (Tarefa 2).
- Produz: `teste(ctx, a: { character?: string; skill?: string; attribute?: string; dt?: number | string; modifier?: unknown; advantage?: 'adv' | 'dis' }, rng?: () => number): OpResult` com `result: RollResult`. Monta os dados assim:
  - `pool` e `sum`: um dado do tamanho do atributo e um do tamanho da perícia, lidos da ficha (`data.attributes[attr]`, `data.skills[skill]`); valor 0 ou ausente fica de fora. O atributo é o informado ou o da perícia.
  - `d20`: um d20, ou dois com `advantage`. `d100`: um d100. A ficha não entra; o bônus vem em `modifier`.
  - `dt` aceita número ou o começo do nome de uma dificuldade do sistema (`"difícil"`). Sem `dt`, não há sucesso/falha.
  - O servidor sorteia com `rng` (padrão `Math.random`), grava em `rolls` (com `who` e `label`) e no registro como `kind: 'roll'`, com o cartão de `rollData` mais `digital: true`.

- [ ] **Passo 1: escrever os testes que falham**

No topo de `tests/engine.test.ts`, depois do import de `app`:

```ts
const { teste } = await import('../src/server/engine/character')
const seq = (...v: number[]) => () => v.shift() ?? 0
```

Testes:

```ts
test('teste no pool: dado do atributo + dado da perícia, contra DT', async () => {
  const m = await mesa()
  await req('PATCH', `/api/characters/${m.pc.id}`, { data: { attributes: { fisico: 8 }, skills: { luta: 6 } } })
  const { entry, result } = teste({ campaignId: m.camp.id }, { character: 'ana', skill: 'luta', dt: 7 }, seq(0.99, 0)) as any
  assert.equal(result.total, 9)
  assert.equal(result.success, true)
  assert.equal(entry.kind, 'roll')
  assert.equal(entry.text, 'Teste de Luta: 9')
  assert.equal(entry.data.who, 'Ana')
  assert.equal(entry.data.digital, true)
  assert.deepEqual(entry.data.dice, [{ sides: 8, value: 8, kept: true }, { sides: 6, value: 1, kept: true }])
  const rolls = await json(await req('GET', `/api/rolls?campaign_id=${m.camp.id}`))
  assert.equal(rolls.length, 1)
  assert.equal(rolls[0].label, 'Luta')
})

test('teste: DT pelo nome, só atributo, erros', async () => {
  const m = await mesa()
  await req('PATCH', `/api/characters/${m.pc.id}`, { data: { attributes: { mente: 10 } } })
  const r = teste({ campaignId: m.camp.id }, { character: 'ana', attribute: 'mente', dt: 'dific' }, seq(0.5)) as any
  assert.equal(r.entry.data.dt, 10)
  assert.equal(r.entry.text, 'Teste de Mente: 6')
  assert.equal(await m.erro('teste', { character: 'ana', skill: 'luta' }), 'Ana não tem dado em Luta.')
  assert.equal(await m.erro('teste', { character: 'ana', attribute: 'mente', dt: 'impossível' }), 'DT inválida. Use um número ou facil, padrao, dificil, muito dificil, heroica.')
  assert.equal(await m.erro('teste', { character: 'ana' }), 'Informe a perícia ou o atributo.')
  assert.match(await m.erro('teste', { character: 'ana', skill: 'voar' }), /^Nada encontrado para “voar”/)
})

test('teste no d20: um d20 + modificador, dois com vantagem', async () => {
  const m = await mesa(2)
  let r = teste({ campaignId: m.camp.id }, { character: 'ana', attribute: 'for', dt: 15, modifier: 3 }, seq(0.5)) as any
  assert.equal(r.result.total, 14)
  assert.equal(r.result.success, false)
  r = teste({ campaignId: m.camp.id }, { character: 'ana', attribute: 'for', advantage: 'adv' }, seq(0.1, 0.9)) as any
  assert.equal(r.result.total, 19)
  assert.equal(r.entry.data.dice.length, 2)
})

test('teste pela API sorteia no servidor', async () => {
  const m = await mesa()
  await req('PATCH', `/api/characters/${m.pc.id}`, { data: { attributes: { fisico: 12 }, skills: { luta: 4 } } })
  const { entry } = await json(await m.acao('teste', { character: 'ana', skill: 'luta', dt: 7 }))
  for (const d of entry.data.dice) assert.ok(d.value >= 1 && d.value <= d.sides)
  assert.equal(typeof entry.data.success, 'boolean')
})
```

- [ ] **Passo 2: rodar e ver falhar**

Run: `npm test`
Esperado: FAIL (`teste` não exportado).

- [ ] **Passo 3: implementar**

Em `src/server/engine/character.ts`, amplie os imports:

```ts
import { db } from '../db'
import { evaluate, rollData } from '../../shared/dice'
import type { InventoryItem, SystemConfig } from '../../shared/types'
import { character, fail, int, log, pick, saveData, sgn, systemOf, type Ctx, type OpResult } from './core'
```

e acrescente:

```ts
function dtOf(cfg: SystemConfig, v: unknown): number | undefined {
  if (v == null || v === '') return undefined
  if (typeof v === 'number' || /^\s*\d+\s*$/.test(String(v))) return int(v)
  const d = cfg.difficulties?.find((x) => norm(x.label).startsWith(norm(String(v).trim())))
  if (!d) fail('DT inválida. Use um número' + (cfg.difficulties?.length ? ' ou ' + cfg.difficulties.map((x) => norm(x.label)).join(', ') : '') + '.')
  return d.dt
}

/** Skill or attribute check. The server rolls the dice (digital mode) and evaluate() applies the system's rule. */
export function teste(ctx: Ctx, a: { character?: string; skill?: string; attribute?: string; dt?: unknown; modifier?: unknown; advantage?: string },
  rng: () => number = Math.random): OpResult {
  const cfg = systemOf(ctx.campaignId)
  const p = character(ctx, a.character)
  const skill = a.skill ? pick(a.skill, cfg.skills ?? [], (s) => s.label, 'a perícia') : undefined
  const attrKey = a.attribute ? pick(a.attribute, cfg.attributes ?? [], (x) => x.label, 'o atributo').key : skill?.attribute
  const attr = cfg.attributes?.find((x) => x.key === attrKey)
  if (!skill && !attr) fail('Informe a perícia ou o atributo.')
  const label = skill?.label ?? attr!.label
  const dt = dtOf(cfg, a.dt)
  const modifier = a.modifier == null ? 0 : int(a.modifier)
  const advantage = a.advantage === 'adv' || a.advantage === 'dis' ? a.advantage : undefined
  const mode = cfg.roll.mode
  const sides = mode === 'd20' ? (advantage ? [20, 20] : [20])
    : mode === 'd100' ? [100]
    : [attr && p.data.attributes?.[attr.key], skill && p.data.skills?.[skill.key]].filter((v): v is number => typeof v === 'number' && v > 0)
  if (!sides.length) fail(`${p.name} não tem dado em ${label}.`)
  const dice = sides.map((s) => ({ sides: s, value: 1 + Math.floor(rng() * s) }))
  const result = evaluate(cfg.roll, dice, { dt, modifier, advantage })
  db.prepare('INSERT INTO rolls (campaign_id, who, label, input, result) VALUES (?,?,?,?,?)')
    .run(ctx.campaignId, p.name, label, JSON.stringify({ dice, dt, modifier }), JSON.stringify(result))
  return { result, entry: log(ctx, 'roll', `Teste de ${label}: ${result.total}`, { ...rollData(result, dice, { dt, modifier, label, who: p.name, mode }), digital: true }) }
}
```

Em `index.ts`: importe `teste` e acrescente em `OPS` como `teste: (ctx, a) => teste(ctx, a)` (assim o `rng` nunca vem do corpo HTTP).

Conferência das contas dos testes: `seq(0.99, 0)` dá d8 = 1 + floor(7,92) = 8 e d6 = 1, soma 9 ≥ 7. `seq(0.5)` num d10 dá 6; num d20 dá 11, mais 3 = 14 < 15. `seq(0.1, 0.9)` com vantagem dá 3 e 19, fica o 19.

- [ ] **Passo 4: rodar e ver passar**

Run: `npm test && npm run typecheck`
Esperado: PASS.

- [ ] **Passo 5: commit**

```bash
git add src/server/engine tests/engine.test.ts
git commit -m "Motor: teste de perícia com dados digitais"
```

---

## Fora desta fase (de propósito)

- Comando `/teste`, e mostrar inventário e XP na ficha (`CharacterSheet.tsx`): o motor e a API ficam prontos; a tela vem com a do jogador, na fase 2. Se o mestre quiser antes, é uma tarefa pequena.
- Ferramenta `ataque` do narrador (citada na spec): depende de como o sistema resolve ataque (teste + dano da criatura); fica para a fase 2.
- `/rodada`, `/rolar`, `/cena`, `/nota` continuam no navegador: não estão na lista da fase 1 e não mexem em regra que a IA vá chamar além de `turno`.
- Trava da CRUD e token: fase 3. A rota `/acao` fica aberta como o resto da API.
