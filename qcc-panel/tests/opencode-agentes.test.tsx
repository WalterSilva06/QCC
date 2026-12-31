import { describe, expect, test } from 'claude-code/testing'

import { enCursoOpencode, resumenAgentes, totalEnCursoOpencode } from '../hooks/agentes'
import { etiquetasAlineadas, lineaSubtotales, tokens } from '../hooks/formato'
import type { AgenteOpencode, AgenteVisto, ArchivoTocado } from '../types'

const opencode = (extra: Partial<AgenteOpencode> = {}): AgenteOpencode => ({
  id: 'ses_1',
  titulo: 'Revisar',
  modelo: 'DeepSeek 4.1',
  esfuerzo: 'medium',
  desde: 1_000,
  estado: 'corriendo',
  salida: 0,
  total: 0,
  ...extra,
})

describe('agentes de opencode (puro)', () => {
  test('enCursoOpencode: modelo y esfuerzo exactos, con el esfuerzo ya mostrado (vacío y «—» son lo mismo)', () => {
    const lista = [
      opencode({ id: 'a1', modelo: 'DeepSeek 4.1', esfuerzo: 'medium' }),
      opencode({ id: 'a2', modelo: 'DeepSeek 4.1', esfuerzo: '' }),
      opencode({ id: 'a3', modelo: 'DeepSeek 4.1', esfuerzo: 'high' }),
      opencode({ id: 'a4', modelo: 'DeepSeek 4.1', esfuerzo: 'medium', estado: 'listo', fin: 2_000 }),
      opencode({ id: 'a5', modelo: 'GLM 5.3', esfuerzo: 'medium' }),
      opencode({ id: 'a6', modelo: 'DeepSeek 4.1', esfuerzo: '—' }),
    ]

    expect(enCursoOpencode(lista, 'DeepSeek 4.1', 'medium')).toBe(1)
    expect(enCursoOpencode(lista, 'DeepSeek 4.1', 'high')).toBe(1)
    expect(enCursoOpencode(lista, 'GLM 5.3', 'medium')).toBe(1)
    expect(enCursoOpencode(lista, 'DeepSeek 4.1', 'low')).toBe(0)
    expect(enCursoOpencode(lista, 'DeepSeek 4.1', '—')).toBe(2)
    expect(enCursoOpencode(lista, 'DeepSeek 4.1', '')).toBe(2)
    expect(enCursoOpencode([], 'DeepSeek 4.1', 'medium')).toBe(0)
    expect(enCursoOpencode(null, 'DeepSeek 4.1', 'medium')).toBe(0)
    expect(enCursoOpencode(undefined, 'DeepSeek 4.1', 'medium')).toBe(0)
  })

  test('totalEnCursoOpencode: solo los que están corriendo; sin lista, 0', () => {
    const lista = [
      opencode({ id: 'a1' }),
      opencode({ id: 'a2', estado: 'listo', fin: 2_000 }),
      opencode({ id: 'a3', estado: 'fallo', fin: 3_000 }),
      opencode({ id: 'a4' }),
    ]

    expect(totalEnCursoOpencode(lista)).toBe(2)
    expect(totalEnCursoOpencode([])).toBe(0)
    expect(totalEnCursoOpencode(null)).toBe(0)
    expect(totalEnCursoOpencode(undefined)).toBe(0)
  })

  test('resumenAgentes: mezcla Claude y opencode por su inicio, con glifos, títulos, tiempo, tokens y modelo', () => {
    const claude: AgenteVisto[] = [
      { id: 'c1', tipo: 'impl-o:qcc-trabajador', descripcion: 'Trabajo', desde: 1_000, estado: 'listo', fin: 5_000, herramientas: 3 },
      { id: 'c2', tipo: '', descripcion: '', desde: 8_000, estado: 'corriendo', herramientas: 1 },
    ]
    const agentesOpencode = [
      opencode({ id: 'o3', titulo: 'Caído', modelo: 'otro-modelo', esfuerzo: 'high', desde: 2_000, estado: 'fallo', fin: 2_500 }),
      opencode({ id: 'o1', titulo: 'Arreglo', desde: 3_000, estado: 'listo', fin: 9_000, salida: 50_000, total: 99_900_000 }),
      opencode({ id: 'o2', titulo: '', modelo: 'GLM 5.3', esfuerzo: '', desde: 5_000, estado: 'corriendo' }),
    ]
    const archivos: ArchivoTocado[] = [{ ruta: 'a.ts', veces: 1, agente: 'principal', t: 1 }]
    const resultado = resumenAgentes(claude, archivos, 10_000, 40, agentesOpencode)

    expect(resultado.resumen).toBe('5 agentes · 2 corriendo · 1 con fallo · 4 herramientas')
    expect(resultado.agentes.map(a => a.rol)).toEqual(['agente', 'agente', 'Arreglo', 'Caído', 'trabajador'])
    expect(resultado.agentes).toEqual([
      { glifo: '●', color: 'success', rol: 'agente', descripcion: '', cola: ' 2 s · 1 herr.', detalle: '' },
      { glifo: '●', color: 'success', rol: 'agente', descripcion: '', cola: ' 5 s', detalle: '  GLM 5.3 —' },
      { glifo: '✓', color: 'subtle', rol: 'Arreglo', descripcion: '', cola: ' 6 s', detalle: '  total 99,9M · DeepSeek 4.1 medium' },
      { glifo: '✗', color: 'error', rol: 'Caído', descripcion: '', cola: ' 0 s', detalle: '  otro-modelo high' },
      { glifo: '✓', color: 'subtle', rol: 'trabajador', descripcion: 'Trabajo', cola: ' 4 s · 3 herr.', detalle: '' },
    ])
    for (const linea of resultado.agentes.filter(a => a.rol === 'Arreglo' || a.rol === 'agente' || a.rol === 'Caído')) {
      expect('herramientas' in linea).toBe(false)
    }
    expect(resumenAgentes(claude, archivos, 10_000, 40, [])).toEqual(resumenAgentes(claude, archivos, 10_000, 40))
  })

  test('resumenAgentes: cuenta los fallidos de Claude y de opencode, y el que espera aparte', () => {
    const claude: AgenteVisto[] = [
      { id: 'c1', tipo: 'Explore', descripcion: 'Falló', desde: 1_000, estado: 'fallo', fin: 2_000, herramientas: 2 },
      { id: 'c2', tipo: 'Plan', descripcion: 'Espera', desde: 2_000, estado: 'corriendo', herramientas: 1, espera: 'fila' },
    ]
    const agentesOpencode = [
      opencode({ id: 'o1', titulo: 'Caído', desde: 3_000, estado: 'fallo', fin: 4_000 }),
    ]

    expect(resumenAgentes(claude, [], 10_000, 40, agentesOpencode).resumen).toBe('3 agentes · 0 corriendo · 1 esperando · 2 con fallo · 3 herramientas')
  })

  test('resumenAgentes: un agente de opencode en curso sale antes que uno de Claude ya listo aunque haya empezado antes', () => {
    const claude: AgenteVisto[] = [
      { id: 'c1', tipo: 'Explore', descripcion: 'Listo', desde: 5_000, estado: 'listo', fin: 6_000, herramientas: 1 },
    ]
    const resultado = resumenAgentes(claude, [], 10_000, 40, [
      opencode({ id: 'o1', titulo: 'Largo', desde: 1_000, estado: 'corriendo' }),
    ])

    expect(resultado.agentes.map(a => a.rol)).toEqual(['Largo', 'Explore'])
    expect(resultado.agentes.map(a => a.glifo)).toEqual(['●', '✓'])
  })

  test('resumenAgentes: con solo agentes de opencode no dice «0 herramientas»', () => {
    const solo = resumenAgentes([], [], 10_000, 40, [opencode({ titulo: '', estado: 'listo', fin: 5_000, total: 950 })])

    expect(solo.resumen).toBe('1 agente · 0 corriendo')
    expect(solo.agentes).toEqual([
      { glifo: '✓', color: 'subtle', rol: 'agente', descripcion: '', cola: ' 4 s', detalle: '  total 950 · DeepSeek 4.1 medium' },
    ])
    expect(resumenAgentes(undefined, undefined, 10_000, 40, [opencode(), opencode({ id: 'o2' })]).resumen).toBe('2 agentes · 2 corriendo')
  })

  test('resumenAgentes: el tope vale para los dos juntos y cae primero el terminado más viejo', () => {
    const claude: AgenteVisto[] = []
    for (let i = 1; i <= 40; i++) {
      claude.push({
        id: `c${i}`,
        tipo: 'qcc-x',
        descripcion: `d${i}`,
        desde: i,
        estado: 'listo',
        fin: i + 100,
        herramientas: 0,
      })
    }
    const viejo = opencode({ id: 'o1', titulo: 'corriendo-viejo', desde: 0 })
    const resultado = resumenAgentes(claude, [], 10_000, 40, [viejo])

    expect(resultado.agentes).toHaveLength(40)
    expect(resultado.resumen).toBe('40 de 41 agentes · 1 corriendo · 0 herramientas')
    expect(resultado.agentes.some(a => a.rol === 'corriendo-viejo')).toBe(true)
    expect(resultado.agentes.some(a => a.descripcion === 'd1')).toBe(false)
    expect(resultado.agentes.some(a => a.descripcion === 'd2')).toBe(true)
    expect(resultado.agentes.some(a => a.rol === 'corriendo-viejo' && a.glifo === '●' && a.color === 'success')).toBe(true)
  })

  test('resumenAgentes: con 45 agentes de opencode muestra 40 filas y cuenta los 3 fallidos recortados', () => {
    const agentes: AgenteOpencode[] = Array.from({ length: 45 }, (_, i) => {
      const viejo = i < 3

      return opencode({
        id: `o${i}`,
        titulo: `T${i}`,
        desde: i + 1,
        ...(viejo ? { estado: 'fallo' as const, fin: i + 10 } : { estado: 'listo' as const, fin: i + 100 }),
      })
    })
    const resultado = resumenAgentes([], [], 10_000, 40, agentes)

    expect(resultado.agentes).toHaveLength(40)
    expect(resultado.resumen).toBe('40 de 45 agentes · 0 corriendo · 3 con fallo')
    expect(resultado.agentes.map(a => a.rol)).not.toContain('T0')
    expect(resultado.agentes.map(a => a.rol)).toContain('T44')
  })

  test('resumenAgentes: con exactamente 40 agentes no indica recorte', () => {
    const agentes = Array.from({ length: 40 }, (_, i) => opencode({ id: `o${i}`, titulo: `T${i}`, desde: i + 1, estado: 'listo', fin: i + 100 }))
    const resultado = resumenAgentes([], [], 10_000, 40, agentes)

    expect(resultado.agentes).toHaveLength(40)
    expect(resultado.resumen).toBe('40 agentes · 0 corriendo')
  })

  test('resumenAgentes: el detalle de opencode cabe en 40 columnas; el de Claude sale entero a 40', () => {
    const opencodeLargo = resumenAgentes([], [], 10_000, 40, [
      opencode({ total: 999_900_000, modelo: 'DeepSeek 4.1', esfuerzo: 'xhigh' }),
    ]).agentes[0]?.detalle ?? ''
    expect(opencodeLargo.length).toBeLessThanOrEqual(40)
    expect(opencodeLargo).toContain('total ')

    const opencodeLargoDos = resumenAgentes([], [], 10_000, 40, [
      opencode({ total: 99_900_000, modelo: 'UnModeloMuyLargo 9.9', esfuerzo: 'xhigh' }),
    ]).agentes[0]?.detalle ?? ''
    expect(opencodeLargoDos.length).toBeLessThanOrEqual(40)
    expect(opencodeLargoDos.endsWith('…')).toBe(true)

    const conAncho = resumenAgentes([], [], 10_000, 24, [opencode({ total: 99_900_000, esfuerzo: 'medium' })]).agentes[0]?.detalle ?? ''
    expect(conAncho.length).toBeLessThanOrEqual(24)
    expect(conAncho.endsWith('…')).toBe(true)

    const claude: AgenteVisto = {
      id: 'c1',
      tipo: '',
      descripcion: '',
      desde: 0,
      estado: 'listo',
      fin: 1,
      herramientas: 0,
      salida: 2_000,
      total: 100_000,
      modelo: 'Sonnet high',
    }
    expect(resumenAgentes([claude], [], 10_000, 40).agentes[0]?.detalle).toBe('  sal 2k · total 100k · Sonnet high')
  })

  test('el detalle que mide justo el ancho sale entero y con uno menos se recorta con «…»', () => {
    const detalle = (ancho: number) => resumenAgentes([], [], 10_000, ancho, [opencode({ total: 950 })]).agentes[0]?.detalle ?? ''
    const completo = detalle(200)

    expect(completo).toBe('  total 950 · DeepSeek 4.1 medium')
    expect(detalle(completo.length)).toBe(completo)
    expect(detalle(completo.length - 1).endsWith('…')).toBe(true)
  })
})

