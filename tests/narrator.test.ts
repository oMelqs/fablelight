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

test('depois que o combate acaba, dano vai para a ficha e ataque é erro (não cai no encontro antigo)', async () => {
  const m = await mesa()
  const q = fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.text('Luta!')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), q)
  saveMesa(m.camp.id, { encounter_id: null })
  const p = fakeProvider([reply.tool('dano', { target: 'Ana', amount: 3 }), reply.tool('ataque', { attacker: 'Ana', target: 'Lobo', skill: 'Luta', dt: 4 }), reply.text('Ai.')])
  await narrate({ campaignId: m.camp.id, turnId: m.turn() }, buildContext(m.camp.id, 'Ana', 'x'), p)
  assert.equal((await m.char(m.ana.id)).data.resources.pv.cur, 6)
  assert.match(JSON.stringify(p.calls[2].messages.at(-1)), /Não há combate/)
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
