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
