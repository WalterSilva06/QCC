import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { barra } from '../hooks/formato'
import { rutaLimites, snapshotLimites } from '../hooks/limites'
import {
  AHORA,
  FONDO_VACIO,
  MEDIDA,
  PANE,
  PANE_ANCHO,
  esperar,
  motorMide,
  motorStore,
  motorUsa,
} from './comun'

describe('límites', () => {
  /** El motor bajo el panel: `node` responde la carpeta personal; `llamadas.node` cuenta cuántas veces se pidió. */
  function motorLimites(on: On) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.id', () => ({ value: 's1' }))
    motorStore(on)
    const llamadas = { node: 0 }
    on('process.run', () => {
      llamadas.node++

      return { value: { exitCode: 0, stdout: 'C:\\Users\\x\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })

    return { llamadas }
  }

  test('cada medición escribe el snapshot de límites en la carpeta de la cuenta, sin repetirlo si no cambió', async ($, on) => {
    const { llamadas } = motorLimites(on)
    const config = { valor: 'C:\\Users\\x\\.claude-cuenta2' as string | undefined }
    on('env.get', () => ({ value: config.valor }))
    const escritos: { path: string; text: string }[] = []
    on('fs.write', (_$, e) => {
      escritos.push({ path: e.path, text: e.text })

      return { value: undefined }
    })

    await $.session.measure(MEDIDA)
    await esperar()
    expect(escritos).toHaveLength(1)
    expect(escritos[0]?.path).toBe('C:\\Users\\x\\.claude-cuenta2\\qcc-limites.json')
    expect(JSON.parse(escritos[0]?.text ?? '')).toEqual({
      t: new Date(AHORA).toISOString(),
      seven_day: { pct: 61, resetsAt: '2026-10-11T12:00:00Z' },
      five_hour: { pct: 23, resetsAt: '2026-10-09T17:10:00Z' },
    })
    // Los mismos límites en el mismo minuto: no se reescribe.
    await $.session.measure(MEDIDA)
    await esperar()
    expect(escritos).toHaveLength(1)
    // Cambió el % de 5 h: se escribe; sin CLAUDE_CONFIG_DIR va a `<home>/.claude`.
    config.valor = undefined
    await $.session.measure({ ...MEDIDA, rateLimits: [{ kind: 'five_hour', percentUsed: 24, resetsAt: '2026-10-09T17:10:00Z' }] })
    await esperar()
    expect(escritos.map(e => e.path)).toEqual(['C:\\Users\\x\\.claude-cuenta2\\qcc-limites.json', 'C:\\Users\\x\\.claude\\qcc-limites.json'])
    expect(JSON.parse(escritos[1]?.text ?? '')).toEqual({ t: new Date(AHORA).toISOString(), five_hour: { pct: 24, resetsAt: '2026-10-09T17:10:00Z' } })
    expect(llamadas.node).toBe(1)
    // Sin límites (sin suscripción o antes de la 1.ª respuesta) no se escribe nada: /impl anota «s/d».
    await $.session.measure({ ...MEDIDA, rateLimits: [] })
    await esperar()
    expect(escritos).toHaveLength(2)
  })

  test('si la medida no se puede guardar, los límites se escriben igual', async ($, on) => {
    motorLimites(on)
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude-cuenta3' }))
    const escritos: { path: string; text: string }[] = []
    on('fs.write', (_$, e) => {
      escritos.push({ path: e.path, text: e.text })

      return { value: undefined }
    })
    const fallos = { n: 0 }
    on('state.set', (_$, e, next) => {
      if (e.plugin === 'panel' && e.key === 'medida') {
        fallos.n++
        // Un hook que lanza el motor lo salta; con una versión vieja `update` rechaza.
        return { value: { isSet: false, version: 99 } }
      }

      return next(e)
    })

    const r = await $.session.measure({ ...MEDIDA, rateLimits: [{ kind: 'five_hour', percentUsed: 37, resetsAt: '2026-10-09T17:10:00Z' }] })
    await esperar()
    expect(fallos.n).toBeGreaterThan(0)
    expect(escritos).toHaveLength(1)
    expect(escritos[0]?.path).toBe('C:\\Users\\x\\.claude-cuenta3\\qcc-limites.json')
    expect(JSON.parse(escritos[0]?.text ?? '')).toMatchObject({ five_hour: { pct: 37 } })
    expect(r.changed).toEqual(['context', 'rateLimits'])
  })

  test('snapshotLimites y rutaLimites: el archivo que lee /impl, en la carpeta de la cuenta', () => {
    const t = Date.parse('2026-11-10T12:00:00.000Z')
    expect(snapshotLimites(MEDIDA.rateLimits, t)).toEqual({
      t: '2026-11-10T12:00:00.000Z',
      seven_day: { pct: 61, resetsAt: '2026-10-11T12:00:00Z' },
      five_hour: { pct: 23, resetsAt: '2026-10-09T17:10:00Z' },
    })
    // Cada ventana por separado; el límite de gasto no va; sin ninguna, null (nunca ceros).
    expect(snapshotLimites([{ kind: 'five_hour', percentUsed: 7.5 }, { kind: 'spend_limit', percentUsed: 120 }], t)).toEqual({ t: '2026-11-10T12:00:00.000Z', five_hour: { pct: 7.5, resetsAt: undefined } })
    expect(snapshotLimites([], t)).toBeNull()
    expect(snapshotLimites([{ kind: 'spend_limit', percentUsed: 3 }], t)).toBeNull()
    expect(rutaLimites('C:\\Users\\x', 'C:\\Users\\x\\.claude-cuenta1\\')).toBe('C:\\Users\\x\\.claude-cuenta1\\qcc-limites.json')
    expect(rutaLimites('C:\\Users\\x')).toBe('C:\\Users\\x\\.claude\\qcc-limites.json')
    expect(rutaLimites('/home/x/', '')).toBe('/home/x/.claude/qcc-limites.json')
    expect(rutaLimites('', '/cfg/b')).toBe('/cfg/b/qcc-limites.json')
    expect(rutaLimites('  ')).toBeNull()
  })

  test('límite vencido con otro vigente: la cifra vencida es «—» en subtle, el borde sigue al vigente y el título va en success', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-11T12:00:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const arbol = await ui.findAll({})
    const cinco = arbol.findIndex(n => n.type === 'Box' && n.key === 'limite-five_hour')
    const semana = arbol.findIndex(n => n.type === 'Box' && n.key === 'limite-seven_day')
    const filaCinco = arbol.slice(cinco + 1, semana).filter(n => n.type === 'Text')
    const filaSemana = arbol.slice(semana + 1).filter(n => n.type === 'Text')

    expect(filaCinco[0]?.text).toBe('5h    ')
    expect(filaCinco[1]?.text).toBe(barra(0, 12))
    expect(filaCinco[1]?.props.backgroundColor).toBe(FONDO_VACIO)
    expect(filaCinco.find(n => n.text === '   —')?.props.color).toBe('subtle')
    expect(filaCinco.find(n => n.text === ' ya reinició')?.props.dimColor).toBe(true)
    expect(filaCinco.some(n => (n.text ?? '').includes('100%'))).toBe(false)

    expect(filaSemana[0]?.text).toBe('sem   ')
    expect(filaSemana.find(n => n.text === ' 20%')?.props.color).toBe('success')
    expect(filaSemana.some(n => n.text === ' 1 d 21 h')).toBe(true)
    expect(arbol.find(n => n.type === 'Text' && n.text === 'LÍMITES')?.props.color).toBe('success')
    expect(arbol.find(n => n.type === 'Text' && n.text === 'reinicia en')?.props.dimColor).toBe(true)
    expect(arbol.find(n => n.type === 'Box' && n.key === 'tarjeta-limites')?.props.borderColor).toBe('success')
    await ui.unmount()
  })

  test('todos los límites vencidos: el título y el borde de LÍMITES van en subtle', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-09T14:30:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const arbol = await ui.findAll({})

    expect(arbol.find(n => n.type === 'Text' && n.text === 'LÍMITES')?.props.color).toBe('subtle')
    expect(arbol.some(n => n.type === 'Text' && n.text === 'reinicia en')).toBe(false)
    expect(arbol.find(n => n.type === 'Box' && n.key === 'tarjeta-limites')?.props.borderColor).toBe('subtle')
    expect(arbol.filter(n => n.type === 'Text' && n.text === '   —').every(n => n.props.color === 'subtle')).toBe(true)
    await ui.unmount()
  })

  test('el título de LÍMITES mide lo que la fila más larga, para que «reinicia en» quede sobre los tiempos', async ($, on) => {
    motorLimites(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const cajas = await ui.findAll({ type: 'Box' })
    const filas = cajas.filter(n => String(n.key).startsWith('limite-')).map(n => (n.text ?? '').length)

    expect(filas).toHaveLength(2)
    expect(cajas.find(n => n.key === 'limites-titulo')?.props.width).toBe(Math.max(...filas))
    await ui.unmount()
  })

  test('sin resetsAt el título no lleva «reinicia en»', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 40 },
        { kind: 'seven_day', percentUsed: 20 },
      ],
    })

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const arbol = await ui.findAll({})

    expect(arbol.find(n => n.type === 'Text' && n.text === 'LÍMITES')).toBeDefined()
    expect(arbol.some(n => n.type === 'Text' && n.text === 'reinicia en')).toBe(false)
    await ui.unmount()
  })

  test('en línea: un límite vencido muestra «—» y «(ya reinició)», y el semanal conserva su cuenta', async ($, on) => {
    motorLimites(on)
    await $.session.measure({
      ...MEDIDA,
      rateLimits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: '2026-10-09T14:00:00Z' },
        { kind: 'seven_day', percentUsed: 20, resetsAt: '2026-10-11T12:00:00Z' },
      ],
    })

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const fila = await ui.find({ type: 'Text', text: /ctx 54%/ })

    expect(fila?.text).toContain('5h — (ya reinició)')
    expect(fila?.text).not.toContain('100%')
    expect(fila?.text).toContain('sem 20% (en 1 d 21 h)')

    const arbol = await ui.findAll({})
    const guion = arbol.find(n => n.type === 'Text' && n.text === '—')

    expect(guion?.props.color).toBe('subtle')
    await ui.unmount()
  })
})
