import type Anthropic from '@anthropic-ai/sdk'
import { db } from '../db'
import { OPS } from '../engine'
import { cond, cura, dano, iniciar_combate, pv } from '../engine/combat'
import { all, characters, combatants, fail, int, log, one, systemOf, tx, type Ctx, type OpResult } from '../engine/core'
import { norm } from '../../shared/text'
import type { TurnUsage } from '../../shared/types'
import { addFact, addSummary, factsFor, recentTurns, story } from './memory'
import { mesaOf, saveMesa } from './state'
import type { NarratorRequest, Provider } from './provider'

export const MAX_CALLS = 8

const RULES = `Você é o narrador de uma campanha de RPG de mesa jogada por texto, de forma assíncrona: um jogador por vez manda a ação do personagem dele.

Regras:
- Você nunca faz conta nem inventa número. Testes, ataques, dano, cura, condições, itens e XP passam pelas ferramentas; use o resultado que elas devolvem.
- Peça teste só quando houver risco ou incerteza. Escolha a DT pelas dificuldades do sistema.
- Se uma ferramenta devolver erro, corrija os argumentos e tente de novo uma vez. Se errar de novo, narre sem efeito mecânico.
- Registre com registrar_fato o que precisa ser lembrado depois: atitudes de NPCs, promessas, dívidas, segredos revelados, lugares descobertos.
- Quando a cena acabar (o grupo sai do lugar, o objetivo foi cumprido ou falhou), chame encerrar_cena com o resumo e a próxima cena.
- Em combate, quando a vez for de um NPC, decida o que ele faz e resolva com as ferramentas.
- Nunca decida o que os personagens dos jogadores fazem, falam ou sentem além da ação que o jogador mandou.
- Depois das ferramentas, escreva a narração em português, em segunda pessoa para o jogador da vez, com até 150 palavras, e termine com a cena aberta para o próximo jogador.
- Respeite o tom e os limites de conteúdo da campanha.`

const STORY_RULES = `Você mantém "a história até aqui" de uma campanha de RPG. Reescreva o texto juntando a história anterior e o resumo da cena que acabou. Português, terceira pessoa, até 300 palavras, só fatos que importam para o futuro: quem, onde, o que mudou, o que ficou pendente. Responda só com o texto novo.`

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object' as const, properties, required })
const s = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'integer', description })
const check = { skill: s('Perícia, ex.: Percepção'), attribute: s('Atributo, se não houver perícia'), dt: s('DT: número ou nome da dificuldade (Fácil, Padrão, Difícil...)'), bonus: s('Dado de bônus, ex.: d4 (só sistemas de pool)'), modifier: n('Modificador (sistemas d20)'), advantage: { type: 'string', enum: ['adv', 'dis'] } }

export const TOOLS: Anthropic.Tool[] = [
  { name: 'teste', description: 'Teste de perícia ou atributo de um personagem. O servidor rola os dados.', input_schema: obj({ character: s('Nome do personagem'), ...check }, ['character']) },
  { name: 'ataque', description: 'Ataque em combate: rola o teste do atacante contra a DT e, se acertar, rola e aplica o dano com armadura.', input_schema: obj({ attacker: s('Combatente que ataca'), target: s('Combatente alvo'), ...check, damage: s('Dano, ex.: 2d6 ou d8+1; sem ele usa o dano da criatura') }, ['attacker', 'target', 'dt']) },
  { name: 'dano', description: 'Dano direto (queda, armadilha, veneno). Em combate desconta a armadura do combatente; fora de combate tira PV da ficha.', input_schema: obj({ target: s('Nome'), amount: n('Quanto') }, ['target', 'amount']) },
  { name: 'cura', description: 'Cura PV, até o máximo.', input_schema: obj({ target: s('Nome'), amount: n('Quanto') }, ['target', 'amount']) },
  { name: 'condicao', description: 'Liga ou desliga uma condição de um combatente (só em combate).', input_schema: obj({ target: s('Combatente'), cond: s('Condição do sistema') }, ['target', 'cond']) },
  { name: 'dar_item', description: 'Dá um item ao personagem.', input_schema: obj({ character: s('Nome'), name: s('Item'), qty: n('Quantidade, padrão 1'), notes: s('Observação') }, ['character', 'name']) },
  { name: 'tirar_item', description: 'Tira um item do personagem (gastou, perdeu, entregou).', input_schema: obj({ character: s('Nome'), name: s('Item'), qty: n('Quantidade, padrão 1') }, ['character', 'name']) },
  { name: 'dar_xp', description: 'Dá XP a um personagem.', input_schema: obj({ character: s('Nome'), amount: n('XP') }, ['character', 'amount']) },
  { name: 'iniciar_combate', description: 'Começa um combate com criaturas do bestiário. Os personagens dos jogadores entram sozinhos.', input_schema: obj({ name: s('Nome do combate'), creatures: { type: 'array', items: obj({ name: s('Criatura do bestiário'), qty: n('Quantas') }, ['name']) } }, ['creatures']) },
  { name: 'buscar_regra', description: 'Busca nos livros de regras do sistema.', input_schema: obj({ query: s('Palavras da regra') }, ['query']) },
  { name: 'registrar_fato', description: 'Guarda um fato para lembrar nas próximas cenas.', input_schema: obj({ entities: { type: 'array', items: { type: 'string' }, description: 'Nomes de quem ou do que o fato fala' }, text: s('O fato, em uma frase') }, ['entities', 'text']) },
  { name: 'encerrar_cena', description: 'Encerra a cena atual com um resumo e abre a próxima.', input_schema: obj({ summary: s('Resumo da cena que acabou'), next_title: s('Título da próxima cena'), next_text: s('Abertura da próxima cena') }, ['summary', 'next_title']) },
]

