import { db } from '../db'
import { evaluate, rollData } from '../../shared/dice'
import { norm } from '../../shared/text'
import type { InventoryItem, SystemConfig } from '../../shared/types'
import { character, fail, int, log, pick, saveData, sgn, systemOf, type Ctx, type OpResult } from './core'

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

function dtOf(cfg: SystemConfig, v: unknown): number | undefined {
  if (v == null || v === '') return undefined
  if (typeof v === 'number' || /^\s*\d+\s*$/.test(String(v))) return int(v)
  const d = cfg.difficulties?.find((x) => norm(x.label).startsWith(norm(String(v).trim())))
  if (!d) fail('DT inválida. Use um número' + (cfg.difficulties?.length ? ' ou ' + cfg.difficulties.map((x) => norm(x.label)).join(', ') : '') + '.')
  return d.dt
}

/** Bonus dice ("d4", 4, or a list): Foco, Adrenalina, Esquiva add a die to the pool, never a fixed number. */
function bonusDice(cfg: SystemConfig, v: unknown): number[] {
  if (v == null || v === '') return []
  return (Array.isArray(v) ? v : [v]).map((b) => {
    const s = Number(String(b).trim().replace(/^\+?d/i, ''))
    if (!cfg.dice?.includes(s)) fail(`Dado de bônus inválido: ${b}. Use ${(cfg.dice ?? []).map((x) => 'd' + x).join(', ')}.`)
    return s
  })
}

/** Skill or attribute check. The server rolls the dice (digital mode) and evaluate() applies the system's rule.
 *  Pool: attribute die + skill die + bonus dice. d20/d100: the sheet stays out; the bonus comes in modifier. */
export function teste(ctx: Ctx, a: { character?: string; skill?: string; attribute?: string; dt?: unknown; bonus?: unknown; modifier?: unknown; advantage?: string },
  rng: () => number = Math.random): OpResult {
  const cfg = systemOf(ctx.campaignId)
  const p = character(ctx, a.character)
  const skill = a.skill ? pick(a.skill, cfg.skills ?? [], (s) => s.label, 'a perícia') : undefined
  const attrKey = a.attribute ? pick(a.attribute, cfg.attributes ?? [], (x) => x.label, 'o atributo').key : skill?.attribute
  const attr = cfg.attributes?.find((x) => x.key === attrKey)
  if (!skill && !attr) fail('Informe a perícia ou o atributo.')
  const label = skill?.label ?? attr!.label
  const dt = dtOf(cfg, a.dt)
  const modifier = a.modifier == null || a.modifier === '' ? 0 : int(a.modifier)
  const advantage = a.advantage === 'adv' || a.advantage === 'dis' ? a.advantage : undefined
  const mode = cfg.roll.mode
  let sides: number[]
  if (mode === 'd20' || mode === 'd100') {
    if (bonusDice(cfg, a.bonus).length) fail('Este sistema não usa dado de bônus. Use o modificador.')
    sides = mode === 'd100' ? [100] : advantage ? [20, 20] : [20]
  } else {
    sides = [attr && p.data.attributes?.[attr.key], skill && p.data.skills?.[skill.key]].filter((v): v is number => typeof v === 'number' && v > 0)
    if (!sides.length) fail(`${p.name} não tem dado em ${label}.`)
    sides.push(...bonusDice(cfg, a.bonus))
    if (cfg.roll.maxRolled && sides.length > cfg.roll.maxRolled) fail(`No máximo ${cfg.roll.maxRolled} dados por teste.`)
  }
  const dice = sides.map((s) => ({ sides: s, value: 1 + Math.floor(rng() * s) }))
  const result = evaluate(cfg.roll, dice, { dt, modifier, advantage })
  db.prepare('INSERT INTO rolls (campaign_id, who, label, input, result) VALUES (?,?,?,?,?)')
    .run(ctx.campaignId, p.name, label, JSON.stringify({ dice, dt, modifier }), JSON.stringify(result))
  return { result, entry: log(ctx, 'roll', `Teste de ${label}: ${result.total}`, { ...rollData(result, dice, { dt, modifier, label, who: p.name, mode }), digital: true }) }
}
