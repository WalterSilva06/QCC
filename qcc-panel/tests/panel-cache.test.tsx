import type { On, SessionContextBreakdown } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { clave } from '../hooks/consumo'
import {
  AHORA,
  DESGLOSE,
  MEDIDA,
  PANE,
  PANE_40,
  motorMide,
  motorResponde,
  motorStore,
  paso,
} from './comun'

describe('caché y contexto en el panel', () => {
  /** El motor bajo el panel con un reloj movible: `reloj.t` es la hora; `avisos` recoge los toasts. */
  function motor(on: On, toastFalla = false, extraUso: Record<string, unknown> = {}, inicial: Record<string, unknown> = {}) {
    const reloj = { t: AHORA }
    const avisos: string[] = []
    const desgloseUso: { valor: SessionContextBreakdown | undefined } = { valor: undefined }
    on('clock.now', () => ({ value: reloj.t }))
    on('clock.every', () => ({ value: undefined }))
    on('clock.after', () => ({ value: undefined }))
    motorMide(on)
    on('session.usage', (_$, e) => {
      const breakdown =
        e.breakdown === undefined || desgloseUso.valor === undefined
          ? undefined
          : e.breakdown === 'full'
            ? {
                ...desgloseUso.valor,
                categories: desgloseUso.valor.categories.map(c => (c.name === 'Messages' ? { ...c, tokens: 50_000 } : c)),
              }
            : desgloseUso.valor

      return {
        value: {
          startedAt: 0,
          context: { ...MEDIDA.context, ...(breakdown === undefined ? {} : { breakdown }) },
          rateLimits: MEDIDA.rateLimits,
        },
      }
    })
    motorStore(on, inicial)
    on('session.id', () => ({ value: 's1' }))
    on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
    motorResponde(on, 'claude-opus-5-5', extraUso)
    on('ui.toast', (_$, e) => {
      if (toastFalla) throw new Error('sin toast')
      avisos.push(e.text)

      return { value: undefined }
    })

    return { reloj, avisos, desgloseUso }
  }

  const medirPorcentaje = ($: Engine, percent: number) => $.session.measure({ ...MEDIDA, context: { ...MEDIDA.context, percent } })
  const conMensajes = (tokens: number): SessionContextBreakdown => ({
    ...DESGLOSE,
    categories: DESGLOSE.categories.map(c => (c.name === 'Messages' ? { ...c, tokens } : c)),
  })

  test('en línea: el % de contexto es el del panel si hay desglose y reserva', async ($, on) => {
    const { desgloseUso } = motor(on)
    const enLinea = async (valor: string) => {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'terminal' })
      const nodo = (await ui.findAll({ type: 'Text' })).find(n => n.text === valor)
      await ui.unmount()

      return { texto: nodo?.text, color: nodo?.props.color }
    }

    desgloseUso.valor = DESGLOSE
    await $.session.measure(MEDIDA)
    expect(await enLinea('54%')).toEqual({ texto: '54%', color: 'success' })

    desgloseUso.valor = {
      ...DESGLOSE,
      categories: DESGLOSE.categories.filter(c => c.name !== 'Autocompact buffer'),
    }
    await $.session.measure(MEDIDA)
    expect(await enLinea('48%')).toEqual({ texto: '48%', color: 'success' })

    desgloseUso.valor = conMensajes(81_540)
    await $.session.measure(MEDIDA)
    expect(await enLinea('72%')).toEqual({ texto: '72%', color: 'warning' })

    desgloseUso.valor = conMensajes(69_850)
    await $.session.measure(MEDIDA)
    expect(await enLinea('65%')).toEqual({ texto: '65%', color: 'success' })
  })

  /** El texto y el color de la línea del caché en Inicio. */
  async function lineaCache($: Engine) {
    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const nodo = await ui.find({ type: 'Text', text: /caché/ })
    await ui.unmount()

    return { texto: nodo?.text, color: nodo?.props.color }
  }

  test('la línea del caché: sin dato, tras la respuesta del hilo principal (no la del subagente), con su cuenta regresiva y colores', async ($, on) => {
    const { reloj } = motor(on)
    await $.session.measure(MEDIDA)

    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')

    // Un subagente no mueve el caché del hilo principal.
    await paso($, 'claude-opus-5-5', 'medium', 'agente-1')
    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')

    await paso($, 'claude-opus-5-5', 'medium')
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  en 5 min · aciertos 92 %', color: 'success' })

    reloj.t = AHORA + 120_000
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  en 3 min · aciertos 92 %', color: 'success' })

    reloj.t = AHORA + 250_000
    expect(await lineaCache($)).toEqual({ texto: 'caché ⏱  <1 min · aciertos 92 %', color: 'warning' })

    reloj.t = AHORA + 300_000
    expect(await lineaCache($)).toEqual({ texto: 'caché vencido · aciertos 92 %', color: 'error' })

    // /clear borra el caché de la sesión que termina.
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
    expect((await lineaCache($)).texto).toBe('caché: tras la 1.ª respuesta')
  })

  test('la línea del caché: con escritura de 1 h, a los 6 min quedan 54 min y no está vencido', async ($, on) => {
    const { reloj } = motor(on, false, { cache_creation: { ephemeral_1h_input_tokens: 7_000 } })
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    reloj.t = AHORA + 6 * 60_000
    const linea = await lineaCache($)
    expect(linea).toEqual({ texto: 'caché ⏱  en 54 min · aciertos 92 %', color: 'success' })
    expect(linea.texto).not.toContain('caché vencido')
  })

  test('toasts de contexto: una vez a los 80 %, otra a los 95 %, y se rearman bajo 80 %', async ($, on) => {
    const { avisos } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    const A95 = 'El contexto pasó del 95 %: compacta o haz /clear antes de seguir.'

    await medirPorcentaje($, 79)
    expect(avisos).toEqual([])
    await medirPorcentaje($, 80)
    await medirPorcentaje($, 90)
    expect(avisos).toEqual([A80])
    await medirPorcentaje($, 95)
    await medirPorcentaje($, 99)
    await medirPorcentaje($, 85)
    expect(avisos).toEqual([A80, A95])

    await medirPorcentaje($, 79)
    await medirPorcentaje($, 96)
    expect(avisos).toEqual([A80, A95, A95])
  })

  test('toasts de contexto: una medición sin porcentaje ni avisa ni rearma', async ($, on) => {
    const { avisos } = motor(on)
    await medirPorcentaje($, 85)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })
    await medirPorcentaje($, 86)
    expect(avisos).toHaveLength(1)
  })

  test('un toast que falla no rompe la medición', async ($, on) => {
    const hora = Math.floor(AHORA / 3_600_000) * 3_600_000
    motor(on, true, {}, { 'uso:s1': { [hora]: { [clave('claude-opus-5-5', 'high')]: [200_000, 100_000, 0, 0] } } })

    const uiAntes = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const textosAntes = (await uiAntes.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textosAntes.map(t => t.trimEnd())).not.toContain('Opus 5.5 high')
    await uiAntes.unmount()

    await medirPorcentaje($, 96)

    const ui = await $.ui.mount({ ...PANE_40, surface: 'terminal' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(textos.map(t => t.trimEnd())).toContain('Opus 5.5 high')
    const ses = textos.indexOf('SESIÓN  ')
    expect(ses).toBeGreaterThan(-1)
    expect(textos.slice(ses).some(t => t.includes('300k'))).toBe(true)
    await ui.unmount()
  })

  test('toasts de contexto: con desglose usan el porcentaje sobre lo que cabe antes de compactar', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    desgloseUso.valor = DESGLOSE
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    const A95 = 'El contexto pasó del 95 %: compacta o haz /clear antes de seguir.'

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])

    desgloseUso.valor = conMensajes(119_950)
    await medirPorcentaje($, 79)
    expect(avisos).toEqual([A80, A95])

    desgloseUso.valor = conMensajes(51_400)
    await medirPorcentaje($, 45)
    expect(avisos).toEqual([A80, A95])

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80, A95, A80])
  })

  test('toasts de contexto: con desglose activo, una medición sin percent ni avisa ni rearma', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])

    desgloseUso.valor = conMensajes(51_400)
    await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })

    desgloseUso.valor = conMensajes(94_900)
    await medirPorcentaje($, 67)
    expect(avisos).toEqual([A80])
  })

  test('toasts de contexto: un desglose sin reserva usa percent', async ($, on) => {
    const { avisos, desgloseUso } = motor(on)
    const A80 = 'El contexto pasó del 80 %: conviene compactar pronto.'
    desgloseUso.valor = {
      ...DESGLOSE,
      categories: DESGLOSE.categories
        .filter(c => c.name !== 'Autocompact buffer')
        .map(c => (c.name === 'Messages' ? { ...c, tokens: 170_000 } : c)),
    }

    await medirPorcentaje($, 50)
    expect(avisos).toEqual([])
    await medirPorcentaje($, 85)
    expect(avisos).toEqual([A80])
  })
})
