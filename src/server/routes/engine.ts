import type { Hono } from 'hono'
import { OPS, undoLast } from '../engine'
import { EngineError, one, tx, type Ctx } from '../engine/core'

export default function (api: Hono) {
  api.post('/campaigns/:id/acao', async (c) => {
    const campaignId = Number(c.req.param('id'))
    if (!one('SELECT id FROM campaigns WHERE id = ?', campaignId)) return c.json({ error: 'Campanha não encontrada' }, 404)
    const b = await c.req.json().catch(() => ({}))
    const op = typeof b.op === 'string' && Object.hasOwn(OPS, b.op) ? OPS[b.op] : undefined
    if (!op) return c.json({ error: `Ação desconhecida: ${b.op}` }, 400)
    const ctx: Ctx = { campaignId, sessionId: b.session_id ?? null, encounterId: Number(b.encounter_id) || null, cmd: b.cmd }
    try { return c.json(tx(() => op(ctx, b.args ?? {}))) }
    catch (e) { if (e instanceof EngineError) return c.json({ error: e.message }, 400); throw e }
  })
  api.post('/campaigns/:id/desfazer', (c) => c.json({ entry: tx(() => undoLast(Number(c.req.param('id')))) }))
}
