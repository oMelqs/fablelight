import { db } from '../db'
import { characters, combat, EngineError, fail, int, log, pick, saveData, sgn, systemOf, type Comb, type Ctx, type OpResult } from './core'
import { norm } from '../../shared/text'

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
