import { db } from '../db'
import { advance } from '../engine/combat'
import { all, characters, combatants, fail, log, one, parse, tx, type Ctx } from '../engine/core'
import { undoEntry } from '../engine'
import { broadcast } from '../ws'
import { buildContext, narrate, rewriteStory } from './narrator'
import { getProvider, type Provider } from './provider'
import { mesaOf, saveMesa, type Mesa } from './state'

const now = () => new Date().toISOString()
const changed = (cid: number) => broadcast({ type: 'autonoma', campaign_id: cid })
const order = (m: Mesa) => m.config.ordem ?? []
const nextAfter = (m: Mesa, id: number | null) => { const o = order(m); return o.length ? o[(o.indexOf(id ?? -1) + 1) % o.length] : null }
const nameOf = (cid: number, id: number | null) => characters(cid).find((c) => c.id === id)?.name ?? '?'

/** Snapshot taken before a player turn; desfazer restores it. */
function snapshot(m: Mesa) {
  const enc = m.encounter_id ? one('SELECT id, round, active_id FROM encounters WHERE id = ?', m.encounter_id) : null
  return { cur: m.cur, scene_id: m.scene_id, encounter_id: m.encounter_id,
    enc: enc && { ...enc, acted: combatants(enc.id).filter((c) => c.acted).map((c) => c.id) } }
}

/** Puts turn, scene and encounter position back as snapshot() saw them. Call inside tx. */
function restoreSnapshot(cid: number, s: ReturnType<typeof snapshot>) {
  if (s.enc) {
    db.prepare('UPDATE encounters SET round = ?, active_id = ? WHERE id = ?').run(s.enc.round, s.enc.active_id, s.enc.id)
    db.prepare('UPDATE combatants SET acted = 0 WHERE encounter_id = ?').run(s.enc.id)
    for (const id of s.enc.acted) db.prepare('UPDATE combatants SET acted = 1 WHERE id = ?').run(id)
  }
  saveMesa(cid, { cur: s.cur, scene_id: s.scene_id, encounter_id: s.encounter_id })
}

export function iniciar(cid: number): Mesa {
  const m = mesaOf(cid)
  if (!order(m).length) fail('Escolha a ordem dos jogadores.')
  const c = m.config.cena_inicial ?? {}
  const scene = Number(db.prepare('INSERT INTO scenes (campaign_id, title, read_aloud) VALUES (?,?,?)').run(cid, c.title?.trim() || 'Começo', c.text ?? null).lastInsertRowid)
  const r = saveMesa(cid, { cur: order(m)[0], since: now(), paused: false, scene_id: scene, encounter_id: null })
  tx(() => log({ campaignId: cid }, 'scene', `Mesa autônoma começou: ${c.title?.trim() || 'Começo'}`, { type: 'mesa_inicio', scene_id: scene }))
  changed(cid)
  return r
}

export function pausar(cid: number, paused: boolean): Mesa {
  const r = saveMesa(cid, { paused, ...(paused ? {} : { since: now() }) })
  changed(cid)
  return r
}

/** Campaigns with an agir() in flight (turn, story rewrite and NPC turns), so the lock outlives each single turn row. */
const busy = new Set<number>()
export const running = (cid: number) => busy.has(cid) || !!one("SELECT id FROM turns WHERE campaign_id = ? AND status = 'running'", cid)

/** A crash mid-turn leaves 'running' rows that would lock the table forever; run at server start. */
export function recoverStuckTurns() { db.prepare("UPDATE turns SET status = 'error' WHERE status = 'running'").run() }
recoverStuckTurns()

/** Reverts every log entry carrying turn_id in ids and deletes the facts and summaries those turns wrote. Call inside tx. */
function revertTurns(cid: number, ids: number[]) {
  const q = ids.map(() => '?').join(',')
  for (const row of all(`SELECT * FROM log_entries WHERE campaign_id = ? AND json_extract(data, '$.turn_id') IN (${q}) ORDER BY id DESC`, cid, ...ids)) {
    const d = parse(row.data, {})
    if (d.undone) continue
    if (d.undo) undoEntry(row, cid)
    else db.prepare('UPDATE log_entries SET data = ? WHERE id = ?').run(JSON.stringify({ ...d, undone: true }), row.id)
  }
  db.prepare(`DELETE FROM facts WHERE turn_id IN (${q})`).run(...ids)
  db.prepare(`DELETE FROM summaries WHERE turn_id IN (${q})`).run(...ids)
}

