import { describe, expect, mock, test } from 'claude-code/testing'

import { barra, lineaContexto } from '../hooks/formato'
import {
  AHORA,
  DESGLOSE,
  FONDO_VACIO,
  MARCO,
  MEDIDA,
  PANE,
  PANE_40,
  esBarraDeFila,
  motorMide,
  motorUsa,
  tramoDeBarra,
} from './comun'

describe('contexto en el panel', () => {
  test('Inicio: con desglose la fila ctx es solo etiqueta y barra con tramos a todo el ancho, sin cifra ni cola; el desglose va debajo y solo los grupos se separan', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'contexto-fila' })
    const textos = await ui.findAll({ type: 'Text' })

    // 32 columnas: etiqueta 5, espacio y barra de 26 (32 − 6). Los datos (%, tokens) van solo en la cabecera.
    expect(fila?.text).toMatch(/^ctx {3}[█─░]{26}$/)
    expect(fila?.text?.length).toBeLessThanOrEqual(32)
    expect(textos.some(t => t.text === ' 48%')).toBe(false)
    expect(textos.some(t => t.text === ' 96,2k/200k')).toBe(false)
    // Espacioso: desglose, lo más pesado y «Precisar» van cada uno tras una línea en blanco; la sesión va tras una regla.
    const cajas = await ui.findAll({ type: 'Box' })
    expect(cajas.filter(b => b.props.marginTop === 1).map(b => b.key)).toEqual([
      'desglose',
      'pesados',
      'precisar-fila',
    ])
    // Las partes siguen ahí, con «Precisar».
    expect(textos.some(t => t.text === 'Lo más pesado')).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'precisar' })).toBeDefined()
    await ui.unmount()
  })

  test('Inicio con desglose: la cabecera con % de compactación coloreado va pegada a la barra y la leyenda no muestra % en libre ni reserva', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const cabecera = await ui.find({ type: 'Box', key: 'resumen-ctx' })
    const textos = await ui.findAll({ type: 'Text' })
    const pctCabecera = textos.find(t => t.text === '54%')
    const usados = textos.find(t => t.text === '90,1k')
    const ventana = textos.find(t => t.text === ' / 200k')
    const compacta = textos.find(t => /^╰ compacta a (los )?167k$/.test(t.text ?? ''))
    const dePunto = textos.find(t => t.text === ' de 167k')
    const cuota = textos.filter(t => t.text === '◀57%')
    const faltan = textos.find(t => t.text === 'faltan 76,9k')
    const cajas = await ui.findAll({ type: 'Box' })
    const bloque = cajas.find(b => b.key === 'desglose')
    const libre = cajas.find(b => b.key === 'p-Libre')
    const reserva = cajas.find(b => b.key === 'p-Reserva compactación')
    const sistema = cajas.find(b => b.key === 'p-Prompt del sistema')

    // Dos filas bajo la barra: el % en negrita a la izquierda y «usados / ventana» a la derecha; debajo, el punto de
    // compactación a la izquierda y lo que falta para llegar a él a la derecha, atenuados.
    expect(cabecera?.props.justifyContent).toBe('space-between')
    expect(pctCabecera?.props.color).toBe('success')
    expect(pctCabecera?.props.bold).toBe(true)
    expect(dePunto?.props.dimColor).toBe(true)
    expect(usados?.props.dimColor).toBeFalsy()
    expect(ventana?.props.dimColor).toBe(true)
    expect(compacta?.props.dimColor).toBe(true)
    expect(faltan?.props.dimColor).toBe(true)
    // Pegadas a la barra (sin línea en blanco) y fuera del bloque desglose, que arranca con la leyenda.
    const orden = cajas.map(b => b.key)
    expect(cabecera?.props.marginTop ?? 0).toBe(0)
    expect(orden.indexOf('contexto-fila')).toBeLessThan(orden.indexOf('resumen-ctx'))
    expect(orden.indexOf('resumen-ctx')).toBeLessThan(orden.indexOf('compactacion-ctx'))
    expect(orden.indexOf('compactacion-ctx')).toBeLessThan(orden.indexOf('desglose'))
    expect(bloque?.text).not.toContain('54%')
    // La leyenda va de mayor a menor entre lo usado, con libre y reserva al final; solo la mayor lleva su cuota.
    expect(orden.filter(k => String(k).startsWith('p-'))).toEqual([
      'p-Mensajes',
      'p-Memoria',
      'p-Herramientas',
      'p-Prompt del sistema',
      'p-Libre',
      'p-Reserva compactación',
    ])
    expect(bloque?.text?.startsWith('■ Mensajes')).toBe(true)
    expect(cuota).toHaveLength(1)
    const mensajes = cajas.find(b => b.key === 'p-Mensajes')?.text ?? ''
    expect(mensajes.startsWith('■ Mensajes◀57%')).toBe(true)
    expect(mensajes).toMatch(/51,4k\s+25,7%$/)
    expect(libre?.text).not.toContain('%')
    expect(reserva?.text).not.toContain('%')
    expect(sistema?.text).toContain('%')
    await ui.unmount()
  })

  test('Contexto angosto: la compactación va en columna con los dos textos completos', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    await $.session.measure(MEDIDA)

    const angosto = { ...PANE, props: { ...PANE.props, bodyColumns: 28 + MARCO } }
    const ui = await $.ui.mount({ ...angosto, surface: 'terminal' })
    const caja = await ui.find({ type: 'Box', key: 'compactacion-ctx' })
    const textos = await ui.findAll({ type: 'Text' })

    expect(caja?.props.flexDirection).toBe('column')
    expect(textos.some(t => t.text === '╰ compacta a 167k')).toBe(true)
    expect(textos.some(t => t.text === 'faltan 76,9k')).toBe(true)
    await ui.unmount()
  })

  for (const { mensajes, usados, caso, compacta: textoCompacta } of [
    { mensajes: 128_200, usados: 166_900, caso: 'antes del punto', compacta: '╰ compacta a los 167k' },
    { mensajes: 128_300, usados: 167_000, caso: 'justo el punto', compacta: '╰ compacta a 167k' },
    { mensajes: 130_300, usados: 169_000, caso: 'pasado el punto', compacta: '╰ compacta a 167k' },
  ]) {
    test(`Contexto con ${usados} usados (${caso}): ${mensajes < 128_300 ? 'faltan los tokens' : 'avisa a punto de compactar en rojo'}`, async ($, on) => {
      mock.clock(on, { now: AHORA })
      motorMide(on)
      on('session.usage', () => ({
        value: {
          startedAt: 0,
          context: {
            ...MEDIDA.context,
            breakdown: {
              ...DESGLOSE,
              categories: DESGLOSE.categories.map(c => (c.name === 'Messages' ? { ...c, tokens: mensajes } : c)),
            },
          },
          rateLimits: MEDIDA.rateLimits,
        },
      }))
      await $.session.measure(MEDIDA)

      const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
      const caja = await ui.find({ type: 'Box', key: 'compactacion-ctx' })
      const textos = await ui.findAll({ type: 'Text' })
      const compacta = textos.find(t => /^╰ compacta a (los )?167k$/.test(t.text ?? ''))
      const aviso = textos.find(t => t.text === 'a punto de compactar')
      const faltan = textos.find(t => t.text?.startsWith('faltan '))

      expect(caja?.props.flexDirection).toBe('row')
      expect(compacta?.text).toBe(textoCompacta)
      expect(compacta?.props.dimColor).toBe(true)
      if (mensajes < 128_300) {
        expect(faltan?.props.dimColor).toBe(true)
        expect(faltan?.props.color).toBeUndefined()
        expect(aviso).toBeUndefined()
        await ui.unmount()
      } else {
        expect(aviso?.props.color).toBe('error')
        expect(aviso?.props.dimColor).toBeFalsy()
        expect(faltan).toBeUndefined()
        expect(textos.some(t => t.text === 'faltan 0')).toBe(false)
        await ui.unmount()

        const angosta = await $.ui.mount({ ...PANE, surface: 'terminal' })
        const cajaAngosta = await angosta.find({ type: 'Box', key: 'compactacion-ctx' })
        const textosAngostos = await angosta.findAll({ type: 'Text' })

        expect(cajaAngosta?.props.flexDirection).toBe('column')
        expect(textosAngostos.some(t => t.text === '╰ compacta a 167k')).toBe(true)
        expect(textosAngostos.some(t => t.text === 'a punto de compactar')).toBe(true)
        await angosta.unmount()
      }
    })
  }

  test('Contexto sin reserva: el % es sobre la ventana y no muestra el punto de compactación', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    on('session.usage', () => ({
      value: {
        startedAt: 0,
        context: {
          ...MEDIDA.context,
          breakdown: {
            ...DESGLOSE,
            categories: DESGLOSE.categories.filter(c => c.name !== 'Autocompact buffer'),
          },
        },
        rateLimits: MEDIDA.rateLimits,
      },
    }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const textos = await ui.findAll({ type: 'Text' })
    const porcentaje = textos.find(t => t.text === '45%')

    expect(porcentaje?.props.bold).toBe(true)
    expect(porcentaje?.props.color).toBe('success')
    expect(textos.some(t => t.text?.startsWith(' de '))).toBe(false)
    expect(await ui.find({ type: 'Box', key: 'compactacion-ctx' })).toBeUndefined()
    await ui.unmount()
  })

  test('Inicio sin medición ni desglose: la fila ctx dibuja la barra vacía con su fondo, cifra «—» y la cola', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const fila = await ui.find({ type: 'Box', key: 'contexto-fila' })
    const linea = lineaContexto(null, 32)
    const textos = await ui.findAll({ type: 'Text' })
    const cifra = textos.find(t => t.text === linea.cifra)
    const cola = textos.find(t => t.text === linea.cola)

    expect(fila?.text).toBe(`${linea.etiqueta} ${barra(0, linea.barra.length)}${linea.cifra}${linea.cola}`)
    expect(linea.cifra).toBe('   —')
    expect(textos.filter(esBarraDeFila).map(tramoDeBarra)).toEqual([[FONDO_VACIO, ' '.repeat(linea.barra.length)]])
    expect(cifra?.props.dimColor).toBe(true)
    expect(cifra?.props.color).toBeUndefined()
    expect(cola?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  for (const { percent, tramos } of [
    { percent: 0, tramos: [[FONDO_VACIO, ' '.repeat(12)]] },
    { percent: 50, tramos: [['success', '█'.repeat(6)], [FONDO_VACIO, ' '.repeat(6)]] },
    { percent: 100, tramos: [['error', '█'.repeat(12)]] },
  ]) {
    test(`Inicio medido al ${percent} % sin desglose: la barra lleva lo lleno en su tono y lo vacío con su fondo, sin tramos de largo 0`, async ($, on) => {
      const context = { tokens: percent * 2_000, window: 200_000, percent }
      mock.clock(on, { now: AHORA })
      motorMide(on)
      on('session.usage', () => ({ value: { startedAt: 0, context, rateLimits: [] } }))
      await $.session.measure({ context, rateLimits: [], changed: ['context'] })

      const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
      const textos = await ui.findAll({ type: 'Text' })

      expect(textos.filter(esBarraDeFila).map(tramoDeBarra)).toEqual(tramos)
      await ui.unmount()
    })
  }
})
