import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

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
