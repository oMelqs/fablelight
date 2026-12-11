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
const { teste } = await import('../src/server/engine/character')
const seq = (...v: number[]) => () => v.shift() ?? 0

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

test('teste no pool: bônus é dado extra, até 4 rolados e 3 somados', async () => {
  const m = await mesa()
  await req('PATCH', `/api/characters/${m.pc.id}`, { data: { attributes: { fisico: 8 }, skills: { luta: 6 } } })
  // d8=2, d6=3, +d4=4 (Foco), +d6=1 (Esquiva): soma os 3 maiores, 4+3+2 = 9, o 1 é descartado
  const { entry, result } = teste({ campaignId: m.camp.id }, { character: 'ana', skill: 'luta', bonus: ['d4', 6] }, seq(0.2, 0.4, 0.99, 0)) as any
  assert.equal(result.total, 9)
  assert.deepEqual(entry.data.dice.map((d: any) => [d.sides, d.value, d.kept]), [[8, 2, true], [6, 3, true], [4, 4, true], [6, 1, false]])
  assert.equal(teste({ campaignId: m.camp.id }, { character: 'ana', skill: 'luta', bonus: 'd4' }, seq(0)).entry.data.dice.length, 3)
  assert.equal(await m.erro('teste', { character: 'ana', skill: 'luta', bonus: ['d4', 'd4', 'd4'] }), 'No máximo 4 dados por teste.')
  assert.equal(await m.erro('teste', { character: 'ana', skill: 'luta', bonus: 'd7' }), 'Dado de bônus inválido: d7. Use d4, d6, d8, d10, d12.')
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
