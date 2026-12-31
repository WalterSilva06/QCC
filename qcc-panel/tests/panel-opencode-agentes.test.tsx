import { describe, expect, test } from 'claude-code/testing'

import { TOPE_AGENTES } from '../hooks/agentes'
import { clave } from '../hooks/consumo'
import type { AgenteOpencode, RegistroOpencode } from '../types'
import {
  AHORA,
  FONDO_VACIO,
  MEDIDA,
  esBarraDeFila,
  esperar,
  motorControlado,
  motorResponde,
  paso,
  tramoDeBarra,
} from './comun'
import {
  HORA_ACTUAL,
  PULSO_MS,
  REGISTRO,
  USO_CLAUDE,
  abrirSesion,
  cabecera,
  cajasCon,
  datos,
  deOpencode,
  desdeCaja,
  dibujar,
  dibujarTodo,
  filaDe,
  lanzar,
  leyendaOrigen,
  preparar,
  subtotales,
  textosDesde,
} from './comun-opencode'

describe('actividad y agentes de opencode en el panel', () => {
  test('el glifo de actividad y « xN» de una fila de opencode cuentan a sus agentes corriendo con ese modelo y esfuerzo', async ($, on) => {
    const { extension } = preparar(on, undefined, USO_CLAUDE)
    await $.session.measure(MEDIDA)
    const con = async (agentes: AgenteOpencode[]) => {
      extension.valor = datos({ sesion: REGISTRO, agentes })

      return await dibujar($, 'inicio')
    }

    const dos = await con([deOpencode(), deOpencode({ id: 'ses_2' }), deOpencode({ id: 'ses_3', estado: 'listo', fin: AHORA })])
    expect(filaDe(dos, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'success', x: ' x2' })
    expect(filaDe(dos, 'GLM 5.3-—')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })
    expect(filaDe(dos, 'Opus 5.5-high')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })

    const ninguno = await con([
      deOpencode({ estado: 'listo', fin: AHORA }),
      deOpencode({ id: 'ses_2', estado: 'fallo', fin: AHORA }),
      deOpencode({ id: 'ses_3', modelo: 'otro-modelo' }),
      deOpencode({ id: 'ses_4', esfuerzo: 'high' }),
    ])
    expect(filaDe(ninguno, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'subtle', x: ' x0' })

    const sinEsfuerzo = await con([deOpencode({ modelo: 'GLM 5.3', esfuerzo: '' })])
    expect(cajasCon(sinEsfuerzo, 'n-GLM')[0]).toMatch(/^GLM 5\.3 — ● x1 200k 0/)
    expect(filaDe(sinEsfuerzo, 'GLM 5.3-—')).toMatchObject({ cuadrado: 'success', x: ' x1' })
  })

  test('un agente de opencode corriendo pone la cabecera en curso y mueve el pulso; en reposo nada se redibuja', async ($, on) => {
    const { reloj, extension, escritos } = preparar(on, datos({ sesion: REGISTRO, agentes: [deOpencode()] }), USO_CLAUDE)
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    await abrirSesion($, on)
    await reloj.settle()
    expect(cabecera(await dibujar($, 'inicio'))).toBe('◆ QCC · panel● trabajando')

    const avanzar = async (pasos: number) => {
      escritos.length = 0
      for (let i = 0; i < pasos; i++) {
        await reloj.advance(PULSO_MS)
        await reloj.settle()
      }

      return escritos.map(x => [x.key, x.value])
    }

    expect(await avanzar(4)).toEqual([['fase', 1], ['fase', 2], ['fase', 3], ['fase', 4]])
    // En la fase 4 la barra de la fila en curso destella y la de la fila quieta no.
    const enPulso = await dibujar($, 'inicio')
    expect(filaDe(enPulso, 'DeepSeek 4.1-medium').barra).toBe('#d8cfc6')
    expect(filaDe(enPulso, 'Opus 5.5-high').barra).toBe('claude')
    // Lo vacío de la fila que destella conserva su fondo.
    const enCurso = enPulso.slice(enPulso.findIndex(n => String(n.key).startsWith('n-DeepSeek 4.1-medium-')))
    expect(enCurso.filter(esBarraDeFila).slice(0, 2).map(n => tramoDeBarra(n)[0])).toEqual(['#d8cfc6', FONDO_VACIO])

    // Consumo y Flujos no muestran el pulso: el timer no sube `fase`.
    expect(cabecera(await dibujar($, 'consumo'))).toBe('◆ QCC · panel● trabajando')
    await esperar()
    expect(await avanzar(4)).toEqual([])
    await dibujar($, 'flujos')
    expect((await avanzar(4)).filter(([clave]) => clave === 'fase')).toEqual([])
    // En Agentes el pulso no sube `fase`: con agentes, el timer solo pone al día `ahora` como mucho una vez por segundo.
    await dibujar($, 'agentes')
    const enAgentes = await avanzar(18)
    expect(enAgentes.filter(([clave]) => clave === 'fase')).toEqual([])
    const ahoraEnAgentes = enAgentes.filter(([clave]) => clave === 'ahora')
    expect(ahoraEnAgentes.length).toBeGreaterThanOrEqual(1)
    expect(ahoraEnAgentes.length).toBeLessThanOrEqual(4)
    await dibujar($, 'inicio')
    expect(await avanzar(2)).toEqual([['fase', 5], ['fase', 6]])

    // En reposo el timer corre y no escribe estado, así que no hay redibujo.
    for (const valor of [datos({ sesion: REGISTRO, agentes: [deOpencode({ estado: 'listo', fin: AHORA })] }), null]) {
      extension.valor = valor
      expect(cabecera(await dibujar($, 'inicio'))).toBe('◆ QCC · panel○ en reposo')
      expect(await avanzar(4)).toEqual([])
    }
  })

  test('con la preferencia `agentes` y sin ningún agente, una petición en curso sigue moviendo el pulso', async ($, on) => {
    const { reloj, escritos } = preparar(on, undefined, { 'prefs:pestana': 'agentes' })
    const motor = motorControlado(on, 'claude-opus-5-5')
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    await abrirSesion($, on)
    await reloj.settle()

    const abrir = motor.detener('principal')
    const enCurso = paso($, 'claude-opus-5-5', 'high')
    await esperar()
    escritos.length = 0
    for (let i = 0; i < 4; i++) {
      await reloj.advance(PULSO_MS)
      await reloj.settle()
    }
    expect(escritos.filter(x => x.key === 'fase').map(x => [x.key, x.value])).toEqual([
      ['fase', 1],
      ['fase', 2],
      ['fase', 3],
      ['fase', 4],
    ])
    abrir()
    await enCurso
  })

  test('«Agentes» mezcla los de Claude y opencode, los en curso primero y dentro de cada grupo el más reciente, sin herramientas en los de opencode', async ($, on) => {
    const { reloj } = preparar(
      on,
      datos({
        agentes: [
          deOpencode({ titulo: 'Caído', modelo: 'otro-modelo', esfuerzo: 'high', desde: AHORA - 90_000, estado: 'fallo', fin: AHORA - 60_000, total: 950 }),
          deOpencode({ id: 'ses_2', titulo: 'Arreglo', desde: AHORA - 60_000, estado: 'listo', fin: AHORA - 15_000, total: 1_200_000 }),
          deOpencode({ id: 'ses_3', titulo: '', modelo: 'GLM 5.3', esfuerzo: '', desde: AHORA + 10_000, total: 96_200 }),
        ],
      }),
    )
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    await reloj.advance(20_000)
    const nodos = await dibujar($, 'agentes')

    expect(textosDesde(nodos, 'agentes')).toEqual([
      '4 agentes · 2 corriendo · 1 con fallo · 0 herramientas',
      '● ',
      'agente',
      ' 10 s',
      '  total 96,2k · GLM 5.3 —',
      '● ',
      'trabajador',
      ' 20 s · 0 herr.',
      '  Revisar API',
      '✓ ',
      'Arreglo',
      ' 45 s',
      '  total 1,2M · DeepSeek 4.1 medium',
      '✗ ',
      'Caído',
      ' 30 s',
      '  total 950 · otro-modelo high',
    ])
    expect(nodos.filter(n => /^[●✓✗] $/.test(n.text) && n.type === 'Text').map(n => n.props.color)).toEqual(['success', 'success', 'subtle', 'error'])
  })

  test('«Agentes» aparece con solo agentes de opencode y no dice herramientas', async ($, on) => {
    const { extension } = preparar(on, datos())
    await $.session.measure(MEDIDA)
    expect((await dibujar($, 'inicio')).some(n => n.key === 'pestana-agentes')).toBe(false)

    extension.valor = datos({ agentes: [deOpencode({ estado: 'listo', fin: AHORA + 5_000 })] })
    const nodos = await dibujar($, 'agentes')
    expect(nodos.some(n => n.key === 'pestana-agentes')).toBe(true)
    expect(textosDesde(nodos, 'agentes')).toEqual(['1 agente · 0 corriendo', '✓ ', 'Arreglo', ' 5 s', '  DeepSeek 4.1 medium'])
  })

  test('el tope de agentes vale para los dos juntos: cae el terminado más viejo, no uno corriendo', async ($, on) => {
    // T0 es el más viejo y corre; los demás terminaron, T1 primero.
    const agentes = Array.from({ length: TOPE_AGENTES }, (_, i) =>
      deOpencode({ id: `ses_${i}`, titulo: `T${i}`, desde: AHORA - 100_000 + i * 1_000, ...(i === 0 ? {} : { estado: 'listo' as const, fin: AHORA - 50_000 + i }) }),
    )
    preparar(on, datos({ agentes }))
    await $.session.measure(MEDIDA)
    await lanzar($, 'Revisar API')
    const textos = textosDesde(await dibujar($, 'agentes'), 'agentes')

    expect(textos[0]).toBe(`${TOPE_AGENTES} de ${TOPE_AGENTES + 1} agentes · 2 corriendo · 0 herramientas`)
    expect(textos.filter(t => /^[●✓✗] $/.test(t))).toHaveLength(TOPE_AGENTES)
    expect(textos).toContain('trabajador')
    expect(textos).toContain('T0')
    expect(textos).not.toContain('T1')
    expect(textos).toContain('T2')
  })

  test('a 40 y a 32 columnas ninguna línea con opencode pasa del ancho', async ($, on) => {
    const { extension } = preparar(on, undefined, {
      'uso:s1': { [HORA_ACTUAL]: { [clave('claude-opus-5-5', 'medium')]: [0, 99_900_000, 0, 0] } },
    })
    await $.session.measure(MEDIDA)

    for (const [total, cifra] of [[99_900_000, '99,9M'], [999_900_000, '1000M']] as const) {
      const registro: RegistroOpencode = { [HORA_ACTUAL]: { 'DeepSeek 4.1|medium': [0, total, 0, 0] } }
      extension.valor = datos({ registro, sesion: registro, agentes: Array.from({ length: 12 }, (_, i) => deOpencode({ id: `ses_${i}`, total })) })

      for (const columnas of [40, 32]) {
        const inicio = await dibujar($, 'inicio', columnas)
        const consumo = await dibujar($, 'consumo', columnas)
        const agentes = await dibujar($, 'agentes', columnas)

        for (const dentro of [desdeCaja(inicio, 'tabla-n'), desdeCaja(consumo, 'consumo'), desdeCaja(agentes, 'agentes')]) {
          // Una línea es una caja en fila o un texto suelto; la nota del pie la recorta la terminal (`truncate-end`).
          const lineas = dentro
            .filter(n => (n.type === 'Box' ? n.props.flexDirection !== 'column' && !String(n.key).startsWith('nota-') : n.type === 'Text'))
            .map(n => n.text)
            .filter(t => !t.endsWith('total incluye caché'))
          expect(lineas.length).toBeGreaterThan(5)
          expect(lineas.filter(t => t.length > columnas)).toEqual([])
        }

        const linea = `Claude 99,9M · opencode ${cifra}`
        const pctClaude = Math.round((99_900_000 / (99_900_000 + total)) * 100)
        const pctOpencode = Math.round((total / (99_900_000 + total)) * 100)
        const leyenda = `directo ${pctClaude}% · sub 0% · opencode ${pctOpencode}%`
        expect(subtotales(inicio)).toEqual([linea])
        expect(leyendaOrigen(consumo)).toBe(leyenda)
        expect(
          consumo
            .filter(n => n.type === 'Box' && /^colores-origen-\d+$/.test(String(n.key)))
            .every(n => n.text.length <= columnas),
        ).toBe(true)
        expect(filaDe(inicio, 'DeepSeek 4.1-medium')).toMatchObject({ cuadrado: 'success', x: ' x12' })
        // A 40 nada se recorta.
        if (columnas === 40) {
          expect(textosDesde(inicio, 'tabla-n').map(t => t.trimEnd())).toContain('DeepSeek 4.1 medium')
          expect(textosDesde(agentes, 'agentes')).toContain(`  total ${cifra} · DeepSeek 4.1 medium`)
        }
      }
    }
  })

  test('el panel no guarda nada de opencode en su store ni en su estado', async ($, on) => {
    const registro = REGISTRO
    const { reloj, escritos, guardados } = preparar(on, datos({ registro, sesion: registro, agentes: [deOpencode()] }), USO_CLAUDE)
    motorResponde(on, 'claude-opus-5-5')
    on('tool.call', () => ({ result: 'listo' }))
    on('turn.complete', (_$, e) => ({ text: e.answer }))
    await abrirSesion($, on)
    await $.session.measure(MEDIDA)
    await dibujarTodo($)

    await lanzar($, 'Revisar API')
    await paso($, 'claude-opus-5-5', 'high')
    await paso($, 'claude-opus-5-5', 'high', 'ag-Revisar API')
    await $.tool.call({ tool: 'Edit', file_path: 'src/a.ts' })
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 10, isAborted: false, turnId: 't' })
    // Consumo abierta: el tick de 30 s vuelve a leer el consumo.
    await dibujar($, 'consumo')
    await esperar()
    await reloj.advance(30_000)
    await reloj.settle()
    await dibujarTodo($)

    const deOtro = /DeepSeek|GLM|ses_|opencode/i
    expect([...guardados.keys()]).toContain('uso:s1')
    expect(JSON.stringify([...guardados])).not.toMatch(deOtro)
    expect(escritos.length).toBeGreaterThan(0)
    expect(JSON.stringify(escritos)).not.toMatch(deOtro)
  })
})
