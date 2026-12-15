import { db } from '../db'
import { all, one, parse } from '../engine/core'

export function addFact(campaignId: number, turnId: number | null, entities: string[], text: string): number {
  return Number(db.prepare('INSERT INTO facts (campaign_id, turn_id, entities, text) VALUES (?,?,?,?)')
    .run(campaignId, turnId, JSON.stringify(entities), text).lastInsertRowid)
}

/** Facts that mention any of the names (entities or text), via FTS5. Each name is one quoted phrase, so no FTS syntax leaks in. */
export function factsFor(campaignId: number, names: string[], limit = 20): { entities: string[]; text: string }[] {
  const phrases = names.map((n) => n.replace(/"/g, ' ').trim()).filter(Boolean).map((n) => `"${n}"`)
  if (!phrases.length) return []
  const rows = all(`SELECT f.id, f.entities, f.text FROM facts_fts x JOIN facts f ON f.id = x.rowid
    WHERE facts_fts MATCH ? AND f.campaign_id = ? ORDER BY x.rank LIMIT ?`, phrases.join(' OR '), campaignId, limit)
  return rows.sort((a, b) => a.id - b.id).map((r) => ({ entities: parse(r.entities, []), text: r.text }))
}

export function addSummary(campaignId: number, kind: 'scene' | 'session' | 'story', text: string, sceneId: number | null = null, turnId: number | null = null) {
  db.prepare('INSERT INTO summaries (campaign_id, kind, scene_id, text, turn_id) VALUES (?,?,?,?,?)').run(campaignId, kind, sceneId, text, turnId)
}

/** "A história até aqui": the latest story summary. */
export const story = (campaignId: number): string =>
  one("SELECT text FROM summaries WHERE campaign_id = ? AND kind = 'story' ORDER BY id DESC LIMIT 1", campaignId)?.text ?? ''

export const recentTurns = (campaignId: number, n: number): { id: number; who: string; action: string | null; narration: string | null }[] =>
  all("SELECT id, who, action, narration FROM turns WHERE campaign_id = ? AND status = 'done' ORDER BY id DESC LIMIT ?", campaignId, n).reverse()