describe('formato de opencode (puro)', () => {
  test('lineaSubtotales: «Claude 119M · opencode 220M», recortada con «…» si no cabe', () => {
    expect(lineaSubtotales(119_000_000, 220_000_000, 40)).toBe('Claude 119M · opencode 220M')
    expect(lineaSubtotales(119_000_000, 220_000_000, 32)).toBe('Claude 119M · opencode 220M')

    const cifras = [0, 1, 950, 1_000, 96_200, 119_000_000, 220_000_000, 1_000_000_000, 9_999_000_000]
    for (const ancho of [40, 32]) {
      for (const claude of cifras) {
        for (const open of cifras) {
          const linea = lineaSubtotales(claude, open, ancho)
          expect(linea.length).toBeLessThanOrEqual(ancho)
          expect(linea.startsWith('Claude ')).toBe(true)
          if (linea.length < ancho || !linea.endsWith('…')) {
            expect(linea).toBe(`Claude ${tokens(claude)} · opencode ${tokens(open)}`)
          }
        }
      }
    }

    const corta = lineaSubtotales(119_000_000, 220_000_000, 12)
    expect(corta.length).toBeLessThanOrEqual(12)
    expect(corta.endsWith('…')).toBe(true)
    expect(corta).toBe('Claude 119M…')
    expect(lineaSubtotales(0, 0, 0)).toBe('')
    expect(lineaSubtotales(0, 0, 1)).toBe('…')
  })

  test('etiquetasAlineadas: deja intactos los nombres ya puestos y los alinea con los de Claude', () => {
    expect(etiquetasAlineadas([{ modelo: 'DeepSeek 4.1', esfuerzo: 'medium' }], 40)).toEqual(['DeepSeek 4.1 medium'])
    expect(etiquetasAlineadas([{ modelo: 'GLM 5.3', esfuerzo: 'high' }], 40)).toEqual(['GLM 5.3 high'])
    expect(etiquetasAlineadas([{ modelo: 'otro-modelo', esfuerzo: '—' }], 40)).toEqual(['otro-modelo —'])

    const filas = [
      { modelo: 'DeepSeek 4.1', esfuerzo: 'medium' },
      { modelo: 'Opus 4.7', esfuerzo: 'high' },
      { modelo: 'GLM 5.3', esfuerzo: '—' },
    ]
    const etiquetas = etiquetasAlineadas(filas, 40)
    expect(etiquetas).toHaveLength(3)
    expect(etiquetas[0]).toBe('DeepSeek 4.1 medium')
    expect(etiquetas.map(e => e.length)).toEqual([19, 19, 19])
    expect(etiquetas.every(e => e.length <= 40)).toBe(true)
    expect(etiquetasAlineadas(filas, 21)[0]).toBe('DeepSeek 4.1 medium')

    const cortas = etiquetasAlineadas(filas, 15)
    expect(cortas.every(e => e.length <= 15)).toBe(true)
    expect(cortas[0]).toBe('DeepSeek 4.1 m…')
    expect(cortas[2]?.startsWith('GLM')).toBe(true)
  })
})
