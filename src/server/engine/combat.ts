import { db } from '../db'
import { all, character, characters, combat, combatants, EngineError, fail, int, log, one, parse, pick, saveData, sgn, systemOf, type Comb, type Ctx, type OpResult } from './core'
import { norm } from '../../shared/text'

type Amount = { target?: string; amount?: unknown }

function hp(ctx: Ctx, c: Comb, after: number, extra: Record<string, any> = {}): OpResult {
  const before = c.hp_cur
  db.prepare('UPDATE combatants SET hp_cur = ? WHERE id = ?').run(after, c.id)
  return { entry: log(ctx, 'combat', `${c.name} ${after >= before ? '+' : '−'}${Math.abs(after - before)} PV`, {
    type: 'hp', name: c.name, combatant_id: c.id, before, after, max: c.hp_max, undo: { combatant_id: c.id, hp_cur: before }, ...extra,
  }) }
}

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

export function cura(ctx: Ctx, a: Amount): OpResult {
  const v = int(a.amount)
  if (v <= 0) fail('A cura precisa ser maior que zero.')
  const { rows } = combat(ctx)
  const c = pick(a.target ?? '', rows, (x) => x.name, 'o alvo')
  return hp(ctx, c, c.hp_max ? Math.min(c.hp_max, c.hp_cur + v) : c.hp_cur + v, { amount: v })
}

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
