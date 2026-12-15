import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anthropicRequest, echoProvider, fakeProvider, reply, MODEL } from '../src/server/mesa/provider'
import type { NarratorRequest } from '../src/server/mesa/provider'

const req = (action: string, extra: NarratorRequest['messages'] = []): NarratorRequest => ({
  system: [{ type: 'text', text: 'fixo', cache_control: { type: 'ephemeral' } }],
  tools: [{ name: 'teste', description: 'd', input_schema: { type: 'object', properties: {} } }],
  messages: [{ role: 'user', content: [{ type: 'text', text: 'contexto' }, { type: 'text', text: `Vez de Ana. Ação: ${action}` }] }, ...extra],
})

test('anthropicRequest usa Haiku 5.5, esforço baixo e cache automático', () => {
  const r = anthropicRequest(req('olhar'))
  assert.equal(MODEL, 'claude-haiku-5-5')
  assert.equal(r.model, 'claude-haiku-5-5')
  assert.deepEqual(r.cache_control, { type: 'ephemeral' })
  assert.deepEqual(r.output_config, { effort: 'low' })
  assert.equal(r.tools?.length, 1)
  assert.equal('tools' in anthropicRequest({ ...req('x'), tools: [] }), false)
})

test('fakeProvider devolve o roteiro em ordem, guarda as chamadas e avisa quando acaba', async () => {
  const p = fakeProvider([reply.tool('teste', { character: 'Ana' }), reply.text('fim')])
  const a = await p(req('x'))
  assert.equal(a.stop_reason, 'tool_use')
  assert.deepEqual((a.content[0] as any).input, { character: 'Ana' })
  assert.equal(((await p(req('y'))).content[0] as any).text, 'fim')
  assert.equal(p.calls.length, 2)
  await assert.rejects(p(req('z')), /acabou/)
})

test('fakeProvider aceita função síncrona ou assíncrona', async () => {
  const p = fakeProvider(async (_r, i) => reply.text(`n${i}`))
  assert.equal(((await p(req('x'))).content[0] as any).text, 'n0')
})

test('echoProvider transforma linhas "!ferramenta {json}" em chamadas', async () => {
  const r = await echoProvider(req('Ataco o carniçal\n!ataque {"attacker":"Ana","target":"Carniçal","dt":7}\n!registrar_fato {"entities":["Ana"],"text":"lutou"}'))
  assert.equal(r.stop_reason, 'tool_use')
  assert.deepEqual(r.content.map((b: any) => [b.type, b.name]), [['tool_use', 'ataque'], ['tool_use', 'registrar_fato']])
  assert.deepEqual((r.content[0] as any).input, { attacker: 'Ana', target: 'Carniçal', dt: 7 })
})

test('echoProvider narra a ação quando não há ferramenta e resume os resultados depois delas', async () => {
  const plain = await echoProvider(req('Abro a porta'))
  assert.equal(plain.stop_reason, 'end_turn')
  assert.match((plain.content[0] as any).text, /narrador falso.*Abro a porta/)
  const after = await echoProvider(req('x', [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'teste', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"ok":"Teste de Luta: 9"}' }] },
  ]))
  assert.match((after.content[0] as any).text, /Teste de Luta: 9/)
  assert.doesNotMatch((after.content[0] as any).text, /\{/)
  const bad = await echoProvider(req('x', [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'teste', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'sem alvo', is_error: true }] },
  ]))
  assert.match((bad.content[0] as any).text, /Erro: sem alvo/)
})

test('echoProvider com JSON quebrado devolve a chamada com input vazio (o motor recusa)', async () => {
  const r = await echoProvider(req('!teste {quebrado'))
  assert.deepEqual((r.content[0] as any).input, {})
})
