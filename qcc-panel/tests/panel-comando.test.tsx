import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { ordenConPeriodo } from '../hooks/formato'
import { AHORA, PANE, esperar, motorMide, motorStore, motorUsa } from './comun'

describe('/panel con pestaña', () => {
  const agenteOpencode = {
    id: 'ses_1',
    titulo: 'Arreglo',
    modelo: 'DeepSeek 4.1',
    esfuerzo: 'medium',
    desde: AHORA,
    estado: 'corriendo' as const,
    salida: 0,
    total: 0,
  }

  function preparar(on: On, inicial: Record<string, unknown> = {}, abrir: () => { isPlaced: boolean } = () => ({ isPlaced: true })) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.id', () => ({ value: 's1' }))
    const guardados = motorStore(on, inicial)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: abrir() }
    })

    return { guardados, abiertos }
  }

  test('/panel « Consumo » abre el panel en Consumo y lo guarda', async ($, on) => {
    const { guardados, abiertos } = preparar(on)

    const r = await $.command.run({ command: 'panel', args: ' Consumo ' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const boton = await ui.find({ type: 'Button', key: 'pestana-consumo' })
    expect(boton?.props.variant).toBe('primary')
    const inicio = await ui.find({ type: 'Button', key: 'pestana-inicio' })
    expect(inicio?.props.variant).toBeUndefined()
    await ui.unmount()
  })

  test('/panel flujos y /panel inicio eligen su pestaña y la guardan', async ($, on) => {
    const { guardados } = preparar(on)

    const flujos = await $.command.run({ command: 'panel', args: 'flujos' })
    expect(flujos.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
    await esperar()

    const inicio = await $.command.run({ command: 'panel', args: 'inicio' })
    expect(inicio.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('inicio')
  })

  test('/panel sin argumento conserva la pestaña guardada', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:pestana': 'consumo' })

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
  })

  test('/panel consumo con la terminal angosta elige la pestaña y pide ensanchar', async ($, on) => {
    const { guardados } = preparar(on, {}, () => ({ isPlaced: false }))

    const r = await $.command.run({ command: 'panel', args: 'consumo' })
    expect(r.text).toBe('Panel de uso: ensancha la terminal para verlo.')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    await esperar()
  })

  test('/panel consumo no cambia la pestaña si abrir falla', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:pestana': 'flujos' }, () => {
      throw new Error('sin panel')
    })

    const r = await $.command.run({ command: 'panel', args: 'consumo' })
    expect(r.text).toBe('No se pudo abrir el panel de uso. Vuelve a escribir /panel.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
  })

  test('ordenConPeriodo: acepta consumo o flujos con un periodo válido y nada más', () => {
    expect(ordenConPeriodo('consumo mes')).toEqual({ pestana: 'consumo', periodo: 'mes' })
    expect(ordenConPeriodo('  FLUJOS   AÑO ')).toEqual({ pestana: 'flujos', periodo: 'anio' })
    expect(ordenConPeriodo('flujos anio')).toEqual({ pestana: 'flujos', periodo: 'anio' })
    expect(ordenConPeriodo('consumo hoy')).toEqual({ pestana: 'consumo', periodo: 'hoy' })
    expect(ordenConPeriodo('consumo semana')).toEqual({ pestana: 'consumo', periodo: 'semana' })
    expect(ordenConPeriodo('consumo todo')).toEqual({ pestana: 'consumo', periodo: 'todo' })
    expect(ordenConPeriodo('inicio mes')).toBeNull()
    expect(ordenConPeriodo('agentes mes')).toBeNull()
    expect(ordenConPeriodo('consumo ayer')).toBeNull()
    expect(ordenConPeriodo('consumo')).toBeNull()
    expect(ordenConPeriodo('consumo mes extra')).toBeNull()
    expect(ordenConPeriodo('carpeta mes')).toBeNull()
  })

  test('/panel consumo mes abre Consumo en Mes y guarda el periodo', async ($, on) => {
    const { guardados } = preparar(on)

    const r = await $.command.run({ command: 'panel', args: 'consumo mes' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('consumo')
    expect(guardados.get('prefs:periodo')).toBe('mes')
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Button', key: 'pestana-consumo' }))?.props.variant).toBe('primary')
    expect((await ui.find({ type: 'Button', key: 'periodo-mes' }))?.props.variant).toBe('primary')
    expect((await ui.find({ type: 'Button', key: 'periodo-semana' }))?.props.variant).toBeUndefined()
    await ui.unmount()
  })

  test('/panel flujos año abre Flujos en Año', async ($, on) => {
    const primero = preparar(on)
    const r = await $.command.run({ command: 'panel', args: 'flujos año' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(primero.guardados.get('prefs:pestana')).toBe('flujos')
    expect(primero.guardados.get('prefs:periodo')).toBe('anio')
    await esperar()

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Button', key: 'pestana-flujos' }))?.props.variant).toBe('primary')
    expect((await ui.find({ type: 'Button', key: 'periodo-anio' }))?.props.variant).toBe('primary')
    await ui.unmount()
  })

  test('/panel flujos anio abre Flujos en Año', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:periodo': 'semana' })

    const r = await $.command.run({ command: 'panel', args: 'flujos anio' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
    expect(guardados.get('prefs:periodo')).toBe('anio')
    await esperar()
  })

  test('/panel consumo ayer e /panel inicio mes avisan y no cambian pestaña ni periodo', async ($, on) => {
    const { guardados, abiertos } = preparar(on, { 'prefs:pestana': 'flujos', 'prefs:periodo': 'semana' })
    const aviso = (args: string) =>
      `No conozco «${args}». Usa /panel, /panel inicio, /panel consumo, /panel flujos, /panel agentes, /panel carpeta o /panel recuperar. Consumo y flujos aceptan un periodo: hoy, semana, mes, año o todo.`

    expect((await $.command.run({ command: 'panel', args: 'consumo ayer' })).text).toBe(aviso('consumo ayer'))
    expect((await $.command.run({ command: 'panel', args: 'inicio mes' })).text).toBe(aviso('inicio mes'))
    expect(abiertos).toEqual([])
    expect(guardados.get('prefs:pestana')).toBe('flujos')
    expect(guardados.get('prefs:periodo')).toBe('semana')
  })

  test('/panel consumo conserva el periodo guardado', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:periodo': 'mes' })

    const r = await $.command.run({ command: 'panel', args: 'consumo' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(guardados.get('prefs:periodo')).toBe('mes')
    await esperar()
  })

  test('/panel consumo mes no cambia el periodo guardado si abrir falla', async ($, on) => {
    const { guardados } = preparar(on, { 'prefs:pestana': 'flujos', 'prefs:periodo': 'semana' }, () => {
      throw new Error('sin panel')
    })

    const r = await $.command.run({ command: 'panel', args: 'consumo mes' })
    expect(r.text).toBe('No se pudo abrir el panel de uso. Vuelve a escribir /panel.')
    expect(guardados.get('prefs:pestana')).toBe('flujos')
    expect(guardados.get('prefs:periodo')).toBe('semana')
  })

  test('/panel agentes sin agentes avisa y no abre ni cambia la pestaña', async ($, on) => {
    const { guardados, abiertos } = preparar(on, { 'prefs:pestana': 'consumo' })

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Todavía no hay agentes en esta sesión: la pestaña Agentes sale con el primero.')
    expect(abiertos).toEqual([])
    expect(guardados.get('prefs:pestana')).toBe('consumo')
  })

  test('/panel agentes con un agente de Claude abre y guarda Agentes', async ($, on) => {
    const { guardados, abiertos } = preparar(on)
    on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag-1' }))
    await $.agent.spawn({ tool_use_id: 'tu-1', prompt: 'prueba', description: 'Algo', subagentType: 'impl-o:qcc-trabajador' })

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('agentes')
  })

  test('/panel agentes con solo un agente de opencode abre y guarda Agentes', async ($, on) => {
    const { guardados, abiertos } = preparar(on)
    on('state.get', (_$, e, next) =>
      e.plugin === 'panel-opencode' && e.key === 'datos'
        ? { value: { value: { registro: {}, sesion: {}, agentes: [agenteOpencode] }, version: 1 } }
        : next(e),
    )

    const r = await $.command.run({ command: 'panel', args: 'agentes' })
    expect(r.text).toBe('Panel de uso abierto.')
    expect(abiertos).toEqual(['qcc-panel'])
    expect(guardados.get('prefs:pestana')).toBe('agentes')
  })
})
