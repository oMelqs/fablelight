import { test } from 'node:test'
import assert from 'node:assert/strict'
import { norm, pickOne } from '../src/shared/text'

const l = ['Carniçal 1', 'Carniçal 10', 'Ana']
const id = (x: string) => x

test('norm tira acento e caixa', () => {
  assert.equal(norm('Carniçal ÁGIL'), 'carnical agil')
  assert.equal(norm(null), '')
})

test('pickOne: exato vence parcial, acento e caixa não importam', () => {
  assert.equal(pickOne('carnical 1', l, id, 'o alvo'), 'Carniçal 1')
  assert.equal(pickOne('an', l, id, 'o alvo'), 'Ana')
})

test('pickOne: mensagens de erro de hoje', () => {
  assert.throws(() => pickOne('carn', l, id, 'o alvo'), { message: '“carn” combina com Carniçal 1, Carniçal 10. Seja mais específico.' })
  assert.throws(() => pickOne('  ', l, id, 'o alvo'), { message: 'Informe o alvo. Opções: Carniçal 1, Carniçal 10, Ana.' })
  assert.throws(() => pickOne('zumbi', [], id, 'o item'), { message: 'Nada encontrado para “zumbi”. Opções: (nenhuma).' })
})
