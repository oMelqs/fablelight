import { db } from '../db'
import { pickOne } from '../../shared/text'
import type { CharacterData, LogEntry, LogKind, SystemConfig } from '../../shared/types'

/** A rule broke: becomes HTTP 400 with this message, for the GM (or the narrator) to fix. */
export class EngineError extends Error {}
export function fail(msg: string): never { throw new EngineError(msg) }

export const one = (sql: string, ...a: any[]) => db.prepare(sql).get(...a) as any
export const all = (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[]
export const parse = (s: string, d: any) => { try { return JSON.parse(s) } catch { return d } }

/** Runs fn in one SQLite transaction: an op either writes everything (state + log) or nothing. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}

export interface Ctx { campaignId: number; sessionId?: number | null; encounterId?: number | null; cmd?: string; turnId?: number }
export interface OpResult { entry: LogEntry; result?: unknown }

export const logRow = (id: number | bigint): LogEntry => {
  const e = one('SELECT * FROM log_entries WHERE id = ?', id)
  return { ...e, data: parse(e.data, {}) }
}
/** Same shape the browser's logEvent wrote: data plus the command text in data.cmd. */
export function log(ctx: Ctx, kind: LogKind, text: string, data: Record<string, any>): LogEntry {
  const r = db.prepare('INSERT INTO log_entries (campaign_id, session_id, kind, text, data) VALUES (?,?,?,?,?)')
    .run(ctx.campaignId, ctx.sessionId ?? null, kind, text, JSON.stringify({ ...data, cmd: ctx.cmd, turn_id: ctx.turnId }))
  return logRow(r.lastInsertRowid)
}

/** Integer from the GM or the narrator; accepts "5". */
export function int(v: unknown): number {
  const n = typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n)) fail('Falta o número.')
  return n
}

export function pick<T>(q: string, list: T[], name: (x: T) => string, what: string): T {
  try { return pickOne(q, list, name, what) } catch (e) { fail((e as Error).message) }
}

export const sgn = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n)

export function systemOf(campaignId: number): SystemConfig {
  const r = one('SELECT s.config FROM campaigns c JOIN systems s ON s.id = c.system_id WHERE c.id = ?', campaignId)
  if (!r) fail('Campanha não encontrada.')
  return parse(r.config, {})
}

export interface Comb { id: number; name: string; hp_cur: number; hp_max: number; armor: number; conditions: string[]; acted: number; hidden: number; character_id: number | null; creature_id: number | null }
export const combatants = (encId: number): Comb[] =>
  all('SELECT * FROM combatants WHERE encounter_id = ? ORDER BY ord, id', encId).map((c) => ({ ...c, conditions: parse(c.conditions, []) }))

/** Active encounter: the one the screen sent, if it belongs to this campaign; otherwise the last one created (same fallback as the browser).
 *  A narrator turn (turnId set) never falls back: out of combat it must not hit an ended encounter. */
export function combat(ctx: Ctx) {
  const enc = (ctx.encounterId ? one('SELECT * FROM encounters WHERE id = ? AND campaign_id = ?', ctx.encounterId, ctx.campaignId) : undefined)
    ?? (ctx.turnId ? undefined : one('SELECT * FROM encounters WHERE campaign_id = ? ORDER BY id DESC LIMIT 1', ctx.campaignId))
  if (!enc) fail('Nenhum encontro ativo. Crie um no explorador.')
  const rows = combatants(enc.id)
  if (!rows.length) fail('O encontro ativo não tem combatentes.')
  return { enc, rows }
}

export interface Char { id: number; name: string; kind: 'pc' | 'npc'; data: CharacterData }
export const characters = (campaignId: number): Char[] =>
  all('SELECT id, name, kind, data FROM characters WHERE campaign_id = ? ORDER BY id', campaignId).map((c) => ({ ...c, data: parse(c.data, {}) }))
export const character = (ctx: Ctx, q: unknown) => pick(String(q ?? ''), characters(ctx.campaignId), (x) => x.name, 'o personagem')
export const saveData = (id: number, data: CharacterData) => { db.prepare('UPDATE characters SET data = ? WHERE id = ?').run(JSON.stringify(data), id) }
