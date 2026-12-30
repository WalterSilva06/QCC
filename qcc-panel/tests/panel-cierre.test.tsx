import { describe, expect, mock, test } from 'claude-code/testing'

import {
  AHORA,
  MEDIDA,
  PANE,
  PANE_40,
  esperar,
  motorMide,
  motorResponde,
  motorStore,
  motorUsa,
  paso,
  textosDe,
} from './comun'

describe('cierre de sesión en el panel', () => {
  test('tras /clear suelta el contexto viejo y conserva los límites', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(textos).not.toContain(' 96,2k/200k')
    expect(textos).not.toContain('Memoria')
    expect(textos).not.toContain(' 48%')
    expect(textos).toContain('   —')
    expect(textos).toContain(' 200k')
    expect(textos).toContain('5h    ')
    expect(textos).toContain(' 23%')
    await ui.unmount()
  })

  test('/clear recarga los plugins una sola vez, fuera del hook', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(recargas).toEqual([])
    await reloj.advance(1_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
    await reloj.advance(5_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
  })

  test('tras /resume vacía agentes, archivos y caché, conserva los límites y relee medida y desglose', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    const pedidos: string[] = []
    motorMide(on)
    motorUsa(on, pedidos)
    motorStore(on)
    on('session.id', () => ({ value: 's1' }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    motorResponde(on, 'claude-opus-5-5')
    on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'ag-1' }))
    on('tool.call', () => ({ result: 'listo' }))
    const recargas: string[] = []
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    await $.agent.spawn({ tool_use_id: 'tu-1', prompt: 'prueba', description: 'Algo', subagentType: 'impl-o:qcc-trabajador' })
    await $.tool.call({ tool: 'Edit', file_path: 'src/a.ts', agentId: 'ag-1' })
    await paso($, 'claude-opus-5-5', 'medium')

    // El caché se ve en Inicio; el agente y el archivo, en la pestaña Agentes.
    expect((await textosDe(ui)).some(t => t.includes('caché ⏱'))).toBe(true)
    await ui.press({ key: 'pestana-agentes' })
    const agenteYArchivo = async () => {
      const arbol = await ui.findAll({})
      const i = arbol.findIndex(n => n.type === 'Box' && n.key === 'agentes')
      expect(i).toBeGreaterThan(-1)

      return arbol
        .slice(i)
        .filter(n => n.type === 'Text')
        .map(n => n.text ?? '')
    }
    const incluye = (textos: string[], texto: string) => textos.some(t => t.includes(texto))
    const conAgente = await agenteYArchivo()
    expect(incluye(conAgente, 'Algo')).toBe(true)
    expect(incluye(conAgente, 'src/a.ts')).toBe(true)

    const pedidosAntes = pedidos.length
    await $.session.end({ reason: 'resume', sessionId: 's1', resume: { id: 's2' } })
    expect(pedidos.length).toBe(pedidosAntes)

    // Antes de la espera ya no quedan agentes ni archivos y el caché está vacío; los límites siguen.
    const trasCierre = await textosDe(ui)
    expect(await ui.find({ type: 'Button', key: 'pestana-agentes' })).toBeUndefined()
    expect(incluye(trasCierre, 'Algo')).toBe(false)
    expect(incluye(trasCierre, 'src/a.ts')).toBe(false)
    expect(trasCierre).toContain('caché: tras la 1.ª respuesta')
    expect(trasCierre).not.toContain('caché ⏱')
    expect(trasCierre).toContain('   —')
    expect(trasCierre).not.toContain('Memoria')
    expect(trasCierre).toContain(' 23%')
    expect(trasCierre).toContain(' 61%')
    expect(recargas).toEqual([])

    await reloj.advance(1_000)
    await esperar()
    // Solo el desglose pedido tras el cierre: releerTrasLimpiar no pide 'summary'.
    expect(pedidos.slice(pedidosAntes)).toEqual(['summary'])
    const trasReloj = await textosDe(ui)
    expect(trasReloj).toContain('54%')
    expect(trasReloj).toContain('Memoria')
    expect(trasReloj).toContain(' 23%')
    expect(trasReloj).toContain(' 61%')
    expect(recargas).toEqual([])
    await reloj.advance(5_000)
    await esperar()
    expect(recargas).toEqual([])
    await ui.unmount()
  })

  test('otra razón de cierre no recarga los plugins', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return { text: '' }
    })
    for (const reason of ['other', 'resume', 'logout', 'prompt_input_exit'] as const) {
      await $.session.end({ reason, sessionId: 's1', resume: { id: 's1' } })
      await reloj.advance(5_000)
      await esperar()
    }
    expect(recargas).toEqual([])
  })

  test('una recarga rechazada no frena el /clear ni la relectura', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, async (_$, e) => {
      recargas.push(e.command)
      throw new Error('rechazado')
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fin = await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect(fin).toEqual({ sessionId: 's1' })
    const trasCierre = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(trasCierre).not.toContain(' 48%')
    expect(trasCierre).not.toContain('Memoria')
    await reloj.advance(1_000)
    await esperar()
    expect(recargas).toEqual(['reload-plugins'])
    const trasReloj = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(trasReloj).toContain(' 48%')
    expect(trasReloj).toContain(' 96,2k/200k')
    expect(trasReloj).toContain('5h    ')
    await ui.unmount()
  })

  test('una recarga que no termina no retrasa la relectura', async ($, on) => {
    const reloj = mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const recargas: string[] = []
    let soltar = () => {}
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    on('command.run', { command: 'reload-plugins' }, (_$, e) => {
      recargas.push(e.command)

      return new Promise<{ text: string }>(r => {
        soltar = () => r({ text: '' })
      })
    })
    await $.session.measure(MEDIDA)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    await reloj.advance(1_000)
    await esperar()
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(recargas).toEqual(['reload-plugins'])
    expect(textos).toContain(' 48%')
    expect(textos).toContain(' 96,2k/200k')
    expect(textos).toContain('5h    ')
    soltar()
    await ui.unmount()
  })
})
