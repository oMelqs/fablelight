import { db } from '../db'
import type { LogEntry } from '../../shared/types'
import { ataque, dar_item, dar_xp, teste, tirar_item } from './character'
import { cond, cura, dano, iniciar_combate, pv, turno } from './combat'
import { characters, logRow, one, parse, saveData, type Ctx, type OpResult } from './core'

/** Every rule the GM screen and (from phase 2) the narrator can call. Keys are the tool names. */
export const OPS: Record<string, (ctx: Ctx, args: any) => OpResult> = { dano, cura, pv, cond, turno, dar_item, tirar_item, dar_xp, iniciar_combate,
  teste: (ctx, a) => teste(ctx, a), ataque: (ctx, a) => ataque(ctx, a),
}

/** Reverts one log entry that carries data.undo and marks it undone. */
export function undoEntry(row: { id: number; data: string }, campaignId: number) {
  const data = parse(row.data, {})
  const u = data.undo
  if (u.combatant_id) db.prepare('UPDATE combatants SET hp_cur = ? WHERE id = ?').run(u.hp_cur, u.combatant_id)
  else if (u.character_id) {
    const ch = characters(campaignId).find((c) => c.id === u.character_id)
    if (ch && u.field) saveData(ch.id, { ...ch.data, [u.field]: u.value })
    else if (ch && u.key) saveData(ch.id, { ...ch.data, resources: { ...ch.data.resources, [u.key]: { ...ch.data.resources?.[u.key], cur: u.cur } } })
  }
  db.prepare('UPDATE log_entries SET data = ? WHERE id = ?').run(JSON.stringify({ ...data, undone: true }), row.id)
}

export function undoLast(campaignId: number): LogEntry | null {
  const row = one(`SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.undo') IS NOT NULL
    AND COALESCE(json_extract(data, '$.undone'), 0) = 0 ORDER BY id DESC LIMIT 1`, campaignId)
  if (!row) return null
  undoEntry(row, campaignId)
  return logRow(row.id)
}
