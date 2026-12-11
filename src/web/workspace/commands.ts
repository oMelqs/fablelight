import { create, get, list, update } from '../api'
import { evaluate, rollVirtual } from '../../shared/dice'
import type { Die, System } from '../../shared/types'
import { PANEL_TITLES, type Items } from './data'
import type { OpenSpec } from './ctx'
import type { PanelType } from './layout'
import { act, activeEncounterId, combatChanged, enterScene, logEvent, rollData } from './log'
import { norm, pickOne } from '../../shared/text'

interface Comb { id: number; name: string; hp_cur: number; hp_max: number; armor: number; conditions: string[]; acted: number; hidden: number }
interface Enc { id: number; round: number; active_id: number | null }

export interface CmdCtx {
  campaignId: number
  system?: System
  items: Items
  cmd?: string
  open: (spec: OpenSpec, opts?: { beside?: boolean }) => void
  preset: (name: string) => boolean
  layoutNames: string[]
}

/** Splits a trailing number: "carniçal 1 5" -> rest "carniçal 1", n 5. "=7" sets exactly, "+3"/"-3" are signed. */
function tail(arg: string) {
  const t = arg.trim().split(/\s+/).filter(Boolean)
  let n: number | null = null, abs = false, signed = false
  const last = t[t.length - 1]
  if (last && /^[=+\-−]?\d+$/.test(last)) {
    t.pop()
    const x = last.replace('−', '-')
    abs = x[0] === '='; signed = /^[+-]/.test(x); n = parseInt(x.replace('=', ''), 10)
  }
  return { rest: t.join(' '), n, abs, signed }
}
const need = (n: number | null): number => { if (n == null) throw new Error('Falta o número.'); return n }

async function combat(ctx: CmdCtx) {
  const id = await activeEncounterId(ctx.campaignId)
  if (!id) throw new Error('Nenhum encontro ativo. Crie um no explorador.')
  const [enc, rows] = await Promise.all([get<Enc>('encounters', id), list<Comb>('combatants', { encounter_id: id })])
  if (!rows.length) throw new Error('O encontro ativo não tem combatentes.')
  return { id, enc, rows }
}
const L = (ctx: CmdCtx, kind: Parameters<typeof logEvent>[0], text: string, data: Record<string, any>) => logEvent(kind, text, { ...data, cmd: ctx.cmd })

/** "/teste ana luta dt dificil +d4": character, then the skill (or attribute) word, then dt, bonus dice (+d4) and modifier (+2). */
export function testeArgs(arg: string, skills: { label: string }[]) {
  const toks = arg.trim().split(/\s+/).filter(Boolean)
  const bonus = toks.filter((t) => /^\+d\d+$/i.test(t)).map((t) => t.slice(1).toLowerCase())
  const mods = toks.filter((t) => /^[+\-−]\d+$/.test(t)).map((t) => Number(t.replace('−', '-')))
  const rest = toks.filter((t) => !/^\+d\d+$/i.test(t) && !/^[+\-−]\d+$/.test(t))
  const i = rest.findIndex((t) => norm(t) === 'dt')
  const head = i >= 0 ? rest.slice(0, i) : rest
  if (head.length < 2) throw new Error('Informe o personagem e a perícia. Ex.: /teste ana luta dt 10 +d4')
  const w = head.pop()!
  const isSkill = skills.some((s) => norm(s.label).startsWith(norm(w)))
  return {
    character: head.join(' '), [isSkill ? 'skill' : 'attribute']: w,
    ...(i >= 0 ? { dt: rest.slice(i + 1).join(' ') } : {}),
    ...(bonus.length ? { bonus } : {}),
    ...(mods.length ? { modifier: mods.reduce((a, b) => a + b, 0) } : {}),
  }
}

export async function nextTurn(ctx: CmdCtx) { await act('turno', {}, ctx.cmd) }

export interface Cmd { u: string; d: string; arg?: 'alvo' | 'pc' | 'cena' | 'cond' | 'layout' | 'abrir'; run: (arg: string, ctx: CmdCtx) => Promise<string | void> }

