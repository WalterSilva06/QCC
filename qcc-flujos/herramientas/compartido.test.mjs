import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineaParte, costoDe, costoEventos, parteDe } from './compartido.mjs'

test('lineaParte reescribe cada ventana con la parte propia y el total de la cuenta', () => {
  assert.equal(
    lineaParte('5h +28 % · sem +4 %', { five_hour: 3.3, seven_day: 0.4 }),
    '5h +3,3 % (de +28 % de la cuenta) · sem +0,4 % (de +4 % de la cuenta)',
  )
  assert.equal(
    lineaParte('5h ≈+10 % · sem ≥+20 %', { five_hour: 2, seven_day: 5 }),
    '5h ≈+2 % (de ≈+10 % de la cuenta) · sem ≥+5 % (de ≥+20 % de la cuenta)',
  )
})

test('lineaParte deja igual las ventanas s/d, sin número en parte o con parte undefined', () => {
  assert.equal(lineaParte('5h s/d · sem +4 %', { five_hour: 3.3, seven_day: 0.4 }), '5h s/d · sem +0,4 % (de +4 % de la cuenta)')
  assert.equal(lineaParte('5h +28 % · sem +4 %', { five_hour: 3.3 }), '5h +3,3 % (de +28 % de la cuenta) · sem +4 %')
  assert.equal(lineaParte('5h +28 % · sem +4 %', { five_hour: undefined, seven_day: 0.4 }), '5h +28 % · sem +0,4 % (de +4 % de la cuenta)')
  assert.equal(lineaParte('5h +28 % · sem +4 %', undefined), '5h +28 % · sem +4 %')
})

test('costoDe pondera por modelo y separa caché de 1 h; Haiku largo cambia de tarifa', () => {
  const u = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 2e6, cache_creation: { ephemeral_1h_input_tokens: 1e6 } }
  assert.equal(costoDe(u, 'claude-opus-5-5'), 4 + 5 + 8 + 0.2 + 20)
  assert.equal(costoDe(u, 'claude-sonnet-5-5'), 2 + 2.5 + 4 + 0.1 + 10)
  assert.equal(costoDe({ input_tokens: 1e6 }, 'claude-haiku-5-5'), 0.5)
  assert.equal(costoDe({ input_tokens: 5e4 }, 'claude-haiku-5-5'), 0.005)
  assert.equal(costoDe(u, 'deepseek-v4.1-flash'), 0)
})

test('costoDe cambia la tarifa de Haiku por encima de 100.000 tokens de entrada, caché incluida', () => {
  const costo = (usage) => costoDe({ input_tokens: 50_000, ...usage }, 'claude-haiku-5-5')
  const cerca = (real, esperado) => assert.ok(Math.abs(real - esperado) < 1e-12, `${real} ≠ ${esperado}`)
  cerca(costo({ cache_read_input_tokens: 50_000 }), 0.0055)
  cerca(costo({ cache_read_input_tokens: 50_001 }), 0.02750005)
  cerca(costo({ cache_creation_input_tokens: 50_000 }), 0.01125)
  cerca(costo({ cache_creation_input_tokens: 50_001 }), 0.056250625)
})

test('costoEventos filtra ventana, ids repetidos y <synthetic>', () => {
  const m = (id, t, model = 'claude-opus-5-5') => ({ type: 'assistant', timestamp: t, message: { id, model, usage: { output_tokens: 1e6 } } })
  const ev = [m('a', '2026-12-16T02:01:00Z'), m('a', '2026-12-16T02:01:01Z'), m('b', '2026-12-16T01:00:00Z'), m('c', '2026-12-16T02:02:00Z', '<synthetic>')]
  assert.equal(costoEventos(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z'), 20)
})

test('parteDe reparte el delta por costo y se cuida de totales vacíos', () => {
  assert.equal(parteDe(30, 1, 4), 7.5)
  assert.equal(parteDe(30, 5, 4), 30)
  assert.equal(parteDe(30, 1, 0), undefined)
  assert.equal(parteDe(NaN, 1, 4), undefined)
})