type Exec = (ctx: Ctx, a: any) => unknown
const out = (r: OpResult) => ({ ok: r.entry.text, ...(r.result !== undefined ? { result: r.result } : {}) })
const inCombat = (ctx: Ctx) => mesaOf(ctx.campaignId).encounter_id
const positive = (v: unknown) => { const x = int(v); if (x <= 0) fail('O valor precisa ser maior que zero.'); return x }
const orderNames = (cid: number) => { const chars = characters(cid); return (mesaOf(cid).config.ordem ?? []).map((id) => chars.find((c) => c.id === id)?.name).filter((x): x is string => !!x) }

function bookRules(cid: number, q: string) {
  const words = String(q ?? '').match(/[\p{L}\p{N}]+/gu) ?? []
  if (!words.length) fail('Informe o que buscar.')
  const sys = one('SELECT system_id FROM campaigns WHERE id = ?', cid).system_id
  return all(`SELECT b.title, c.heading, c.text FROM book_fts f JOIN book_chunks c ON c.id = f.rowid JOIN books b ON b.id = c.book_id
    WHERE book_fts MATCH ? AND (b.campaign_id = ? OR (b.campaign_id IS NULL AND (b.system_id IS NULL OR b.system_id = ?)))
    ORDER BY f.rank LIMIT 3`, words.map((w) => `"${w}"*`).join(' '), cid, sys)
    .map((r) => ({ livro: r.title, secao: r.heading, texto: String(r.text).slice(0, 1500) }))
}

const EXEC: Record<string, Exec> = {
  teste: (ctx, a) => out(OPS.teste(ctx, a)),
  ataque: (ctx, a) => { if (!inCombat(ctx)) fail('Não há combate.'); return out(OPS.ataque(ctx, a)) },
  dano: (ctx, a) => out(inCombat(ctx) ? dano(ctx, a) : pv(ctx, { target: a.target, amount: -positive(a.amount) })),
  cura: (ctx, a) => out(inCombat(ctx) ? cura(ctx, a) : pv(ctx, { target: a.target, amount: positive(a.amount) })),
  condicao: (ctx, a) => { if (!inCombat(ctx)) fail('Condição só vale em combate.'); return out(cond(ctx, { target: a.target, cond: a.cond })) },
  dar_item: (ctx, a) => out(OPS.dar_item(ctx, a)),
  tirar_item: (ctx, a) => out(OPS.tirar_item(ctx, a)),
  dar_xp: (ctx, a) => out(OPS.dar_xp(ctx, a)),
  iniciar_combate: (ctx, a) => {
    if (inCombat(ctx)) fail('Já há um combate em andamento.')
    const r = iniciar_combate(ctx, { name: a.name, creatures: a.creatures, characters: orderNames(ctx.campaignId) })
    saveMesa(ctx.campaignId, { encounter_id: (r.result as any).encounter_id })
    return out(r)
  },
  buscar_regra: (ctx, a) => bookRules(ctx.campaignId, a.query),
  registrar_fato: (ctx, a) => {
    const entities = Array.isArray(a.entities) ? a.entities.map(String).map((x: string) => x.trim()).filter(Boolean) : []
    const text = String(a.text ?? '').trim()
    if (!entities.length || !text) fail('Informe as entidades e o texto do fato.')
    addFact(ctx.campaignId, ctx.turnId ?? null, entities, text)
    return { ok: 'Fato registrado.' }
  },
  encerrar_cena: (ctx, a) => {
    const summary = String(a.summary ?? '').trim(), title = String(a.next_title ?? '').trim()
    if (!summary || !title) fail('Informe o resumo e o título da próxima cena.')
    const m = mesaOf(ctx.campaignId)
    addSummary(ctx.campaignId, 'scene', summary, m.scene_id, ctx.turnId ?? null)
    const ord = one('SELECT COALESCE(MAX(ord), -1) + 1 o FROM scenes WHERE campaign_id = ?', ctx.campaignId).o
    const id = Number(db.prepare('INSERT INTO scenes (campaign_id, ord, title, read_aloud) VALUES (?,?,?,?)').run(ctx.campaignId, ord, title, a.next_text ?? null).lastInsertRowid)
    saveMesa(ctx.campaignId, { scene_id: id })
    log(ctx, 'scene', `Cena encerrada. Próxima: ${title}`, { type: 'scene_end', summary, scene_id: id })
    return { ok: `Cena encerrada. Próxima: ${title}` }
  },
}

