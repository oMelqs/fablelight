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
