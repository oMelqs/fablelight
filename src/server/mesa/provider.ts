import Anthropic from '@anthropic-ai/sdk'

export interface NarratorRequest { system: Anthropic.TextBlockParam[]; tools: Anthropic.Tool[]; messages: Anthropic.MessageParam[] }
export type NarratorReply = Pick<Anthropic.Message, 'content' | 'stop_reason' | 'usage'>
/** The only door to a model. Swap it to change provider. */
export type Provider = (req: NarratorRequest) => Promise<NarratorReply>

export const MODEL = process.env.FABLELIGHT_MODELO || 'claude-haiku-5-5'

/** Request body: cheap model, low effort, automatic cache breakpoint on the growing messages
 *  (the context builder already marks the fixed system block and the story block). */
export function anthropicRequest(req: NarratorRequest): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: MODEL, max_tokens: 16000, output_config: { effort: 'low' }, cache_control: { type: 'ephemeral' },
    system: req.system, messages: req.messages, ...(req.tools.length ? { tools: req.tools } : {}),
  }
}

let client: Anthropic | undefined
/** Reads ANTHROPIC_API_KEY or the `ant auth login` profile. */
export const anthropicProvider: Provider = (req) => (client ??= new Anthropic()).messages.create(anthropicRequest(req))

const usage0 = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } as Anthropic.Usage
let n = 0
export const reply = {
  tools: (calls: [string, unknown][]): NarratorReply => ({
    stop_reason: 'tool_use', usage: { ...usage0 },
    content: calls.map(([name, input]) => ({ type: 'tool_use', id: `falso_${++n}`, name, input }) as Anthropic.ToolUseBlock),
  }),
  tool: (name: string, input: unknown): NarratorReply => reply.tools([[name, input]]),
  text: (text: string): NarratorReply => ({ stop_reason: 'end_turn', usage: { ...usage0 }, content: [{ type: 'text', text, citations: null } as Anthropic.TextBlock] }),
}

/** Scripted narrator for tests: a list of replies in order, or a (maybe async) function of the request. */
export function fakeProvider(script: NarratorReply[] | ((req: NarratorRequest, i: number) => NarratorReply | Promise<NarratorReply>)) {
  const calls: NarratorRequest[] = []
  const p = async (req: NarratorRequest): Promise<NarratorReply> => {
    calls.push(structuredClone(req))
    if (typeof script === 'function') return script(req, calls.length - 1)
    const r = script[calls.length - 1]
    if (!r) throw new Error('Roteiro do narrador falso acabou.')
    return r
  }
  return Object.assign(p, { calls })
}

const textOf = (c: Anthropic.MessageParam['content']) => typeof c === 'string' ? c : c.map((b) => (b.type === 'text' ? b.text : '')).join('\n')

/** Local narrator for manual and visual tests (FABLELIGHT_NARRADOR=falso). Lines "!tool {json}" in the action become tool calls. */
export const echoProvider: Provider = async (req) => {
  const last = req.messages[req.messages.length - 1]
  if (req.messages.length > 1 && Array.isArray(last.content)) {
    const results = last.content.flatMap((b) => {
      if (b.type !== 'tool_result' || typeof b.content !== 'string' || !b.content) return []
      if (b.is_error) return [`Erro: ${b.content}`]
      try {
        const j = JSON.parse(b.content)
        if (Array.isArray(j)) return [`${j.length} trecho(s) encontrados`]
        if (typeof j?.ok === 'string') return [j.ok]
      } catch { /* texto puro */ }
      return [b.content]
    })
    return reply.text(`(narrador falso) ${results.join(' · ')}`)
  }
  const action = textOf(req.messages[0].content).split('Ação: ').pop() ?? ''
  const calls = [...action.matchAll(/^!(\w+)\s*(.*)$/gm)].map(([, name, json]) => {
    try { return [name, JSON.parse(json || '{}')] as [string, unknown] } catch { return [name, {}] as [string, unknown] }
  })
  return calls.length ? reply.tools(calls) : reply.text(`(narrador falso) Você fez: ${action.trim()}`)
}

let current: Provider = process.env.FABLELIGHT_NARRADOR === 'falso' ? echoProvider : anthropicProvider
export const getProvider = () => current
export const setProvider = (p: Provider) => { current = p }