function systemText(cid: number) {
  const c = systemOf(cid)
  const attrs = (c.attributes ?? []).map((a) => a.label).join(', ')
  const skills = (c.skills ?? []).map((k) => `${k.label}${k.attribute ? ` (${c.attributes.find((a) => a.key === k.attribute)?.label ?? k.attribute})` : ''}`).join(', ')
  return [`Sistema. Rolagem: ${c.roll?.mode}. Dados: ${(c.dice ?? []).map((d) => 'd' + d).join(', ')}.`, `Atributos: ${attrs}.`, skills && `Perícias: ${skills}.`,
    `Dificuldades: ${(c.difficulties ?? []).map((d) => `${d.label} ${d.dt}`).join(', ')}.`, `Condições: ${(c.conditions ?? []).join(', ')}.`].filter(Boolean).join('\n')
}

function campaignText(cid: number) {
  const camp = one('SELECT name, description FROM campaigns WHERE id = ?', cid)
  const k = mesaOf(cid).config
  const line = (label: string, v?: string) => (v?.trim() ? `${label}: ${v.trim()}` : '')
  return [`Campanha: ${camp.name}`, line('Descrição', camp.description), line('Tom', k.tom), line('Ambientação', k.ambientacao), line('Premissa', k.premissa),
    line('Ganchos de história', k.ganchos), line('Regras da casa', k.regras_casa), line('Limites de conteúdo', k.limites)].filter(Boolean).join('\n')
}

function sheet(c: { name: string; data: any }) {
  const d = c.data ?? {}
  const kv = (o: Record<string, unknown> = {}) => Object.entries(o).map(([k, v]) => `${k} d${v}`).join(', ')
  const pvr = d.resources?.pv
  const inv = (d.inventory ?? []).map((i: any) => `${i.qty}× ${i.name}`).join(', ')
  return `- ${c.name}: PV ${pvr ? `${pvr.cur}/${pvr.max}` : '?'}; atributos ${kv(d.attributes) || '—'}; perícias ${kv(d.skills) || '—'}; inventário ${inv || 'vazio'}; XP ${d.xp ?? 0}`
}

/** Context in a fixed order (fixed rules, story, scene, recent turns, sheets, facts, action) so the prompt cache holds. */
export function buildContext(cid: number, who: string, action: string): NarratorRequest {
  const m = mesaOf(cid)
  const chars = characters(cid)
  const pcs = (m.config.ordem ?? []).map((id) => chars.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => !!c)
  const scene = m.scene_id ? one('SELECT title, read_aloud FROM scenes WHERE id = ?', m.scene_id) : undefined
  const turns = recentTurns(cid, m.config.recentes ?? 6)
  const combat = m.encounter_id ? combatants(m.encounter_id) : []
  const enc = m.encounter_id ? one('SELECT round, active_id FROM encounters WHERE id = ?', m.encounter_id) : undefined
  const seen = norm([action, ...turns.map((t) => `${t.action} ${t.narration}`), scene?.read_aloud].join(' '))
  const npcs = chars.filter((c) => c.kind === 'npc' && seen.includes(norm(c.name)))
  const facts = factsFor(cid, [...pcs.map((c) => c.name), ...combat.map((c) => c.name), ...npcs.map((c) => c.name)])
  const ctxText = [
    `Cena atual: ${scene ? `${scene.title}${scene.read_aloud ? `\n${scene.read_aloud}` : ''}` : '(sem cena)'}`,
    `Últimos turnos:\n${turns.map((t) => `[${t.who}] ${t.action ?? ''}\n${t.narration ?? ''}`).join('\n\n') || '(nenhum)'}`,
    `Personagens dos jogadores:\n${pcs.map(sheet).join('\n') || '(nenhum)'}`,
    enc && `Combate, rodada ${enc.round}:\n${combat.map((c) => `- ${c.name}${c.id === enc.active_id ? ' (vez)' : ''}: PV ${c.hp_cur}/${c.hp_max}, armadura ${c.armor}${c.conditions.length ? `, ${c.conditions.join(', ')}` : ''}`).join('\n')}`,
    npcs.length && `NPCs citados:\n${npcs.map((c) => `- ${c.name}`).join('\n')}`,
    `Fatos lembrados:\n${facts.map((f) => `- [${f.entities.join(', ')}] ${f.text}`).join('\n') || '(nenhum)'}`,
  ].filter(Boolean).join('\n\n')
  return {
    system: [
      { type: 'text', text: [RULES, systemText(cid), campaignText(cid)].join('\n\n'), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `A história até aqui:\n${story(cid) || '(a campanha está começando)'}`, cache_control: { type: 'ephemeral' } },
    ],
    tools: TOOLS,
    messages: [{ role: 'user', content: [{ type: 'text', text: ctxText }, { type: 'text', text: `Vez de ${who}. Ação: ${action}` }] }],
  }
}

