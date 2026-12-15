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
