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