const addUsage = (u: TurnUsage, r: Anthropic.Usage) => {
  u.input += r.input_tokens ?? 0; u.output += r.output_tokens ?? 0
  u.cache_read += r.cache_read_input_tokens ?? 0; u.cache_write += r.cache_creation_input_tokens ?? 0; u.calls++
}
const zero = (): TurnUsage => ({ input: 0, output: 0, cache_read: 0, cache_write: 0, calls: 0 })
const narrError = (ctx: Ctx, text: string, data: Record<string, unknown> = {}) => tx(() => log(ctx, 'system', `Erro do narrador: ${text}`, { type: 'narrador_erro', ...data }))

/** Tool-use loop. One wrong call goes back to the model to fix; on the second, tools lock for the rest of the turn. */
export async function narrate(ctx: Ctx & { turnId: number }, req: NarratorRequest, provider: Provider) {
  const usage = zero()
  const messages = [...req.messages]
  let errors = 0, narration = '', sceneClosed = false, combatStarted = false
  for (let i = 0; i < MAX_CALLS; i++) {
    const r = await provider({ ...req, messages })
    addUsage(usage, r.usage)
    messages.push({ role: 'assistant', content: r.content })
    narration = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
    const uses = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    if (r.stop_reason === 'refusal') { narrError(ctx, 'o modelo recusou a ação.'); break }
    if (r.stop_reason !== 'tool_use' || !uses.length) break
    if (i === MAX_CALLS - 1) { narration = ''; narrError(ctx, `passou de ${MAX_CALLS} chamadas sem narrar.`); break }
    const results: Anthropic.ToolResultBlockParam[] = uses.map((u) => {
      if (errors >= 2) return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Ferramentas travadas neste turno. Narre sem efeito mecânico.' }
      try {
        const exec = EXEC[u.name]
        if (!exec) fail(`Ferramenta desconhecida: ${u.name}.`)
        const res = tx(() => exec({ ...ctx, encounterId: mesaOf(ctx.campaignId).encounter_id }, u.input ?? {}))
        if (u.name === 'encerrar_cena') sceneClosed = true
        if (u.name === 'iniciar_combate') combatStarted = true
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(res) }
      } catch (e) {
        const msg = (e as Error).message
        errors++
        narrError(ctx, msg, { tool: u.name, input: u.input })
        return { type: 'tool_result', tool_use_id: u.id, is_error: true, content: errors >= 2 ? `Erro: ${msg} Não chame mais ferramentas: narre sem efeito mecânico.` : `Erro: ${msg} Corrija os argumentos e tente de novo uma vez.` }
      }
    })
    messages.push({ role: 'user', content: results })
  }
  return { narration, usage, sceneClosed, combatStarted }
}

/** Cheap call, no tools: folds the last scene summary into "a história até aqui". */
export async function rewriteStory(cid: number, provider: Provider, turnId: number | null = null): Promise<TurnUsage> {
  const usage = zero()
  const last = one("SELECT text FROM summaries WHERE campaign_id = ? AND kind = 'scene' ORDER BY id DESC LIMIT 1", cid)?.text ?? ''
  const r = await provider({ system: [{ type: 'text', text: STORY_RULES }], tools: [], messages: [{ role: 'user', content: `História até aqui:\n${story(cid) || '(vazia)'}\n\nCena que acabou:\n${last}` }] })
  addUsage(usage, r.usage)
  const text = r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
  if (text) addSummary(cid, 'story', text, null, turnId)
  return usage
}
