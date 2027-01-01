import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { clave, etiquetaDia } from '../hooks/consumo'
import {
  AHORA,
  MARCO,
  MEDIDA,
  PANE,
  PANE_ANCHO,
  PANE_40,
  esperar,
  motorControlado,
  motorMide,
  motorResponde,
  motorUsa,
  paso,
  type Ui,
} from './comun'

describe('tramos', () => {
  test('el panel despliega la evolución del consumo: columnas, eje y máximo del periodo', async ($, on) => {
    const dia5 = new Date(2026, 9, 5, 12).getTime()
    const dia8 = new Date(2026, 9, 8, 12).getTime()
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on, {
      'uso:otra': {
        [String(dia5)]: { [clave('claude-sonnet-5-5', 'low')]: [400_000, 0, 0, 0] },
        [String(dia8)]: { [clave('claude-sonnet-5-5', 'low')]: [100_000, 0, 0, 0] },
      },
    })
    on('session.id', () => ({ value: 's1' }))
    motorResponde(on, 'claude-opus-5-5')
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    // Inicio: ni la evolución ni su cabecera.
    let textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    expect(textos.some(t => t.startsWith('SEMANA '))).toBe(false)

    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    // Solo en Consumo: cabecera con el total (500k de otras terminales + 100k de este turno) y evolución de 4 filas.
    expect(textos).toContain('SEMANA 600k · sal 2k')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeDefined()
    const todos = await ui.findAll({})
    const ini = todos.findIndex(n => n.type === 'Box' && n.key === 'consumo-evolucion')
    const fin = todos.findIndex((n, i) => i > ini && n.type === 'Box')
    const evo = todos.slice(ini + 1, fin)
    expect(evo.every(n => n.type === 'Text')).toBe(true)
    const filas = evo.filter(n => n.props.wrap === 'truncate-end')
    expect(filas).toHaveLength(4)
    expect(filas[0]?.text?.endsWith(' máx 400k')).toBe(true)
    expect(filas.some(f => /[▁▂▃▄▅▆▇█]/.test(f.text ?? ''))).toBe(true)
    // Ancho de la evolución: 32 − 12 reservado al máximo; 7 días con grosor 2 dejan marcas en 0, 3 y 6.
    const ahoraLocal = new Date(AHORA)
    const eje = Array.from({ length: 20 }, () => ' ')
    for (const [pos, i] of [[3, 0], [9, 3], [15, 6]] as const) {
      const dia = new Date(ahoraLocal.getFullYear(), ahoraLocal.getMonth(), ahoraLocal.getDate() - 6 + i).getTime()
      const texto = etiquetaDia(dia).split(' ')[0] ?? ''
      for (let k = 0; k < texto.length; k++) eje[pos + k] = texto[k] ?? ' '
    }
    expect(textos).toContain(eje.join(''))
    const diaUltimo = new Date(ahoraLocal.getFullYear(), ahoraLocal.getMonth(), ahoraLocal.getDate()).getTime()
    const rotuloUltimo = etiquetaDia(diaUltimo).split(' ')[0] ?? ''
    const nodos = await ui.findAll({ type: 'Text' })
    expect(nodos.some(n => n.text === rotuloUltimo && n.props.color === 'claude')).toBe(true)

    // Volver a Inicio lo quita.
    await ui.press({ key: 'pestana-inicio' })
    textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    await ui.unmount()
  })

  test('el panel sin uso no dibuja la evolución', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'pestana-consumo' })
    const textos = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')

    expect(textos).toContain('SEMANA 0 · sal 0')
    expect(await ui.find({ type: 'Box', key: 'consumo-evolucion' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('leyenda de colores en el panel', () => {
  function preparar(on: On) {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    motorControlado(on, 'claude-opus-5-5')
  }

  /** Los Text desde «SESIÓN» hasta el final (sin él): la cabecera, las filas y la leyenda. */
  async function desdeSesion(ui: Ui): Promise<{ text?: string | undefined; props: Record<string, unknown> }[]> {
    const textos = await ui.findAll({ type: 'Text' })
    const desde = textos.findIndex(t => t.text === 'SESIÓN  ')

    expect(desde).toBeGreaterThanOrEqual(0)

    return textos.slice(desde + 1)
  }

  test('la leyenda explica los 2 colores de las barras, tras las filas de SESIÓN', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const trozo = await desdeSesion(ui)
    const indices = trozo.flatMap((t, i) => (t.text === '■' ? [i] : []))

    expect(indices).toHaveLength(2)
    expect(indices.map(i => trozo[i]?.props.color)).toEqual(['claude', 'purple_FOR_SUBAGENTS_ONLY'])
    expect(indices.map(i => (trozo[i + 1]?.text ?? '').trim())).toEqual(['directo', 'subagentes'])
    expect(indices.map(i => trozo[i + 1]?.props.dimColor)).toEqual([true, true])
    expect((await ui.find({ type: 'Box', key: 'leyenda-0' }))?.text).toBe('■ directo  ■ subagentes')
    await ui.unmount()
  })

  test('leyenda: directo y subagentes, en una sola fila desde 32 columnas, en dos a 20 y ninguna de más de 40', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    for (const columnas of [20, 32, 40, 49]) {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columnas + MARCO }, surface: 'terminal' })
      const arbol = await ui.findAll({})
      const leyenda = arbol.findIndex(n => n.type === 'Box' && n.key === 'leyenda')
      // El árbol es plano: cada fila de la leyenda es un Box `leyenda-N` seguido de sus Text hasta el siguiente Box.
      const filas: string[][] = []
      for (const n of arbol.slice(leyenda + 1)) {
        if (n.type === 'Box' && typeof n.key === 'string' && n.key.startsWith('leyenda-')) filas.push([])
        else if (n.type === 'Box') break
        else if (n.type === 'Text') filas[filas.length - 1]?.push(n.text ?? '')
      }

      expect(leyenda).toBeGreaterThanOrEqual(0)
      expect(filas.flat().filter(t => t !== '■' && t.trim() !== '').map(t => t.trim())).toEqual(['directo', 'subagentes'])
      // Las dos entradas miden 23: caben en una fila a 32, y el tope de 40 por fila rige también con 49.
      expect(filas.length).toBe(columnas === 20 ? 2 : 1)
      for (const fila of filas) expect(fila.join('').length).toBeLessThanOrEqual(Math.min(40, columnas))
      await ui.unmount()
    }
  })

  test('sin consumo anotado Inicio no dibuja la leyenda; Consumo vacío dice sin consumo en este periodo', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const trozo = await desdeSesion(ui)

    expect(trozo.filter(t => t.text === '■')).toHaveLength(0)
    expect((await ui.findAll({ type: 'Box' })).some(n => n.key === 'leyenda')).toBe(false)

    await ui.press({ key: 'pestana-consumo' })

    expect((await ui.findAll({ type: 'Text' })).filter(t => t.text === '■')).toHaveLength(0)
    expect((await ui.findAll({ type: 'Box' })).some(n => n.key === 'leyenda')).toBe(false)
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('sin consumo en este periodo')
    await ui.unmount()
  })

  test('la leyenda de Inicio cierra el grupo de la sesión, con margen propio; en Consumo va pegada', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const inicio = (await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')

    expect(inicio?.props.marginTop).toBe(1)
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')?.props.marginTop).toBe(0)
    await ui.unmount()
  })

  test('Inicio con filas: la tabla de la sesión va pegada a su cabecera y «total incluye caché» tras una línea en blanco; Consumo no se separa', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const cajas = await ui.findAll({ type: 'Box' })

    expect(cajas.find(n => n.key === 'sesion-tabla')?.props.marginTop ?? 0).toBe(0)
    expect(cajas.find(n => n.key === 'nota-n')?.props.marginTop).toBe(1)
    expect(cajas.find(n => n.key === 'nota-n')?.text).toBe('100k · sal 2k · total incluye caché')
    await ui.press({ key: 'pestana-consumo' })
    await esperar()
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'leyenda')?.props.marginTop).toBe(0)
    expect((await ui.findAll({ type: 'Box' })).find(n => n.key === 'tabla-s')).toBeDefined()
    await ui.unmount()
  })

  test('Inicio vacío: la tabla de la sesión no lleva margen propio', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })

    expect((await ui.find({ type: 'Box', key: 'sesion-tabla' }))?.props.marginTop ?? 0).toBe(0)
    expect(await ui.find({ type: 'Box', key: 'nota-n' })).toBeUndefined()
    await ui.unmount()
  })

  test('Inicio: la primera fila de la sesión va pegada y la siguiente, tras una línea en blanco', async ($, on) => {
    preparar(on)
    await $.session.measure(MEDIDA)
    await paso($, 'claude-opus-5-5', 'medium')
    await paso($, 'claude-opus-5-5', 'high')

    const ui = await $.ui.mount({ ...PANE_ANCHO, surface: 'terminal' })
    const filas = (await ui.findAll({ type: 'Box' })).filter(n => /^n-Opus 5\.5-(medium|high)-principal$/.test(String(n.key)))

    expect(filas.map(f => f.props.marginTop)).toEqual([0, 1])
    await ui.unmount()
  })
})
