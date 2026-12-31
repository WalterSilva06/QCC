import { describe, expect, test } from 'claude-code/testing'

import {
  agentesEnCurso,
  anotarAgente,
  anotarArchivo,
  anotarFondo,
  anotarGasto,
  anotarHerramienta,
  cerrarAgente,
  esperaFondo,
  filasEnEspera,
  nombreModelo,
  partesResumen,
  pasarAEspera,
  quitarFondo,
  reanudarAgente,
  resumenAgentes,
  rolDeAgente,
  rutaRelativa,
  TOPE_AGENTES,
  TOPE_ARCHIVOS,
} from '../hooks/agentes'
import type { AgenteVisto, ArchivoTocado } from '../types'

describe('agentes (puro)', () => {
  const nuevo = (id: unknown, t: number, extra: Partial<Parameters<typeof anotarAgente>[1]> = {}) => ({ id, tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', t, ...extra })

  /** Congela la lista y sus elementos: una función que los mutara lanzaría. */
  const congelar = <T extends object>(lista: T[]): T[] => Object.freeze(lista.map(x => Object.freeze({ ...x }))) as T[]

  test('rolDeAgente: sin espacios, sin `qcc-` ni el prefijo de su plugin; un nombre sin `qcc-` queda tal cual', () => {
    expect(rolDeAgente('qcc-explorador')).toBe('explorador')
    expect(rolDeAgente(' qcc-explorador ')).toBe('explorador')
    expect(rolDeAgente('explorador')).toBe('explorador')
    expect(rolDeAgente('commit:qcc-generador-commit')).toBe('generador-commit')
    expect(rolDeAgente('impl-n:qcc-revisor')).toBe('revisor')
    expect(rolDeAgente('impl-o:qcc-trabajador')).toBe('trabajador')
    expect(rolDeAgente('qcc-panel:qcc-revisor')).toBe('revisor')
    expect(rolDeAgente('otro:qcc-explorador')).toBe('explorador')
    expect(rolDeAgente('caveman:cavecrew-builder')).toBe('caveman:cavecrew-builder')
    expect(rolDeAgente('Explore')).toBe('Explore')
  })

  test('nombreModelo: familia y esfuerzo, «—» sin esfuerzo', () => {
    expect(nombreModelo('claude-opus-5-5', 'high')).toBe('Opus 5.5 high')
    expect(nombreModelo('claude-sonnet-5-5', 'xhigh')).toBe('Sonnet 5.5 xhigh')
    expect(nombreModelo('claude-haiku-5-5', undefined)).toBe('Haiku 5.5 —')
  })

  test('anotarAgente: agrega en curso y sin herramientas; un id repetido o inválido no cambia nada; nunca muta', () => {
    const a = anotarAgente(undefined, nuevo('a1', 1_000, { llamada: 'tu-1' }))
    expect(a).toEqual([
      { id: 'a1', tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', desde: 1_000, estado: 'corriendo', herramientas: 0, llamada: 'tu-1' },
    ])

    const base = congelar(a)
    expect(anotarAgente(base, nuevo('a1', 2_000))).toEqual(a)
    for (const id of [undefined, null, 7, '', '   ', {}, ['a2']]) expect(anotarAgente(base, nuevo(id, 2_000))).toEqual(a)

    // Sin tipo, descripción ni llamada de texto, quedan vacíos y sin `llamada`.
    expect(anotarAgente(base, { id: 'a2', tipo: 5, descripcion: null, llamada: 9, t: 3_000 })[1]).toEqual({
      id: 'a2',
      tipo: '',
      descripcion: '',
      desde: 3_000,
      estado: 'corriendo',
      herramientas: 0,
    })
    expect(base).toHaveLength(1)
  })

  test('agentesEnCurso: cuenta solo los que corren con ese modelo·esfuerzo', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const lista = congelar([
      agente('a1', { modelo: 'Sonnet 5.5 high' }),
      agente('a2', { modelo: 'Sonnet 5.5 high' }),
      agente('a3', { modelo: 'Sonnet 5.5 high', estado: 'listo', fin: 2_000 }),
      agente('a4', { modelo: 'Sonnet 5.5 high', estado: 'fallo', fin: 2_000 }),
      agente('a5', { modelo: 'Haiku 5.5 high' }),
      agente('a6', { modelo: 'Sonnet 5.5 medium' }),
      agente('a7'),
    ])

    expect(agentesEnCurso(lista, 'Sonnet 5.5 high')).toBe(2)
    expect(agentesEnCurso(lista, 'Haiku 5.5 high')).toBe(1)
    expect(agentesEnCurso(lista, 'Opus 5.5 high')).toBe(0)
    expect(agentesEnCurso([], 'Sonnet 5.5 high')).toBe(0)
  })

  test('anotarAgente: con más de 40 se cae el terminado más viejo; sin terminados, el más viejo de todos', () => {
    expect(TOPE_AGENTES).toBe(40)
    let l: AgenteVisto[] = []
    for (let i = 0; i < 40; i++) l = anotarAgente(l, nuevo(`a${i}`, i))
    // a5 terminó a las 100 y a2 a las 50: el terminado más viejo es a2, aunque se lanzó antes que a5.
    l = cerrarAgente(l, { id: 'a5' }, true, 100)
    l = cerrarAgente(l, { id: 'a2' }, false, 50)

    const con = anotarAgente(congelar(l), nuevo('nuevo', 200))
    expect(con).toHaveLength(40)
    expect(con.map(a => a.id)).not.toContain('a2')
    expect(con.map(a => a.id)).toContain('a5')
    expect(con.at(-1)?.id).toBe('nuevo')
    expect(con[0]?.id).toBe('a0')

    let todos: AgenteVisto[] = []
    for (let i = 0; i < 40; i++) todos = anotarAgente(todos, nuevo(`b${i}`, i))
    const sin = anotarAgente(todos, nuevo('b40', 40))
    expect(sin).toHaveLength(40)
    expect(sin[0]?.id).toBe('b1')
    expect(sin.at(-1)?.id).toBe('b40')
  })

  test('anotarHerramienta: suma al agente conocido; uno desconocido o un id que no es texto no crea nada', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const dos = anotarHerramienta(anotarHerramienta(base, 'a1'), 'a1')
    expect(dos.map(a => [a.id, a.herramientas])).toEqual([
      ['a1', 2],
      ['a2', 0],
    ])
    for (const id of ['zzz', '', undefined, null, 4, {}]) expect(anotarHerramienta(base, id)).toEqual(base)
    expect(anotarHerramienta(undefined, 'a1')).toEqual([])
  })

  test('cerrarAgente: por id o por llamada, listo o fallo; uno ya cerrado o desconocido no cambia', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1, { llamada: 'tu-1' })), nuevo('a2', 2, { llamada: 'tu-2' })))

    const porId = cerrarAgente(base, { id: 'a1' }, true, 500)
    expect(porId.map(a => [a.id, a.estado, a.fin])).toEqual([
      ['a1', 'listo', 500],
      ['a2', 'corriendo', undefined],
    ])
    // Sin id, por la llamada del `Agent`; si falló, `fallo`.
    expect(cerrarAgente(base, { llamada: 'tu-2' }, false, 700).map(a => [a.estado, a.fin])).toEqual([
      ['corriendo', undefined],
      ['fallo', 700],
    ])
    // Un id desconocido cae a la llamada.
    expect(cerrarAgente(base, { id: 'zzz', llamada: 'tu-1' }, true, 9)[0]?.estado).toBe('listo')
    // Ya cerrado: conserva su estado y su hora.
    expect(cerrarAgente(porId, { id: 'a1' }, false, 900)).toEqual(porId)
    // Desconocido o sin datos: igual.
    expect(cerrarAgente(base, { id: 'zzz' }, true, 9)).toEqual(base)
    expect(cerrarAgente(base, {}, true, 9)).toEqual(base)
    expect(cerrarAgente(base, { id: 5, llamada: null }, true, 9)).toEqual(base)
    expect(cerrarAgente(undefined, { id: 'a1' }, true, 9)).toEqual([])
  })

  test('espera en segundo plano: solo cuenta a los que corren; pasarAEspera exige fondo', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const listoConEspera = congelar([agente('a1', { estado: 'listo', espera: 'X' })])
    expect(filasEnEspera(listoConEspera)).toEqual([])

    const sinFondo = congelar([agente('a2')])
    expect(pasarAEspera(sinFondo, 'a2', 'X')).toEqual(sinFondo)

    const listoConFondo = congelar([agente('a3', { estado: 'listo', fondo: true })])
    expect(esperaFondo(listoConFondo, 'a3')).toBe(false)
  })

  test('quitarFondo suelta la marca y no muta', () => {
    const base = congelar(anotarFondo(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)), 'a1'))
    expect(base[0]?.fondo).toBe(true)

    const suelto = quitarFondo(base, 'a1')
    expect(suelto[0]).not.toHaveProperty('fondo')
    expect(suelto[1]).toEqual(base[1])
    expect(base[0]?.fondo).toBe(true)
    expect(suelto).not.toBe(base)
    // Sin marca o desconocido: copia sin cambios.
    expect(quitarFondo(suelto, 'a1')).toEqual(suelto)
    expect(quitarFondo(base, 'zzz')).toEqual(base)
    expect(quitarFondo(undefined, 'a1')).toEqual([])
  })

  test('reanudarAgente reabre al terminado, quita la marca de espera y no muta', () => {
    const agente = (id: string, extra: Partial<AgenteVisto> = {}): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
      ...extra,
    })
    const base = congelar([
      agente('a1', { espera: 'fil-1' }),
      agente('a2', { desde: 2_000 }),
      agente('a3', { estado: 'listo', fin: 3_000, espera: 'fil-2' }),
      agente('a4', { estado: 'fallo', fin: 4_000 }),
    ])
    expect(base[0]?.espera).toBe('fil-1')

    const reanudado = reanudarAgente(base, 'a1')
    expect(reanudado[0]).not.toHaveProperty('espera')
    expect(reanudado[1]).toEqual(base[1])
    expect(base[0]?.espera).toBe('fil-1')
    expect(reanudado).not.toBe(base)

    const esperado = (id: string): AgenteVisto => ({
      id,
      tipo: 'impl-o:qcc-trabajador',
      descripcion: 'trabajo',
      desde: 1_000,
      estado: 'corriendo',
      herramientas: 0,
    })
    // Uno terminado (listo o fallo) vuelve a correr sin fin ni espera.
    const listo = reanudarAgente(base, 'a3')
    expect(listo[2]).toEqual(esperado('a3'))
    expect(listo[2]).not.toHaveProperty('fin')
    expect(listo[2]).not.toHaveProperty('espera')
    expect(base[2]).toMatchObject({ estado: 'listo', fin: 3_000, espera: 'fil-2' })
    const fallo = reanudarAgente(base, 'a4')
    expect(fallo[3]).toEqual(esperado('a4'))
    expect(fallo[3]).not.toHaveProperty('fin')
    expect(base[3]).toMatchObject({ estado: 'fallo', fin: 4_000 })

    // Sin nada que cambiar o desconocido: la misma lista; sin lista, vacía.
    expect(reanudarAgente(base, 'a2')).toEqual(base)
    expect(reanudarAgente(base, 'a2')).toBe(base)
    expect(reanudarAgente(base, 'zzz')).toEqual(base)
    expect(reanudarAgente(base, 'zzz')).toBe(base)
    expect(reanudarAgente(undefined, 'a1')).toEqual([])
  })

  test('anotarArchivo: ×N por archivo, el último tocado al final y rutas inválidas ignoradas', () => {
    expect(TOPE_ARCHIVOS).toBe(10)
    let l: ArchivoTocado[] = []
    l = anotarArchivo(l, 'a.ts', 'trabajador', 1)
    l = anotarArchivo(l, 'b.ts', 'principal', 2)
    l = anotarArchivo(congelar(l), 'a.ts', 'revisor', 3)
    expect(l).toEqual([
      { ruta: 'b.ts', veces: 1, agente: 'principal', t: 2 },
      { ruta: 'a.ts', veces: 2, agente: 'revisor', t: 3 },
    ])

    const base = congelar(l)
    for (const ruta of [undefined, null, 5, '', '  ', {}, ['a.ts']]) expect(anotarArchivo(base, ruta, 'x', 9)).toEqual(l)
    expect(anotarArchivo(undefined, 5, 'x', 9)).toEqual([])

    let muchos: ArchivoTocado[] = []
    for (let i = 0; i < 11; i++) muchos = anotarArchivo(muchos, `f${i}.ts`, 'principal', i)
    expect(muchos).toHaveLength(11)
    expect(muchos[0]?.ruta).toBe('f0.ts')
    expect(muchos.at(-1)?.ruta).toBe('f10.ts')
    const diez = resumenAgentes([], muchos, 100, 40).archivos
    expect(diez).toHaveLength(10)
    expect(diez[0]?.ruta).toBe('f10.ts')
    expect(diez.at(-1)?.ruta).toBe('f1.ts')

    let lista: ArchivoTocado[] = []
    for (let i = 0; i < 3; i++) lista = anotarArchivo(lista, 'a.ts', 'principal', i)
    for (let i = 0; i < 10; i++) lista = anotarArchivo(lista, `b${i}.ts`, 'principal', 10 + i)
    expect(resumenAgentes([], lista, 100, 40).archivos.map(a => a.ruta)).not.toContain('a.ts')
    lista = anotarArchivo(lista, 'a.ts', 'principal', 30)
    const tras = resumenAgentes([], lista, 100, 40).archivos
    expect(tras).toHaveLength(10)
    expect(tras[0]).toEqual({ ruta: 'a.ts', cola: ' ×4 · principal' })
  })

  test('resumenAgentes: resumen, líneas con los agentes en curso primero y luego los terminados, cada grupo del más reciente al más viejo, tiempos y rutas recortadas', () => {
    const agentes: AgenteVisto[] = [
      { id: 'a1', tipo: 'impl-o:qcc-trabajador', descripcion: 'Editar API', desde: 1_000, estado: 'listo', fin: 66_000, herramientas: 7 },
      { id: 'a2', tipo: '', descripcion: '', desde: 2_000, estado: 'corriendo', herramientas: 0 },
      { id: 'a3', tipo: 'Explore', descripcion: 'Buscar', desde: 3_000, estado: 'fallo', fin: 3_500, herramientas: 5 },
    ]
    const archivos: ArchivoTocado[] = [
      { ruta: 'a.ts', veces: 2, agente: 'trabajador', t: 1 },
      { ruta: 'D:/muy/larga/ruta/al/archivo.ts', veces: 1, agente: 'principal', t: 2 },
    ]

    expect(resumenAgentes(agentes, archivos, 12_000, 30)).toEqual({
      resumen: '3 agentes · 1 corriendo · 1 con fallo · 12 herramientas',
      agentes: [
        { glifo: '●', color: 'success', rol: 'agente', descripcion: '', cola: ' 10 s · 0 herr.', detalle: '' },
        { glifo: '✗', color: 'error', rol: 'Explore', descripcion: 'Buscar', cola: ' 0 s · 5 herr.', detalle: '' },
        { glifo: '✓', color: 'subtle', rol: 'trabajador', descripcion: 'Editar API', cola: ' 1 min 5 s · 7 herr.', detalle: '' },
      ],
      archivos: [
        { ruta: '…/al/archivo.ts', cola: ' ×1 · principal' },
        { ruta: 'a.ts', cola: ' ×2 · trabajador' },
      ],
    })

    expect(resumenAgentes([agentes[1] as AgenteVisto], [], 12_000, 30).resumen).toBe('1 agente · 1 corriendo · 0 herramientas')
    expect(resumenAgentes(undefined, undefined, 12_000, 30)).toEqual({ resumen: '0 agentes · 0 corriendo · 0 herramientas', agentes: [], archivos: [] })
  })

  test('partesResumen: sin fallo ni espera da un solo trozo sin color', () => {
    expect(partesResumen('2 agentes · 1 corriendo · 0 herramientas')).toEqual([
      { texto: '2 agentes · 1 corriendo · 0 herramientas', color: null },
    ])
  })

  test('partesResumen: separa «N esperando» en warning y «N con fallo» en error sin perder el texto', () => {
    const resumen = '3 agentes · 0 corriendo · 1 esperando · 2 con fallo · 3 herramientas'
    const partes = partesResumen(resumen)

    expect(partes).toEqual([
      { texto: '3 agentes · 0 corriendo · ', color: null },
      { texto: '1 esperando', color: 'warning' },
      { texto: ' · ', color: null },
      { texto: '2 con fallo', color: 'error' },
      { texto: ' · 3 herramientas', color: null },
    ])
    expect(partes.find(p => p.texto === '1 esperando')?.color).toBe('warning')
    expect(partes.find(p => p.texto === '2 con fallo')?.color).toBe('error')
    expect(partes.map(p => p.texto).join('')).toBe(resumen)
  })

  test('resumenAgentes: el que espera su tarea de fondo sale con ◐ en warning y suma «esperando»; listo con espera no cuenta', () => {
    const base = { tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', desde: 1_000, herramientas: 2 }
    const agentes: AgenteVisto[] = [
      { ...base, id: 'a1', estado: 'corriendo' },
      { ...base, id: 'a2', estado: 'corriendo', espera: 'fil-1' },
      { ...base, id: 'a3', estado: 'listo', fin: 2_000, espera: 'fil-2' },
    ]

    const r = resumenAgentes(congelar(agentes), [], 5_000, 80)
    expect(r.resumen).toBe('3 agentes · 1 corriendo · 1 esperando · 6 herramientas')
    expect(r.agentes.map(a => [a.glifo, a.color])).toEqual([
      ['◐', 'warning'],
      ['●', 'success'],
      ['✓', 'subtle'],
    ])
  })

  test('resumenAgentes: el que corre y el que espera no comparten ni glifo ni color', () => {
    const base = { tipo: 'impl-o:qcc-trabajador', descripcion: 'trabajo', desde: 1_000, herramientas: 2 }
    const agentes: AgenteVisto[] = [
      { ...base, id: 'a1', estado: 'corriendo' },
      { ...base, id: 'a2', estado: 'corriendo', espera: 'fil-1' },
    ]

    const r = resumenAgentes(congelar(agentes), [], 5_000, 80)
    expect(r.agentes.map(a => [a.glifo, a.color])).toEqual([
      ['◐', 'warning'],
      ['●', 'success'],
    ])
    const [esperando, corriendo] = r.agentes
    expect(corriendo?.glifo).not.toBe(esperando?.glifo)
    expect(corriendo?.color).not.toBe(esperando?.color)
  })

  test('rutaRelativa: quita la raíz si la ruta está dentro, sin distinguir barras y con mayúsculas solo en Windows', () => {
    expect(rutaRelativa('d:/qcc/src/a.ts', 'D:\\QCC')).toBe('src/a.ts')
    expect(rutaRelativa('D:\\QCC\\Src\\a.ts', 'd:/qcc')).toBe('Src\\a.ts')
    expect(rutaRelativa('/home/u/Proy/a.ts', '/home/u/proy')).toBe('/home/u/Proy/a.ts')
    expect(rutaRelativa('/home/u/proy/a.ts', '/home/u/proy')).toBe('a.ts')
    expect(rutaRelativa('D:\\QCC\\a.ts', 'D:\\QCC\\')).toBe('a.ts')
    expect(rutaRelativa('D:\\QCC-otro\\a.ts', 'D:\\QCC')).toBe('D:\\QCC-otro\\a.ts')
    expect(rutaRelativa('D:\\QCC\\a.ts', '')).toBe('D:\\QCC\\a.ts')
    expect(rutaRelativa('E:\\otro\\a.ts', 'D:\\QCC')).toBe('E:\\otro\\a.ts')
  })

  test('resumenAgentes: ruta relativa a la raíz, rol recortado si es largo y ruta por caracteres si no hay separador', () => {
    const archivos: ArchivoTocado[] = [
      { ruta: 'D:/QCC/qcc-panel/hooks/register.tsx', veces: 1, agente: 'caveman:cavecrew-builder', t: 2 },
    ]
    expect(resumenAgentes([], archivos, 12_000, 40, [], 'D:/QCC').archivos).toEqual([
      { ruta: '…/hooks/register.tsx', cola: ' ×1 · caveman:cavec…' },
    ])

    const larguisimo: ArchivoTocado[] = [
      { ruta: 'D:/x/un-nombre-de-archivo-larguisimo.ts', veces: 1, agente: 'principal', t: 2 },
    ]
    expect(resumenAgentes([], larguisimo, 12_000, 30).archivos).toEqual([
      { ruta: '…-larguisimo.ts', cola: ' ×1 · principal' },
    ])
  })

  test('anotarGasto: suma salida y total en dos peticiones y se queda con el último modelo', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const uno = anotarGasto(
      base,
      'a1',
      { input_tokens: 10, output_tokens: 1_000, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 5_000 },
      'Sonnet medium',
    )
    const dos = anotarGasto(congelar(uno), 'a1', { input_tokens: 5, output_tokens: 1_000, cache_read_input_tokens: 12_985 }, 'Sonnet high')

    expect(uno[0]).toMatchObject({ id: 'a1', salida: 1_000, total: 86_010, modelo: 'Sonnet medium' })
    expect(dos[0]).toMatchObject({ id: 'a1', salida: 2_000, total: 100_000, modelo: 'Sonnet high' })
    // El otro agente queda intacto, sin campos nuevos.
    expect(dos[1]).toEqual(base[1])
    // Solo modelo: no escribe tokens; solo tokens: conserva el modelo anterior.
    expect(anotarGasto(base, 'a2', null, ' Opus high ')[1]).toEqual({ ...base[1], modelo: 'Opus high' })
    expect(anotarGasto(dos, 'a1', { output_tokens: 1 }, '')[0]).toMatchObject({ salida: 2_001, total: 100_001, modelo: 'Sonnet high' })
  })

  test('anotarGasto: id desconocido o que no es texto, uso null o modelo vacío no crean nada ni mutan la entrada', () => {
    const base = congelar(anotarAgente(anotarAgente(undefined, nuevo('a1', 1)), nuevo('a2', 2)))
    const uso = { input_tokens: 1, output_tokens: 1 }

    for (const id of ['zzz', '', undefined, null, 4, {}]) expect(anotarGasto(base, id, uso, 'Sonnet high')).toEqual(base)
    expect(anotarGasto(base, 'a1', null, '')).toEqual(base)
    expect(anotarGasto(base, 'a1', undefined, undefined)).toEqual(base)
    // Cifras inválidas cuentan 0.
    expect(anotarGasto(base, 'a1', { input_tokens: -5, output_tokens: Number.NaN, cache_read_input_tokens: '9' }, '  ')).toEqual(base)
    expect(anotarGasto(base, 'a1', { input_tokens: -5, output_tokens: 10, cache_read_input_tokens: Number.NaN }, '')[0]).toMatchObject({ salida: 10, total: 10 })
    expect(anotarGasto(undefined, 'a1', uso, 'Sonnet high')).toEqual([])
    expect(anotarGasto(base, 'a1', uso, 'Sonnet high')).not.toBe(base)
  })

  test('resumenAgentes: detalle con tokens y modelo, solo con modelo, vacío sin datos o con la forma vieja', () => {
    const viejo: AgenteVisto = { id: 'a0', tipo: '', descripcion: '', desde: 0, estado: 'listo', fin: 1, herramientas: 0 }
    const completo: AgenteVisto = { ...viejo, id: 'a1', salida: 2_000, total: 100_000, modelo: 'Sonnet high' }
    const soloModelo: AgenteVisto = { ...viejo, id: 'a2', modelo: 'Sonnet high' }
    const sinSalida: AgenteVisto = { ...viejo, id: 'a3', salida: 0, total: 950 }
    const detalles = resumenAgentes([viejo, completo, soloModelo, sinSalida], [], 12_000, 40).agentes.map(a => a.detalle)

    // Del más reciente al más viejo.
    expect(detalles).toEqual(['  total 950', '  Sonnet high', '  sal 2k · total 100k · Sonnet high', ''])
  })

  test('resumenAgentes: el detalle omite la salida si con ella no cabe y hay total y modelo; sin modelo conserva la línea', () => {
    const agente: AgenteVisto = { id: 'a1', tipo: '', descripcion: '', desde: 0, estado: 'listo', fin: 1, herramientas: 0, salida: 120_000, total: 12_300_000, modelo: 'Sonnet 5.5 medium' }
    const detalle = (ancho: number, a: AgenteVisto = agente) => resumenAgentes([a], [], 12_000, ancho).agentes[0]?.detalle

    expect(detalle(44)).toBe('  sal 120k · total 12,3M · Sonnet 5.5 medium')
    expect(detalle(43)).toBe('  total 12,3M · Sonnet 5.5 medium')
    expect(detalle(40)).toBe('  total 12,3M · Sonnet 5.5 medium')

    const sinModelo: AgenteVisto = { ...agente, modelo: undefined }
    expect(detalle(10, sinModelo)).toBe('  sal 120k · total 12,3M')
  })

  test('anotarAgente: al pasar el tope sale el terminado con el fin más antiguo, no el primero de la lista', () => {
    const fines = [500, 100, 900]
    const base: AgenteVisto[] = Array.from({ length: TOPE_AGENTES }, (_, i) => {
      const fin = fines[i]
      const agente = { id: `a${i}`, tipo: 'qcc-x', descripcion: '', desde: i + 1, herramientas: 0 }

      return fin === undefined ? { ...agente, estado: 'corriendo' } : { ...agente, estado: 'listo', fin }
    })
    const ids = anotarAgente(base, nuevo('nuevo', 1_000)).map(a => a.id)

    expect(ids).toHaveLength(TOPE_AGENTES)
    expect(ids).toContain('nuevo')
    expect(ids).toContain('a0')
    expect(ids).not.toContain('a1')
  })
})
