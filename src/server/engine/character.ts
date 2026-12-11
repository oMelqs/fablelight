import { norm } from '../../shared/text'
import type { InventoryItem } from '../../shared/types'
import { character, fail, int, log, pick, saveData, sgn, type Ctx, type OpResult } from './core'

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
