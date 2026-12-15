import type { Hono } from 'hono'
import { db } from '../db'
import { addToEncounter, advance } from '../engine/combat'
import { EngineError, tx } from '../engine/core'

const one = (sql: string, ...a: any[]) => db.prepare(sql).get(...a) as any
const all = (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[]
const parse = (s: string, d: any) => { try { return JSON.parse(s) } catch { return d } }
const encounterOut = (id: number) => ({
  encounter: one('SELECT * FROM encounters WHERE id = ?', id),
  combatants: all('SELECT * FROM combatants WHERE encounter_id = ? ORDER BY ord, id', id).map((c) => ({ ...c, conditions: parse(c.conditions, []) })),
})

export default function (api: Hono) {
  api.post('/encounters/:id/add', async (c) => {
    const id = Number(c.req.param('id'))
    if (!one('SELECT id FROM encounters WHERE id = ?', id)) return c.json({ error: 'Encontro não encontrado' }, 404)
    const b = await c.req.json().catch(() => ({}))
    try { tx(() => addToEncounter(id, b)) }
    catch (e) {
      if (!(e instanceof EngineError)) throw e
      return c.json({ error: e.message }, /não encontrad/.test(e.message) ? 404 : 400)
    }
    return c.json(encounterOut(id), 201)
  })

  api.post('/encounters/:id/next', (c) => {
    const id = Number(c.req.param('id'))
    if (!one('SELECT id FROM encounters WHERE id = ?', id)) return c.json({ error: 'Encontro não encontrado' }, 404)
    tx(() => advance(id))
    return c.json(encounterOut(id))
  })

  api.post('/encounters/:id/reset', (c) => {
    const id = Number(c.req.param('id'))
    if (!one('SELECT id FROM encounters WHERE id = ?', id)) return c.json({ error: 'Encontro não encontrado' }, 404)
    db.prepare('UPDATE combatants SET acted = 0 WHERE encounter_id = ?').run(id)
    db.prepare('UPDATE encounters SET round = 1, active_id = NULL WHERE id = ?').run(id)
    return c.json(encounterOut(id))
  })

  api.post('/campaigns/:id/duplicate-creature/:creatureId', (c) => {
    const cid = Number(c.req.param('id'))
    const cr = one('SELECT * FROM creatures WHERE id = ?', Number(c.req.param('creatureId')))
    if (!cr || !one('SELECT id FROM campaigns WHERE id = ?', cid)) return c.json({ error: 'Não encontrado' }, 404)
    const r = db.prepare('INSERT INTO creatures (system_id, campaign_id, name, tier, tags, stats, traits, notes) VALUES (?,?,?,?,?,?,?,?)')
      .run(cr.system_id, cid, cr.name, cr.tier, cr.tags, cr.stats, cr.traits, cr.notes)
    const row = one('SELECT * FROM creatures WHERE id = ?', r.lastInsertRowid)
    row.stats = parse(row.stats, {})
    return c.json(row, 201)
  })
}