/** Runs one narrated turn (player or NPC) and records it. Throws "O narrador falhou" if the provider throws. */
async function turn(cid: number, characterId: number | null, who: string, action: string, snap: unknown, provider: Provider) {
  const id = Number(db.prepare('INSERT INTO turns (campaign_id, character_id, who, action, snapshot) VALUES (?,?,?,?,?)')
    .run(cid, characterId, who, action, JSON.stringify(snap ?? {})).lastInsertRowid)
  const ctx: Ctx & { turnId: number } = { campaignId: cid, turnId: id }
  try {
    const r = await narrate(ctx, buildContext(cid, who, action), provider)
    db.prepare("UPDATE turns SET narration = ?, status = 'done', usage = ? WHERE id = ?").run(r.narration, JSON.stringify(r.usage), id)
    tx(() => log(ctx, 'scene', r.narration || '(sem narração)', { type: 'narracao', who, action, usage: r.usage }))
    if (r.sceneClosed) {
      try { const u = await rewriteStory(cid, provider, id); tx(() => log(ctx, 'system', 'História até aqui atualizada', { type: 'historia', usage: u })) }
      catch (e) { tx(() => log(ctx, 'system', `Erro do narrador: história não atualizada (${(e as Error).message})`, { type: 'narrador_erro' })) }
    }
    return { id, narration: r.narration, combatStarted: r.combatStarted }
  } catch (e) {
    db.prepare("UPDATE turns SET status = 'error' WHERE id = ?").run(id)
    const msg = (e as Error).message
    tx(() => { revertTurns(cid, [id]); if (snap) restoreSnapshot(cid, snap as ReturnType<typeof snapshot>) })
    tx(() => log(ctx, 'system', `Erro do narrador: ${msg}`, { type: 'narrador_erro' }))
    fail(`O narrador falhou: ${msg}`)
  }
}


/** Passes the turn: plain order out of combat; in combat, the encounter's order, running NPC turns on the way. */
async function passar(cid: number, after: number, combatStarted: boolean, provider: Provider) {
  const pcs = new Set(order(mesaOf(cid)))
  // Quem acabou de agir já agiu: avança, exceto quando o combate acabou de começar e o ativo não é quem agiu.
  let step = true
  if (combatStarted) {
    const m = mesaOf(cid)
    const enc = one('SELECT active_id FROM encounters WHERE id = ?', m.encounter_id)
    const rows = combatants(m.encounter_id!)
    const me = rows.find((c) => c.character_id === after)
    if (me) db.prepare('UPDATE combatants SET acted = 1 WHERE id = ?').run(me.id)
    step = me?.id === enc.active_id
  }
  for (let guard = 0; guard < 50; guard++) {
    const m = mesaOf(cid)
    if (!m.encounter_id) { saveMesa(cid, { cur: nextAfter(m, after), since: now() }); return }
    const isPc = (c: { character_id: number | null }) => c.character_id != null && pcs.has(c.character_id)
    const alive = (c: { hp_cur: number; hp_max: number }) => c.hp_cur > 0 || c.hp_max === 0
    const rows = combatants(m.encounter_id)
    if (!rows.some((c) => !isPc(c) && alive(c)) || !rows.some((c) => isPc(c) && alive(c))) { endCombat(cid, m.encounter_id); continue }
    if (step) tx(() => advance(m.encounter_id!))
    step = true
    const enc = one('SELECT active_id FROM encounters WHERE id = ?', m.encounter_id)
    const cur = combatants(m.encounter_id).find((c) => c.id === enc.active_id)
    if (!cur || !alive(cur)) continue
    if (isPc(cur)) { saveMesa(cid, { cur: cur.character_id, since: now() }); return }
    try { await turn(cid, null, cur.name, `Turno de ${cur.name} (NPC). Decida e resolva a ação dele.`, null, provider) } catch { /* erro já registrado; a rodada segue */ }
  }
  fail('O combate não achou a vez de ninguém.')
}

