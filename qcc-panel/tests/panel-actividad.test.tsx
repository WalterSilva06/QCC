import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import {
  AHORA,
  MEDIDA,
  PANE,
  colorDe,
  coloresDe,
  esperar,
  glifoDe,
  glifosDe,
  motorControlado,
  motorMide,
  motorUsa,
  paso,
} from './comun'

describe('actividad en el panel', () => {
  function preparar(on: On, modelo = 'claude-opus-5-5') {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))

    return motorControlado(on, modelo)
  }

  test('una petición en curso pinta el glifo de actividad de su fila en ● success y, al terminar, en ○ subtle', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ○')
    // La cabecera del panel sigue a la fila más activa.
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ●')
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrir()
    await enCurso
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    expect(await glifoDe(ui, 'Opus 5.5 high')).toBe(' ○')
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')
    await ui.unmount()
  })

  test('la primera petición, aún sin fila, ya pone la cabecera en curso', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrir()
    await enCurso
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')

    const abrirLow = motor.detener('principal')
    const enCursoLow = paso($, 'claude-opus-5-5', 'low')
    await esperar()
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel● trabajando')

    abrirLow()
    await enCursoLow
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel○ en reposo')
    await ui.unmount()
  })

  test('el principal pide herramienta mientras un subagente sigue en curso: el glifo de actividad único va en ● success y luego en ◐ warning', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrirSub = motor.detener('agente-1')
    const sub = paso($, 'claude-opus-5-5', 'high', 'agente-1')
    await esperar()
    motor.pidenHerramienta.add('principal')
    await paso($, 'claude-opus-5-5', 'high')

    // Una sola fila unida con un solo glifo de actividad: el principal espera pero el subagente va en vuelo, y activo gana.
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['success'])
    expect(await glifosDe(ui, 'Opus 5.5 high')).toEqual([' ●'])

    // Al terminar el subagente el principal sigue esperando su herramienta (hasta turn.complete o una nueva petición).
    abrirSub()
    await sub
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['warning'])
    expect(await glifosDe(ui, 'Opus 5.5 high')).toEqual([' ◐'])
    expect((await ui.find({ type: 'Box', key: 'cabecera-panel' }))?.text).toBe('◆ QCC · panel◐ esperando')
    await ui.unmount()
  })

  test('el principal pide herramienta sin ningún subagente: warning; nueva petición success; sin herramienta subtle', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    motor.pidenHerramienta.add('principal')
    await paso($, 'claude-opus-5-5', 'high')
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('warning')

    motor.pidenHerramienta.delete('principal')
    const abrir = motor.detener('principal')
    const siguiente = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    abrir()
    await siguiente
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })

  test('en línea: el glifo de estado va al principio, en ○ subtle en reposo, ● success en vuelo y ◐ warning al pedir herramienta', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
    const linea = () => ui.find({ type: 'Text', text: /^[●◐○] ctx / })
    const colorDelGlifo = async (glifo: string) =>
      (await ui.findAll({})).find(n => n.type === 'Text' && n.text === glifo)?.props.color

    expect((await linea())?.text).toMatch(/^○ ctx /)
    expect(await colorDelGlifo('○')).toBe('subtle')

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect((await linea())?.text).toMatch(/^● ctx /)
    expect(await colorDelGlifo('●')).toBe('success')

    abrir()
    await enCurso
    expect((await linea())?.text).toMatch(/^○ ctx /)
    expect(await colorDelGlifo('○')).toBe('subtle')

    motor.pidenHerramienta.add('principal')
    await paso($, 'claude-opus-5-5', 'high')
    expect((await linea())?.text).toMatch(/^◐ ctx /)
    expect(await colorDelGlifo('◐')).toBe('warning')

    motor.pidenHerramienta.delete('principal')
    const abrir2 = motor.detener('principal')
    const siguiente = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect((await linea())?.text).toMatch(/^● ctx /)
    expect(await colorDelGlifo('●')).toBe('success')

    abrir2()
    await siguiente
    expect((await linea())?.text).toMatch(/^○ ctx /)
    expect(await colorDelGlifo('○')).toBe('subtle')
    await ui.unmount()
  })

  test('si next lanza, el error llega intacto, la fila queda gris y el panel sigue vivo', async ($, on) => {
    const motor = preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrir = motor.detener('principal')
    motor.fallan.add('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    const resultado = enCurso.then(
      () => null,
      (err: unknown) => err,
    )
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    abrir()
    const error = await resultado
    // El kit de pruebas convierte el fallo del motor de abajo en su propio error («no implementation
    // for turn.step»): el hook del panel lo deja pasar tal cual, sin envolverlo ni tragarlo.
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/turn\.step/)
    expect((error as Error).message).not.toMatch(/panel/i)
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')

    // La fila no quedó con un contador pegado: la petición siguiente vuelve a abrir y cerrar bien.
    motor.fallan.clear()
    const abrir2 = motor.detener('principal')
    const otra = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')
    abrir2()
    await otra
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })

  test('Consumo no lleva glifo de actividad; «Esta sesión» lleva uno solo con « x0» en su única fila unida', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'agente-1')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    // Inicio: «Esta sesión» con un solo glifo de actividad por fila y su « x0».
    const inicio = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(inicio.filter(t => /^ [●◐○]$/.test(t))).toHaveLength(1)
    expect(inicio.filter(t => t === ' x0')).toHaveLength(1)
    expect(await coloresDe(ui, 'Opus 5.5 high')).toEqual(['subtle'])

    // Pestaña Consumo: los ■ de la leyenda de colores van sin espacio delante, nunca un glifo de actividad de fila.
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const sem = textos.findIndex(t => t.startsWith('SEMANA '))

    expect(sem).toBeGreaterThan(-1)
    expect(textos.slice(sem).map(t => t.trimEnd())).toContain('Opus 5.5 high')
    expect(textos.slice(sem)).not.toContain(' ■')
    expect(textos.slice(sem).some(t => / [●◐○]$/.test(t))).toBe(false)
    expect(textos).not.toContain(' ■')
    expect(textos.some(t => / [●◐○]$/.test(t))).toBe(false)
    await ui.unmount()
  })

  test('session.end limpia la actividad: la fila en curso vuelve a gris', async ($, on) => {
    const motor = preparar(on)
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('success')

    await $.session.end({ reason: 'other', sessionId: 's1', resume: { id: 's1' } })
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')

    // Cuando la petición vieja termina, no deja el contador negativo ni cambia nada.
    abrir()
    await enCurso
    expect(await colorDe(ui, 'Opus 5.5 high')).toBe('subtle')
    await ui.unmount()
  })
})
