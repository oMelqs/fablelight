import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.RPGTABLE_DB = join(mkdtempSync(join(tmpdir(), 'rpgtable-')), 'rodizio.db')
const { app } = await import('../src/server/app')
const { iniciar, agir, tick, pausar, desfazer, recoverStuckTurns, running } = await import('../src/server/mesa/rodizio')
const { fakeProvider, reply } = await import('../src/server/mesa/provider')
const { mesaOf, saveMesa } = await import('../src/server/mesa/state')
const { db } = await import('../src/server/db')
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

test('prazo estourado no combate com NPC em seguida: o NPC age e a vez vai a quem vem depois dele', async () => {
  const m = await mesa(1)
  iniciar(m.cid)
  await agir(m.cid, m.ana.id, 'luta', fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.text('.')]))
  await agir(m.cid, m.bruno.id, 'b', narra())
  assert.equal(mesaOf(m.cid).cur, m.caio.id)
  const npc = fakeProvider(() => reply.text('O lobo rosna.'))
  assert.equal(tick(m.cid, Date.now() + 2 * 3600e3, npc), true)
  while (running(m.cid)) await new Promise((r) => setTimeout(r, 5))
  assert.equal(npc.calls.length, 1)
  assert.match(JSON.stringify(npc.calls[0].messages[0]), /Vez de Lobo/)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  await agir(m.cid, m.ana.id, 'a2', narra())
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
  assert.deepEqual((await m.turns()).map((t) => [t.who, t.status]), [['Ana', 'done'], ['Bruno', 'done'], ['Caio', 'skipped'], ['Lobo', 'done'], ['Ana', 'done']])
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
  desfazer(m.cid)
  assert.deepEqual(await json(await req('GET', `/api/summaries?campaign_id=${m.cid}`)), [])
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

test('trava segue até o fim: reescrever a história ainda bloqueia ação, desfazer e prazo', async () => {
  const m = await mesa(1)
  iniciar(m.cid)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const p = fakeProvider(async (r: any, i: number) => {
    if (i === 0) return reply.tool('encerrar_cena', { summary: 'Fim.', next_title: 'Outra' })
    if (i === 1) return reply.text('Fim.')
    await gate
    return reply.text('História.')
  }) as any
  const first = agir(m.cid, m.ana.id, 'sigo', p)
  await new Promise((r) => setTimeout(r, 20))
  await assert.rejects(agir(m.cid, m.ana.id, 'outra', narra()), /ainda está narrando/)
  await assert.rejects(agir(m.cid, m.bruno.id, 'outra', narra()), /ainda está narrando/)
  assert.throws(() => desfazer(m.cid), /ainda está narrando/)
  assert.equal(tick(m.cid, Date.now() + 5 * 3600e3), false)
  release()
  await first
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
})

test('turno preso em running depois de queda é liberado na recuperação', async () => {
  const m = await mesa()
  iniciar(m.cid)
  db.prepare("INSERT INTO turns (campaign_id, character_id, who, action, status) VALUES (?,?,?,?,'running')").run(m.cid, m.ana.id, 'Ana', 'x')
  await assert.rejects(agir(m.cid, m.ana.id, 'a', narra()), /ainda está narrando/)
  recoverStuckTurns()
  await agir(m.cid, m.ana.id, 'a', narra())
  assert.deepEqual((await m.turns()).map((t) => t.status), ['error', 'done'])
})

test('erro do provedor depois de ferramentas desfaz os efeitos do turno', async () => {
  const m = await mesa()
  iniciar(m.cid)
  const p = fakeProvider((r: any, i: number) => {
    if (i === 0) return reply.tools([['dar_xp', { character: 'Ana', amount: 3 }], ['registrar_fato', { entities: ['Ana'], text: 'treinou' }]])
    throw new Error('caiu')
  }) as any
  await assert.rejects(agir(m.cid, m.ana.id, 'treino', p), /O narrador falhou: caiu/)
  assert.equal((await m.char(m.ana.id)).data.xp, 0)
  assert.deepEqual(await json(await req('GET', `/api/facts?campaign_id=${m.cid}`)), [])
  assert.deepEqual((await m.turns()).map((t) => t.status), ['error'])
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
})

test('combate iniciado por quem não é o primeiro não faz o iniciador agir duas vezes na rodada', async () => {
  const m = await mesa()
  iniciar(m.cid)
  await agir(m.cid, m.ana.id, 'a', narra())
  await agir(m.cid, m.bruno.id, 'luta', fakeProvider([reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] }), reply.text('.')]))
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  await agir(m.cid, m.ana.id, 'a2', narra())
  assert.equal(mesaOf(m.cid).cur, m.caio.id)
  await agir(m.cid, m.caio.id, 'c', narra())
  const enc = await json(await req('GET', `/api/encounters/${mesaOf(m.cid).encounter_id}`))
  assert.equal(enc.round, 2)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  assert.deepEqual((await m.turns()).map((t) => t.who), ['Ana', 'Bruno', 'Ana', 'Caio', 'Lobo'])
  await agir(m.cid, m.ana.id, 'a3', narra())
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
})

test('erro do provedor depois de iniciar_combate desfaz o combate e deixa tentar de novo', async () => {
  const m = await mesa()
  iniciar(m.cid)
  const p = fakeProvider((r: any, i: number) => {
    if (i === 0) return reply.tool('iniciar_combate', { creatures: [{ name: 'Lobo' }] })
    throw new Error('caiu')
  }) as any
  await assert.rejects(agir(m.cid, m.ana.id, 'luta', p), /O narrador falhou: caiu/)
  assert.equal(mesaOf(m.cid).encounter_id, null)
  assert.equal(mesaOf(m.cid).cur, m.ana.id)
  await agir(m.cid, m.ana.id, 'luta', narra())
  assert.equal(mesaOf(m.cid).cur, m.bruno.id)
})
