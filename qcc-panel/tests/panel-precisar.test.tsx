import { describe, expect, mock, test } from 'claude-code/testing'
import { AHORA, DESGLOSE, MEDIDA, PANE, motorMide, motorUsa } from './comun'

describe('«Precisar» en el panel', () => {
  test('«Precisar» cuenta con la API una vez y lo marca exacto', async ($, on) => {
    const pedidos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on, pedidos)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(pedidos).toEqual(['summary', 'full'])
    expect(textos).toContain('   50k')
    expect(textos).toContain(' exacto')
    await ui.unmount()
  })

  const AVISO = 'No se pudo precisar el contexto: sigue la última medición.'

  test('«Precisar» avisa si `full` falla, vuelve a estar disponible y conserva el desglose estimado', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', (_$, e) => {
      if (e.breakdown === 'full') throw new Error('sin red')

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, breakdown: DESGLOSE },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const boton = await ui.find({ type: 'Button', key: 'precisar' })

    expect(avisos).toEqual([AVISO])
    expect(boton?.props.label).toBe('Precisar')
    expect(textos).toContain(' estimado')
    await ui.unmount()
  })

  test('«Precisar» avisa una vez si `full` responde sin `breakdown`', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', (_$, e) => {
      if (e.breakdown === 'full') {
        return {
          value: {
            startedAt: 0,
            context: MEDIDA.context,
            rateLimits: MEDIDA.rateLimits,
          },
        }
      }

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, breakdown: DESGLOSE },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })

    expect(avisos).toEqual([AVISO])
    await ui.unmount()
  })

  test('«Precisar» correcto no avisa y marca el contexto exacto', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'precisar' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(avisos).toEqual([])
    expect(textos).toContain(' exacto')
    await ui.unmount()
  })

  test('`summary` que falla al medir no avisa', async ($, on) => {
    const avisos: string[] = []
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('ui.toast', (_$, e) => {
      avisos.push(e.text)

      return { value: undefined }
    })
    on('session.usage', async () => {
      throw new Error('sin red')
    })
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    expect(avisos).toEqual([])
    await ui.unmount()
  })
})
