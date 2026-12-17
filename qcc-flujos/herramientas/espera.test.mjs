import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cubierto, esperaDe, colgadosDe } from './espera.mjs'

const T = (m, s = 0) => `2026-12-16T02:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.000Z`
const pregunta = (id, t) => ({ type: 'assistant', timestamp: t, message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: {} }] } })
const respuesta = (id, t, extra = {}) => ({ type: 'user', timestamp: t, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...extra }] } })

test('cubierto une superpuestos y recorta a la ventana', () => {
  assert.equal(cubierto([[0, 10], [5, 15], [20, 30]], 0, 100), 25)
  assert.equal(cubierto([[0, 10], [2, 4]], 0, 100), 10)
  assert.equal(cubierto([[-10, 10]], 0, 5), 5)
  assert.equal(cubierto([], 0, 5), 0)
})

test('esperaDe suma cada pregunta hasta su respuesta y no cuenta dos veces las paralelas', () => {
  const ev = [pregunta('a', T(3)), pregunta('b', T(4)), respuesta('a', T(6)), respuesta('b', T(8)), pregunta('c', T(10)), respuesta('c', T(11, 30))]
  const r = esperaDe(ev, T(0), T(20))
  assert.equal(r.espera, 6.5)
  assert.equal(r.preguntas, 3)
  assert.equal(r.sinRespuesta, 0)
})

test('esperaDe recorta a la corrida, cuenta la rechazada y la sin respuesta hasta el siguiente evento', () => {
  assert.equal(esperaDe([pregunta('a', T(1)), respuesta('a', T(5))], T(3), T(20)).espera, 2)
  assert.equal(esperaDe([pregunta('a', T(1)), respuesta('a', T(4), { is_error: true })], T(0), T(20)).espera, 3)
  const sin = esperaDe([pregunta('a', T(1)), { type: 'system', timestamp: T(2) }], T(0), T(20))
  assert.equal(sin.sinRespuesta, 1)
  assert.equal(sin.espera, 1)
})

test('esperaDe sin respuesta corre hasta el final si no hay evento posterior', () => {
  const r = esperaDe([pregunta('a', T(1))], T(0), T(20))
  assert.equal(r.sinRespuesta, 1)
  assert.equal(r.espera, 19)
})

test('esperaDe ignora preguntas fuera de la ventana de la corrida', () => {
  const ev = [pregunta('a', T(1)), respuesta('a', T(5))]
  assert.equal(esperaDe(ev, T(10), T(20)).espera, 0)
})

test('esperaDe ignora eventos sin hora y respuestas duplicadas', () => {
  const ev = [pregunta('a', T(1)), { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a' }] } }, respuesta('a', T(2)), respuesta('a', T(9))]
  assert.equal(esperaDe(ev, T(0), T(20)).espera, 1)
})

test('colgadosDe suma los timeouts vencidos dentro de la corrida y devuelve 0 sin ellos', () => {
  const r = (t, s) => ({ type: 'user', timestamp: t, message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: `Command did not complete within its ${s}s timeout and was moved` }] } })
  assert.equal(colgadosDe([r(T(5), 600), r(T(10), 300), r('2026-12-16T03:00:00Z', 60)], T(0), T(30)), 15)
  assert.equal(colgadosDe([respuesta('a', T(5))], T(0), T(30)), 0)
})