/** Ends combat: PC HP goes back to the sheets. */
function endCombat(cid: number, encId: number) {
  tx(() => {
    for (const c of combatants(encId)) if (c.character_id) {
      const ch = characters(cid).find((x) => x.id === c.character_id)
      const pv = ch?.data.resources?.pv
      if (ch && pv) db.prepare('UPDATE characters SET data = ? WHERE id = ?').run(JSON.stringify({ ...ch.data, resources: { ...ch.data.resources, pv: { ...pv, cur: c.hp_cur } } }), ch.id)
    }
    log({ campaignId: cid, encounterId: encId }, 'combat', 'Fim do combate', { type: 'combat_end', encounter_id: encId })
  })
  saveMesa(cid, { encounter_id: null })
}

export async function agir(cid: number, characterId: number, text: string, provider: Provider = getProvider()) {
  const m = mesaOf(cid)
  const action = String(text ?? '').trim()
  if (!m.cur) fail('A mesa não começou.')
  if (m.paused) fail('A mesa está pausada.')
  if (running(cid)) fail('O narrador ainda está narrando.')
  if (m.cur !== characterId) fail('Não é a sua vez.')
  if (!action) fail('Escreva a ação.')
  if (action.length > 2000) fail('A ação passou de 2000 caracteres.')
  busy.add(cid) // before the first await: no await between the running() check and this
  try {
    const t = await turn(cid, characterId, nameOf(cid, characterId), action, snapshot(m), provider)
    changed(cid)
    await passar(cid, characterId, t.combatStarted, provider)
    changed(cid)
    return { turn_id: t.id, narration: t.narration }
  } finally { busy.delete(cid) }
}

/** Skips the current player when the deadline passed. Called on every read of the table. */
export function tick(cid: number, at = Date.now(), provider?: Provider): boolean {
  const m = mesaOf(cid)
  if (!m.cur || m.paused || !m.since || running(cid)) return false
  if (at < Date.parse(m.since) + (m.config.prazo_horas ?? 24) * 3600e3) return false
  const who = nameOf(cid, m.cur)
  db.prepare("INSERT INTO turns (campaign_id, character_id, who, status, narration) VALUES (?,?,?,'skipped',?)").run(cid, m.cur, who, 'Vez pulada: prazo estourado.')
  tx(() => log({ campaignId: cid }, 'system', `Vez de ${who} pulada: prazo estourado`, { type: 'vez_pulada', character_id: m.cur }))
  if (m.encounter_id) {
    // Em combate a vez passa como depois de uma ação: NPCs seguintes agem em segundo plano, com a mesa travada até acabarem.
    busy.add(cid)
    passar(cid, m.cur, false, provider ?? getProvider())
      .catch((e) => tx(() => log({ campaignId: cid }, 'system', `Erro do narrador: ${(e as Error).message}`, { type: 'narrador_erro' })))
      .finally(() => { busy.delete(cid); changed(cid) })
  } else saveMesa(cid, { cur: nextAfter(m, m.cur), since: new Date(at).toISOString() })
  changed(cid)
  return true
}

/** Undoes the last player turn and every NPC turn after it; restores turn, scene and encounter position. */
export function desfazer(cid: number): number | null {
  if (running(cid)) fail('O narrador ainda está narrando.')
  const last = one("SELECT * FROM turns WHERE campaign_id = ? AND status = 'done' AND character_id IS NOT NULL ORDER BY id DESC LIMIT 1", cid)
  if (!last) return null
  const ids = all("SELECT id FROM turns WHERE campaign_id = ? AND id >= ? AND status = 'done'", cid, last.id).map((t) => t.id)
  // ponytail: condições (cond) e a criação de cena/encontro não têm undo no motor; a mesa volta à cena e ao encontro de antes, mas a cena e o encontro novos ficam no banco, sem uso.
  tx(() => {
    revertTurns(cid, ids)
    db.prepare(`UPDATE turns SET status = 'undone' WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids)
    restoreSnapshot(cid, parse(last.snapshot, {}))
    saveMesa(cid, { since: now() })
    log({ campaignId: cid }, 'system', `Turno de ${last.who} desfeito`, { type: 'turno_desfeito', turn_id: last.id })
  })
  changed(cid)
  return last.id
}
