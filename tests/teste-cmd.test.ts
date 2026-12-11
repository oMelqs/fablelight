import { test } from 'node:test'
import assert from 'node:assert/strict'
import { testeArgs } from '../src/web/workspace/commands'

const skills = [{ key: 'luta', label: 'Luta' }, { key: 'percepcao', label: 'Percepção' }]

test('/teste: personagem, perícia ou atributo, DT e bônus', () => {
  assert.deepEqual(testeArgs('ana luta', skills), { character: 'ana', skill: 'luta' })
  assert.deepEqual(testeArgs('Ana Lúcia percepcao dt muito dificil +d4 +d6', skills),
    { character: 'Ana Lúcia', skill: 'percepcao', dt: 'muito dificil', bonus: ['d4', 'd6'] })
  assert.deepEqual(testeArgs('ana mente dt 10', skills), { character: 'ana', attribute: 'mente', dt: '10' })
  assert.deepEqual(testeArgs('ana for +3 dt 15', []), { character: 'ana', attribute: 'for', modifier: 3, dt: '15' })
  assert.throws(() => testeArgs('ana', skills), /Ex\.: \/teste ana luta dt 10 \+d4/)
})
