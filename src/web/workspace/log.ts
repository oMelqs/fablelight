import { create, list, postJson, update } from '../api'
import { rollData } from '../../shared/dice'
import type { LogEntry, LogKind } from '../../shared/types'
import { emit, listen, lsGet, lsSet } from './util'

export { rollData }
export type { LogEntry, LogKind }

/* Which campaign / session new entries belong to. Set by Workspace. */
let ctx: { campaignId: number; sessionId: number | null } | null = null
export const setLogContext = (c: { campaignId: number; sessionId: number | null } | null) => { ctx = c }
export const logContext = () => ctx

const EV = 'rpgtable:log'
export const onLog = (fn: (e: { type: 'add' | 'update'; entry: LogEntry }) => void) => listen(EV, fn)

/** Records a game event in the campaign log and notifies the open Log panel. Resolves undefined if there is no campaign. */
export async function logEvent(kind: LogKind, text: string, data: Record<string, any> = {}): Promise<LogEntry | undefined> {
  if (!ctx) return
  try {
    const entry = await create<LogEntry>('log_entries', { campaign_id: ctx.campaignId, session_id: ctx.sessionId, kind, text, data })
    emit(EV, { type: 'add', entry })
    return entry
  } catch { return }
}

/* ---------- combat bookkeeping shared by panels and commands ---------- */
export const encKey = (cid: number) => `rpgtable:enc:${cid}`
export const setActiveEncounter = (cid: number, id: number) => lsSet(encKey(cid), String(id))
export async function activeEncounterId(cid: number): Promise<number | null> {
  const encs = await list<{ id: number }>('encounters', { campaign_id: cid })
  const saved = Number(lsGet(encKey(cid)))
  return encs.find((e) => e.id === saved)?.id ?? encs[encs.length - 1]?.id ?? null
}
export const combatChanged = () => emit('rpgtable:combat-changed')

/** Runs an engine op on the server (src/server/engine) and shows its log entry. */
export async function act<T = unknown>(op: string, args: Record<string, unknown>, cmd?: string): Promise<{ entry: LogEntry; result?: T }> {
  if (!ctx) throw new Error('Nenhuma campanha aberta.')
  const r = await postJson<{ entry: LogEntry; result?: T }>(`/api/campaigns/${ctx.campaignId}/acao`, {
    op, args, cmd, session_id: ctx.sessionId, encounter_id: Number(lsGet(encKey(ctx.campaignId))) || null,
  })
  emit(EV, { type: 'add', entry: r.entry })
  combatChanged()
  return r
}

/** Reverts the most recent log entry that carries data.undo. Returns a short description, or null if nothing to undo. */
export async function undoLast(): Promise<string | null> {
  if (!ctx) return null
  const { entry } = await postJson<{ entry: LogEntry | null }>(`/api/campaigns/${ctx.campaignId}/desfazer`)
  if (!entry) return null
  emit(EV, { type: 'update', entry })
  combatChanged()
  return entry.text
}

/* ---------- scenes ---------- */
export const sceneKey = (cid: number) => `rpgtable:scene:${cid}`
/** Makes a scene the live one: remembers it, tells the Scene panel, logs the card. */
export async function enterScene(cid: number, sceneId: number, opts: { log?: boolean } = {}) {
  lsSet(sceneKey(cid), String(sceneId))
  const sc = await list<any>('scenes', { campaign_id: cid }).then((r) => r.find((s) => s.id === sceneId))
  if (!sc) return
  if (ctx && ctx.campaignId === cid) ctx.sessionId = sc.session_id ?? ctx.sessionId
  emit('rpgtable:scene', { sceneId })
  if (opts.log !== false) {
    const enc = sc.encounter_id ? await list<any>('encounters', { campaign_id: cid }).then((r) => r.find((e) => e.id === sc.encounter_id)?.name) : undefined
    await logEvent('scene', sc.title, { type: 'scene', scene_id: sc.id, title: sc.title, read: sc.read_aloud ?? '', points: (sc.points ?? []).length, encounter: enc })
  }
}