export const COMMANDS: Record<string, Cmd> = {
  dano: { u: '/dano <alvo> <n>', d: 'Aplica dano descontando a armadura (mínimo 1)', arg: 'alvo', async run(a, ctx) {
    const { rest, n } = tail(a)
    await act('dano', { target: rest, amount: need(n) }, ctx.cmd)
  } },
  cura: { u: '/cura <alvo> <n>', d: 'Recupera PV até o máximo', arg: 'alvo', async run(a, ctx) {
    const { rest, n } = tail(a)
    await act('cura', { target: rest, amount: need(n) }, ctx.cmd)
  } },
  pv: { u: '/pv <alvo> <n|=n>', d: 'Soma ou define PV direto, sem armadura', arg: 'alvo', async run(a, ctx) {
    const { rest, n, abs } = tail(a)
    await act('pv', { target: rest, amount: need(n), set: abs }, ctx.cmd)
  } },
  cond: { u: '/cond <alvo> <condição>', d: 'Liga ou desliga uma condição', arg: 'cond', async run(a, ctx) {
    await act('cond', { target: a }, ctx.cmd)
  } },
  turno: { u: '/turno', d: 'Passa para o próximo turno', run: (_a, ctx) => nextTurn(ctx) },
  teste: { u: '/teste <pj> <perícia|atributo> [dt n] [+d4…]', d: 'Rola o teste no servidor: atributo + perícia + dados de bônus', async run(a, ctx) {
    await act('teste', testeArgs(a, ctx.system?.config?.skills ?? []), ctx.cmd)
  } },
  rodada: { u: '/rodada [n|=n]', d: 'Avança a rodada, ou ajusta o contador', async run(a, ctx) {
    const { id, enc, rows } = await combat(ctx)
    const { n, abs } = tail(a)
    const round = Math.max(1, n == null ? enc.round + 1 : abs ? n : enc.round + n)
    await update('encounters', id, { round, ...(n == null ? { active_id: null } : {}) })
    if (n == null) await Promise.all(rows.map((r) => update('combatants', r.id, { acted: 0 })))
    combatChanged()
    await L(ctx, 'combat', `Rodada ${round}`, { type: 'round', round, before: enc.round })
  } },
  rolar: { u: '/rolar <dados…> [dt n]', d: 'Avalia dados físicos com a regra do sistema (também aceita 3d8)', async run(a, ctx) {
    const cfg = ctx.system?.config
    if (!cfg) throw new Error('O sistema da campanha ainda não carregou.')
    const toks = a.trim().split(/\s+/).filter(Boolean)
    const dice: Die[] = []
    let dt: number | undefined, modifier = 0, label: string | undefined
    for (let i = 0; i < toks.length; i++) {
      const t = norm(toks[i])
      if (t === 'dt') {
        const w = norm(toks[++i] ?? '')
        const diff = cfg.difficulties?.find((d) => norm(d.label).startsWith(w))
        dt = /^\d+$/.test(w) ? Number(w) : diff?.dt
        if (dt === undefined) throw new Error('DT inválida. Use um número' + (cfg.difficulties?.length ? ' ou ' + cfg.difficulties.map((d) => norm(d.label)).join(', ') : '') + '.')
        label = diff && diff.dt === dt ? diff.label : undefined
      } else if (/^[+-]\d+$/.test(t)) modifier += Number(t)
      else if (/^\d+$/.test(t)) {
        const v = Number(t)
        if (v < 1) throw new Error('Os valores dos dados começam em 1.')
        dice.push({ sides: cfg.dice?.find((s) => s >= v) ?? v, value: v })
      } else if (/^\d+d\d+$/.test(t)) {
        const [c, s] = t.split('d').map(Number)
        if (c > 20 || s < 2) throw new Error('Use até 20 dados, com pelo menos 2 faces.')
        dice.push(...rollVirtual(cfg.roll, Array.from({ length: c }, () => ({ sides: s }))))
      } else throw new Error(`Não entendi “${toks[i]}”. Ex.: /rolar 6 4 3 dt 10`)
    }
    if (!dice.length) throw new Error('Informe ao menos um dado. Ex.: /rolar 6 4 3 dt 10')
    const res = evaluate(cfg.roll, dice, { dt, modifier })
    await create('rolls', { campaign_id: ctx.campaignId, label: label ?? null, input: { dice, dt, modifier }, result: res }).catch(() => {})
    await L(ctx, 'roll', `Rolagem ${res.total}`, rollData(res, dice, { dt, modifier, label, mode: cfg.roll.mode }))
  } },
  cena: { u: '/cena <nome>', d: 'Entra numa cena e mostra o texto de leitura', arg: 'cena', async run(a, ctx) {
    const sc = pickOne(a, ctx.items.scenes, (s) => s.title, 'a cena')
    ctx.open({ type: 'scene' })
    await enterScene(ctx.campaignId, sc.id)
  } },
  nota: { u: '/nota <texto>', d: 'Guarda uma nota no registro e nas notas da campanha', async run(a, ctx) {
    const text = a.trim()
    if (!text) throw new Error('Escreva a nota depois do comando.')
    const n = await create<{ id: number }>('notes', { campaign_id: ctx.campaignId, body: text })
    await L(ctx, 'note', text, { type: 'note', note_id: n.id })
  } },
  abrir: { u: '/abrir <nome>', d: 'Abre um item ou painel numa aba', arg: 'abrir', async run(a, ctx) {
    const it = pickOne(a, openables(ctx.items), (x) => x.label, 'o item')
    ctx.open(it.spec)
    return `Aberto: ${it.label}`
  } },
  layout: { u: '/layout <nome>', d: 'Troca o layout da tela', arg: 'layout', async run(a, ctx) {
    const name = pickOne(a, ctx.layoutNames, (x) => x, 'o layout')
    ctx.preset(name)
    return `Layout: ${name}`
  } },
  ajuda: { u: '/ajuda', d: 'Lista os comandos', async run() {
    return Object.values(COMMANDS).map((c) => `${c.u}   ${c.d}`).join('\n')
  } },
}

