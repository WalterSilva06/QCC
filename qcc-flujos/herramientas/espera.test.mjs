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

test('colgadosDe cuenta el aviso al principio de una línea y no el texto citado', () => {
  const aviso = 'Command did not complete within its 60s timeout and was moved to the background'
  const con = (content) => colgadosDe([respuesta('a', T(5), { content })], T(0), T(30))
  assert.equal(con(`salida parcial\n${aviso}`), 1)
  assert.equal(con([{ type: 'text', text: 'salida parcial' }, { type: 'text', text: aviso }]), 1)
  for (const citado of [`- el informe dice: ${aviso}`, `12\t${aviso}`, `a.mjs:3:  '${aviso}'`, 'did not complete within its 60s timeout']) {
    assert.equal(con(citado), 0, citado)
    assert.equal(con([{ type: 'text', text: citado }]), 0, citado)
  }
  assert.equal(con([{ type: 'image', source: {} }]), 0)
  assert.equal(con(undefined), 0)
})

test('cubierto une contiguos, descarta invertidos y NaN y ordena desordenados', () => {
  assert.equal(cubierto([[0, 10], [10, 20]], 0, 100), 20)
  assert.equal(cubierto([[10, 0]], 0, 100), 0)
  assert.equal(cubierto([[NaN, 5]], 0, 100), 0)
  assert.equal(cubierto([[NaN, 10], [0, NaN], [30, 40]], 0, 100), 10)
  assert.equal(cubierto([[20, 30], [0, 10]], 0, 100), 20)
})

test('esperaDe sin eventos da todo en cero', () => {
  assert.deepEqual(esperaDe([]), { espera: 0, preguntas: 0, sinRespuesta: 0 })
})

test('esperaDe con respuesta anterior a la pregunta suma 0', () => {
  const r = esperaDe([pregunta('a', T(10)), respuesta('a', T(5))], T(0), T(20))
  assert.deepEqual(r, { espera: 0, preguntas: 1, sinRespuesta: 0 })
})

test('esperaDe con un id de pregunta repetido cuenta la primera', () => {
  const r = esperaDe([pregunta('a', T(0)), pregunta('a', T(5)), respuesta('a', T(10))], T(0), T(20))
  assert.deepEqual(r, { espera: 10, preguntas: 1, sinRespuesta: 0 })
})

test('colgadosDe sin eventos da 0', () => {
  assert.equal(colgadosDe([], T(0), T(30)), 0)
})

test('colgadosDe ignora eventos sin hora', () => {
  const aviso = 'Command did not complete within its 60s timeout'
  const sinHora = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: aviso }] } }
  assert.equal(colgadosDe([sinHora], T(0), T(30)), 0)
})

test('colgadosDe incluye los bordes exactos de la ventana', () => {
  const aviso = (t) => respuesta('a', t, { content: 'Command did not complete within its 60s timeout' })
  assert.equal(colgadosDe([aviso(T(0)), aviso(T(30))], T(0), T(30)), 2)
})

test('colgadosDe suma varios tool_result de un mismo evento', () => {
  const bloque = (s) => ({ type: 'tool_result', tool_use_id: 'x', content: `Command did not complete within its ${s}s timeout` })
  const ev = { type: 'user', timestamp: T(5), message: { content: [bloque(30), bloque(90)] } }
  assert.equal(colgadosDe([ev], T(0), T(30)), 2)
})

test('esperaDe tolera bloques nulos o raros en el content', () => {
  const ev = [pregunta('a', T(3)), respuesta('a', T(7))]
  const sucio = (e) => ({ ...e, message: { content: [null, 7, ...e.message.content] } })
  const r = esperaDe([sucio(ev[0]), sucio(ev[1])], T(0), T(20))
  assert.deepEqual(r, esperaDe(ev, T(0), T(20)))
})

test('colgadosDe tolera bloques nulos, content raro y elementos sin texto', () => {
  const ev = {
    type: 'user',
    timestamp: T(5),
    message: {
      content: [
        null,
        { type: 'tool_result', tool_use_id: 'x', content: {} },
        { type: 'tool_result', tool_use_id: 'y', content: [null, { text: 7 }] },
        { type: 'tool_result', tool_use_id: 'z', content: 'Command did not complete within its 120s timeout' },
      ],
    },
  }
  assert.equal(colgadosDe([ev], T(0), T(30)), 2)
})
