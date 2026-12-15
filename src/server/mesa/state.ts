import { db } from '../db'
import { one, parse } from '../engine/core'
import type { MesaConfig } from '../../shared/types'

export interface Mesa { campaign_id: number; config: MesaConfig; paused: boolean; cur: number | null; since: string | null; scene_id: number | null; encounter_id: number | null }

/** The autonomous-table row of a campaign; created on first read. */
export function mesaOf(campaignId: number): Mesa {
  db.prepare('INSERT OR IGNORE INTO mesas (campaign_id) VALUES (?)').run(campaignId)
  const r = one('SELECT * FROM mesas WHERE campaign_id = ?', campaignId)
  return { campaign_id: r.campaign_id, config: parse(r.config, {}), paused: !!r.paused, cur: r.cur, since: r.since, scene_id: r.scene_id, encounter_id: r.encounter_id }
}

export function saveMesa(campaignId: number, patch: Partial<Omit<Mesa, 'campaign_id'>>): Mesa {
  const m = { ...mesaOf(campaignId), ...patch }
  db.prepare('UPDATE mesas SET config = ?, paused = ?, cur = ?, since = ?, scene_id = ?, encounter_id = ? WHERE campaign_id = ?')
    .run(JSON.stringify(m.config), m.paused ? 1 : 0, m.cur, m.since, m.scene_id, m.encounter_id, campaignId)
  return mesaOf(campaignId)
}