/** Everything /abrir, the palette and the explorer filter can open. */
export function openables(items: Items): { label: string; hint: string; spec: OpenSpec }[] {
  const panels: PanelType[] = ['log', 'scene', 'combat', 'calc', 'books', 'audio', 'party', 'library-bestiary', 'library-systems', 'library-books', 'library-audio']
  return [
    ...panels.map((t) => ({ label: PANEL_TITLES[t], hint: 'Painel', spec: { type: t } as OpenSpec })),
    ...items.sessions.map((s) => ({ label: `Sessão ${s.number ?? ''}${s.title ? ' — ' + s.title : ''}`.trim(), hint: 'Sessão', spec: { type: 'session', ref: s.id } as OpenSpec })),
    ...items.scenes.map((s) => ({ label: s.title, hint: 'Cena', spec: { type: 'scene-edit', ref: s.id } as OpenSpec })),
    ...items.encounters.map((s) => ({ label: s.name, hint: 'Encontro', spec: { type: 'encounter', ref: s.id } as OpenSpec })),
    ...items.characters.map((s) => ({ label: s.name, hint: s.kind === 'pc' ? 'PJ' : 'NPC', spec: { type: 'character', ref: s.id } as OpenSpec })),
    ...items.notes.map((s) => ({ label: s.title || s.body.slice(0, 40) || 'Nota', hint: 'Nota', spec: { type: 'note', ref: s.id } as OpenSpec })),
    ...items.creatures.map((s) => ({ label: s.name, hint: 'Criatura', spec: { type: 'creature', ref: s.id } as OpenSpec })),
    ...items.systems.map((s) => ({ label: s.name, hint: 'Sistema', spec: { type: 'system', ref: s.id } as OpenSpec })),
  ]
}

export async function runCommand(text: string, ctx: CmdCtx): Promise<string | void> {
  text = text.trim()
  if (!text) return
  const plain = !text.startsWith('/')
  const m = (plain ? '/nota ' + text : text).match(/^\/(\S+)\s*([\s\S]*)$/)!
  const c = COMMANDS[norm(m[1])]
  if (!c) throw new Error(`Comando /${m[1]} não existe. Digite / para ver a lista.`)
  try { return await c.run(m[2], { ...ctx, cmd: plain ? undefined : text }) }
  catch (e) { throw Object.assign(new Error((e as Error).message), { usage: c.u }) }
}

/* ---------- autocomplete ---------- */
export interface Suggest { ins: string; a: string; d: string; cmd?: boolean }
export interface SuggestData { targets: string[]; pcs: string[]; scenes: string[]; open: string[]; layouts: string[]; conds: string[] }

export function suggest(v: string, data: SuggestData): Suggest[] {
  if (!v.startsWith('/')) return []
  const m = v.match(/^\/(\S*)(\s[\s\S]*)?$/)!
  if (m[2] === undefined) {
    const q = norm(m[1])
    return Object.entries(COMMANDS).filter(([n]) => n.startsWith(q)).map(([n, c]) => ({ ins: '/' + n + ' ', a: '/' + n, d: c.u + '  ·  ' + c.d, cmd: true }))
  }
  const c = COMMANDS[norm(m[1])]
  if (!c) return []
  const rest = m[2].replace(/^\s/, ''), pre = '/' + m[1] + ' '
  const pick = (l: string[], q: string) => l.filter((x) => norm(x).includes(norm(q)) && norm(x) !== norm(q)).slice(0, 8).map((x) => ({ ins: pre + x + ' ', a: x, d: '' }))
  if (c.arg === 'alvo' && !/\d/.test(rest)) return pick([...data.targets, ...data.pcs.filter((p) => !data.targets.includes(p))], rest)
  if (c.arg === 'cena') return pick(data.scenes, rest)
  if (c.arg === 'abrir') return pick(data.open, rest)
  if (c.arg === 'layout') return pick(data.layouts, rest)
  if (c.arg === 'cond') {
    const t = data.targets.find((k) => norm(rest).startsWith(norm(k) + ' '))
    if (!t) return pick(data.targets, rest)
    const q = rest.slice(t.length + 1)
    return data.conds.filter((k) => norm(k).includes(norm(q)) && norm(k) !== norm(q)).map((k) => ({ ins: pre + t + ' ' + k, a: k, d: t }))
  }
  return []
}
