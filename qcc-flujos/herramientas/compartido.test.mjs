import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lineaParte, costoDe, costoEventos, parteDe, mensajesDe, anexar } from './compartido.mjs'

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

test('costoDe cuenta 0 las cifras de usage que no son números', () => {
  const malos = ['9', null, 'x', {}]
  const sano = { output_tokens: 1_000_000 }
  for (const campo of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
    for (const malo of malos) {
      assert.equal(costoDe({ ...sano, [campo]: malo }, 'claude-opus-5-5'), costoDe(sano, 'claude-opus-5-5'))
    }
  }
  for (const malo of malos) {
    assert.equal(costoDe({ ...sano, cache_creation: { ephemeral_1h_input_tokens: malo } }, 'claude-opus-5-5'), costoDe(sano, 'claude-opus-5-5'))
    const esperado = costoDe({ input_tokens: 1_000_000 }, 'claude-opus-5-5')
    assert.equal(costoDe({ input_tokens: 1_000_000, output_tokens: malo }, 'claude-opus-5-5'), esperado)
  }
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
  assert.equal(parteDe(30, 0, 4), 0)
})

test('parteDe da undefined si el costo propio no es un número', () => {
  for (const propio of [undefined, null, NaN, '1']) {
    assert.strictEqual(parteDe(30, propio, 4), undefined)
  }
  assert.strictEqual(parteDe(30, 1, undefined), undefined)
  assert.strictEqual(parteDe(30, 1, NaN), undefined)
})

test('lineaParte con parte null, NaN o ventanas no numéricas deja igual el texto', () => {
  const l = '5h +12 % · sem +3 %'
  assert.equal(lineaParte(l, null), l)
  assert.equal(lineaParte(l, NaN), l)
  assert.equal(lineaParte(l, { five_hour: null, seven_day: NaN }), l)
})

test('lineaParte muestra las ventanas propias en 0', () => {
  assert.equal(
    lineaParte('5h +12 % · sem +3 %', { five_hour: 0, seven_day: 0 }),
    '5h +0 % (de +12 % de la cuenta) · sem +0 % (de +3 % de la cuenta)',
  )
})

test('mensajesDe sin eventos da una lista vacía', () => {
  assert.deepEqual(mensajesDe([], '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z'), [])
})

test('mensajesDe incluye los timestamps en los límites de la ventana', () => {
  const m = (id, t) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { output_tokens: 1 } } })
  const ev = [
    m('a', '2026-12-16T02:00:00Z'),
    m('b', '2026-12-16T02:10:00Z'),
    m('c', '2026-12-16T01:59:59Z'),
    m('d', '2026-12-16T02:10:01Z'),
  ]
  assert.deepEqual(mensajesDe(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z').map((x) => x.id), ['a', 'b'])
})

test('mensajesDe descarta eventos que no son del asistente con usage, mensaje y hora', () => {
  const base = { type: 'assistant', timestamp: '2026-12-16T02:05:00Z', message: { id: 'a', model: 'claude-opus-5-5', usage: { output_tokens: 1 } } }
  const ev = [
    { ...base, type: 'user' },
    { ...base, message: { id: 'b', model: 'claude-opus-5-5' } },
    { type: 'assistant', timestamp: '2026-12-16T02:05:00Z' },
    { type: 'assistant', message: { id: 'c', model: 'claude-opus-5-5', usage: { output_tokens: 1 } } },
  ]
  assert.deepEqual(mensajesDe(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z'), [])
})

test('mensajesDe conserva el primer usage de un id repetido', () => {
  const m = (usage) => ({ type: 'assistant', timestamp: '2026-12-16T02:05:00Z', message: { id: 'a', model: 'claude-opus-5-5', usage } })
  const ev = [m({ output_tokens: 1 }), m({ output_tokens: 2 })]
  assert.deepEqual(mensajesDe(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z').map((x) => x.usage), [{ output_tokens: 1 }])
})

test('mensajesDe y costoEventos cuentan cada mensaje sin id', () => {
  const modelo = 'claude-opus-5-5'
  const m = (n, extra = {}) => ({ type: 'assistant', timestamp: '2026-12-16T02:05:00Z', message: { ...extra, model: modelo, usage: { output_tokens: n } } })
  const ev = [m(1), m(2), m(3, { id: null }), m(4, { id: 'a' }), m(5, { id: 'a' })]
  assert.deepEqual(mensajesDe(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z').map((x) => x.usage.output_tokens), [1, 2, 3, 4])
  assert.ok(Math.abs(costoEventos(ev, '2026-12-16T02:00:00Z', '2026-12-16T02:10:00Z') - costoDe({ output_tokens: 10 }, modelo)) < 1e-12)
})

test('costoDe sin modelo o con usage vacío da 0, y costoEventos sin eventos da 0', () => {
  assert.equal(costoDe(), 0)
  assert.equal(costoDe({}, 'claude-opus-5-6'), 0)
  assert.equal(costoEventos([]), 0)
})

test('anexar separa la fila nueva con un salto solo si la última no termina en salto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compartido-anexar-'))
  try {
    const ausente = path.join(dir, 'ausente.jsonl')
    anexar(ausente, 'b\n')
    assert.equal(fs.readFileSync(ausente, 'utf8'), 'b\n')

    const vacio = path.join(dir, 'vacio.jsonl')
    fs.writeFileSync(vacio, '')
    anexar(vacio, 'b\n')
    assert.equal(fs.readFileSync(vacio, 'utf8'), 'b\n')

    const conSalto = path.join(dir, 'con-salto.jsonl')
    fs.writeFileSync(conSalto, 'a\n')
    anexar(conSalto, 'b\n')
    assert.equal(fs.readFileSync(conSalto, 'utf8'), 'a\nb\n')

    const sinSalto = path.join(dir, 'sin-salto.jsonl')
    fs.writeFileSync(sinSalto, '{"v":1')
    anexar(sinSalto, 'b\n')
    assert.equal(fs.readFileSync(sinSalto, 'utf8'), '{"v":1\nb\n')

    const carpeta = path.join(dir, 'carpeta')
    fs.mkdirSync(carpeta)
    assert.throws(() => anexar(carpeta, 'b\n'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
