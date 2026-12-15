import type { Context, Hono } from 'hono'
import { all, characters, combatants, EngineError, fail, one, parse } from '../engine/core'
import { story } from '../mesa/memory'
import { agir, desfazer, iniciar, pausar, running, tick } from '../mesa/rodizio'
import { mesaOf, saveMesa } from '../mesa/state'
import type { AutonomaEstado, AutonomaRegistro, MesaConfig, TurnUsage } from '../../shared/types'

const TURN_COLS = 'id, character_id, who, action, narration, status, created_at'

function estado(cid: number, personagem?: number): AutonomaEstado {
  tick(cid)
  const m = mesaOf(cid)
  const chars = characters(cid)
  const pcs = chars.filter((c) => c.kind === 'pc')
  const byId = (id: number) => chars.find((c) => c.id === id)
  const scene = m.scene_id ? one('SELECT title, read_aloud FROM scenes WHERE id = ?', m.scene_id) : undefined
  const enc = m.encounter_id ? one('SELECT round, active_id FROM encounters WHERE id = ?', m.encounter_id) : undefined
  const ordem = new Set(m.config.ordem ?? [])
  const estadoDe = (c: { hp_cur: number; hp_max: number }) => (c.hp_max && c.hp_cur <= 0 ? 'caído' : c.hp_max && c.hp_cur < c.hp_max / 2 ? 'ferido' : 'de pé')
  const p = personagem ? byId(personagem) : undefined
  return {
    config: m.config, paused: m.paused, started: !!m.cur,
    ocupado: running(cid),
    vez: m.cur && m.since ? { character_id: m.cur, name: byId(m.cur)?.name ?? '?', since: m.since, prazo: new Date(Date.parse(m.since) + (m.config.prazo_horas ?? 24) * 3600e3).toISOString() } : null,
    cena: scene ? { title: scene.title, text: scene.read_aloud } : null,
    combate: enc ? {
      round: enc.round,
      ativo: combatants(m.encounter_id!).find((c) => c.id === enc.active_id)?.name ?? null,
      combatentes: combatants(m.encounter_id!).map((c) => {
        const pc = c.character_id != null && ordem.has(c.character_id)
        return { name: c.name, pc, hp_cur: pc ? c.hp_cur : null, hp_max: pc ? c.hp_max : null, estado: estadoDe(c), conditions: c.conditions }
      }),
    } : null,
    turnos: all(`SELECT ${TURN_COLS} FROM turns WHERE campaign_id = ? AND status != 'error' ORDER BY id DESC LIMIT 60`, cid).reverse(),
    historia: story(cid),
    personagens: (m.config.ordem ?? []).map((id) => ({ id, name: byId(id)?.name ?? '?' })),
    pcs: pcs.map((c) => ({ id: c.id, name: c.name })),
    personagem: p ? { id: p.id, name: p.name, data: p.data } : null,
  }
}

function checkConfig(cid: number, b: any): MesaConfig {
  const pcs = new Set(characters(cid).filter((c) => c.kind === 'pc').map((c) => c.id))
  const ordem = Array.isArray(b.ordem) ? b.ordem.map(Number) : []
  if (ordem.some((id: number) => !pcs.has(id))) fail('A ordem só pode ter personagens de jogador desta campanha.')
  if (new Set(ordem).size !== ordem.length) fail('Um personagem aparece duas vezes na ordem.')
  if (b.prazo_horas != null && !(Number(b.prazo_horas) > 0)) fail('O prazo precisa ser maior que zero.')
  if (b.recentes != null && !(Number.isInteger(Number(b.recentes)) && Number(b.recentes) >= 1 && Number(b.recentes) <= 20)) fail('Turnos recentes vai de 1 a 20.')
  const txt = (k: string) => (typeof b[k] === 'string' ? { [k]: b[k] } : {})
  return {
    ...txt('tom'), ...txt('ambientacao'), ...txt('premissa'), ...txt('ganchos'), ...txt('regras_casa'), ...txt('limites'),
    ordem, ...(b.prazo_horas != null ? { prazo_horas: Number(b.prazo_horas) } : {}), ...(b.recentes != null ? { recentes: Number(b.recentes) } : {}),
    ...(b.cena_inicial ? { cena_inicial: { title: String(b.cena_inicial.title ?? ''), text: String(b.cena_inicial.text ?? '') } } : {}),
  }
}

function registro(cid: number): AutonomaRegistro {
  const turnos = all(`SELECT ${TURN_COLS}, usage FROM turns WHERE campaign_id = ? ORDER BY id DESC LIMIT 200`, cid).map((t) => ({ ...t, usage: parse(t.usage, {}) }))
  const total: TurnUsage = { input: 0, output: 0, cache_read: 0, cache_write: 0, calls: 0 }
  const logs = all("SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.usage') IS NOT NULL", cid)
  for (const l of logs) { const u = parse(l.data, {}).usage ?? {}; for (const k of Object.keys(total) as (keyof TurnUsage)[]) total[k] += u[k] ?? 0 }
  const erros = all("SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.type') = 'narrador_erro' ORDER BY id DESC LIMIT 100", cid).map((e) => ({ ...e, data: parse(e.data, {}) }))
  return { turnos, erros, total }
}

/** Runs fn for an existing campaign; rule errors become 400. */
async function guard(c: Context, fn: (cid: number) => unknown) {
  const cid = Number(c.req.param('id'))
  if (!one('SELECT id FROM campaigns WHERE id = ?', cid)) return c.json({ error: 'Campanha não encontrada' }, 404)
  try { return c.json(await fn(cid) as any) }
  catch (e) { if (e instanceof EngineError) return c.json({ error: e.message }, 400); throw e }
}

export default function (api: Hono) {
  api.get('/autonoma/:id', (c) => guard(c, (cid) => estado(cid, Number(c.req.query('personagem')) || undefined)))
  api.put('/autonoma/:id/config', (c) => guard(c, async (cid) => { saveMesa(cid, { config: checkConfig(cid, await c.req.json().catch(() => ({}))) }); return estado(cid) }))
  api.post('/autonoma/:id/iniciar', (c) => guard(c, (cid) => { iniciar(cid); return estado(cid) }))
  api.post('/autonoma/:id/pausar', (c) => guard(c, async (cid) => { pausar(cid, !!(await c.req.json().catch(() => ({}))).paused); return estado(cid) }))
  api.post('/autonoma/:id/acao', (c) => guard(c, async (cid) => { const b = await c.req.json().catch(() => ({})); return agir(cid, Number(b.character_id), b.text) }))
  api.post('/autonoma/:id/desfazer', (c) => guard(c, (cid) => ({ turn_id: desfazer(cid) })))
  api.get('/autonoma/:id/registro', (c) => guard(c, registro))
}
