import { describe, expect, test } from 'claude-code/testing'

import { barraFlujo, cabeceraFlujos, CODIGO, comando, haceCuanto, leerCorridas, lineasFlujo, motivoRegistros, partirFallo, resumenFlujos, rutaRegistros } from '../hooks/flujos'
import { barra, tokens } from '../hooks/formato'
import { fechaCorta } from '../hooks/graficos'
import type { CorridaFlujo } from '../types'

function corrida(parcial: Partial<CorridaFlujo> = {}): CorridaFlujo {
  return { flujo: 'impl-n', t: 100, tokens: 0, minutos: 0, aprobado: null, commits: 0, error: false, ...parcial }
}

describe('resumen de corridas de los flujos', () => {
  test('rutaRegistros prefiere FLUJOS_REGISTROS y si no usa home', () => {
    expect(rutaRegistros('C:\\Users\\x', 'D:\\reg\\')).toBe('D:\\reg')
    expect(rutaRegistros('C:\\Users\\x')).toBe('C:\\Users\\x\\.claude\\flujos\\registros')
    expect(rutaRegistros('/home/x/')).toBe('/home/x/.claude/flujos/registros')
    expect(rutaRegistros('', '/tmp/r')).toBe('/tmp/r')
    expect(rutaRegistros('', undefined)).toBeNull()
    expect(rutaRegistros('', '  ')).toBeNull()
    expect(rutaRegistros('/h', '  ')).toBe('/h/.claude/flujos/registros')
  })

  test('comando pasa la carpeta como argumento y no la pega al código', () => {
    expect(comando('/reg')).toEqual(['node', '-e', CODIGO, '/reg'])
    expect(CODIGO.includes('process.argv.slice(1)')).toBe(true)
    expect(CODIGO.includes('impl.jsonl')).toBe(true)
    expect(CODIGO.includes('auditar.jsonl')).toBe(true)
    expect(CODIGO.includes('commit.jsonl')).toBe(true)
    expect(CODIGO.includes("endsWith('APROBADO')")).toBe(true)
    expect(CODIGO.includes('"/reg"')).toBe(false)
  })

  test('motivoRegistros nombra el archivo ilegible y su código, o deja el genérico', () => {
    expect(motivoRegistros('Error: registro-ilegible impl.jsonl EACCES', 'C:/x')).toBe('no se pudo leer impl.jsonl (EACCES); revisa sus permisos en C:/x')
    expect(motivoRegistros('Error: registro-ilegible auditar.jsonl EPERM', 'C:/x')).toBe('no se pudo leer auditar.jsonl (EPERM); revisa sus permisos en C:/x')
    expect(motivoRegistros('Error: registro-ilegible commit.jsonl EISDIR', 'C:/x')).toBe('no se pudo leer commit.jsonl (EISDIR); revísalo en C:/x')
    expect(motivoRegistros('', 'C:/x')).toBe('revisa los .jsonl de C:/x')
  })

  test('leerCorridas valida un resultado correcto y conserva solo la forma conocida', () => {
    const salida = JSON.stringify([
      { flujo: 'impl-n', t: 100, tokens: 50, minutos: 10, aprobado: true, commits: 0, error: false, extra: 'x' },
      { flujo: 'auditar', t: 200, tokens: 0, minutos: 45, aprobado: null, commits: 0, error: true },
      { flujo: 'commit', t: 300, tokens: 0, minutos: 0, aprobado: null, commits: 2, error: false },
    ])
    expect(leerCorridas(salida)).toEqual([
      { flujo: 'impl-n', t: 100, tokens: 50, minutos: 10, aprobado: true, commits: 0, error: false },
      { flujo: 'auditar', t: 200, tokens: 0, minutos: 45, aprobado: null, commits: 0, error: true },
      { flujo: 'commit', t: 300, tokens: 0, minutos: 0, aprobado: null, commits: 2, error: false },
    ])
    expect(leerCorridas('[]')).toEqual([])
  })

  test('leerCorridas da null con JSON inválido o que no es arreglo y salta elementos con forma mala', () => {
    for (const salida of ['', 'no es json', 'null', '{}', '{"a":1}', '"texto"', '7']) {
      expect(leerCorridas(salida)).toBeNull()
    }
    const bueno = corrida({ flujo: 'impl-o', aprobado: false })
    const salida = JSON.stringify([
      null,
      [],
      7,
      'texto',
      { ...bueno, flujo: 3 },
      { ...bueno, t: '100' },
      { ...bueno, tokens: NaN },
      { ...bueno, minutos: '10' },
      { ...bueno, commits: undefined },
      { ...bueno, aprobado: 'si' },
      { ...bueno, aprobado: undefined },
      { ...bueno, error: 0 },
      bueno,
    ])
    expect(leerCorridas(salida)).toEqual([bueno])
  })

  test('resumenFlujos filtra por desde, suma por flujo y ordena por tokens y corridas', () => {
    const lista: CorridaFlujo[] = [
      corrida({ flujo: 'impl-n', t: 100, tokens: 1000, minutos: 20, aprobado: true }),
      corrida({ flujo: 'impl-n', t: 200, tokens: 500, minutos: 30, aprobado: false }),
      corrida({ flujo: 'impl-n', t: 300, tokens: 0, minutos: 10, aprobado: null }),
      corrida({ flujo: 'impl-o', t: 150, tokens: 2000, minutos: 40, aprobado: true }),
      corrida({ flujo: 'commit', t: 120, tokens: 150, commits: 2 }),
      corrida({ flujo: 'commit', t: 130, tokens: 150, commits: 0, error: true }),
      corrida({ flujo: 'auditar', t: 110, tokens: 300, minutos: 45, error: true }),
      corrida({ flujo: 'impl-n', t: 50, tokens: 9999, aprobado: true, minutos: 99 }),
    ]
    expect(resumenFlujos(lista, 100)).toEqual([
      { flujo: 'impl-o', corridas: 1, tokens: 2000, minutos: 40, aprobadas: 1, revisadas: 1, commits: 0, errores: 0, ultima: 150 },
      { flujo: 'impl-n', corridas: 3, tokens: 1500, minutos: 60, aprobadas: 1, revisadas: 2, commits: 0, errores: 0, ultima: 300 },
      { flujo: 'commit', corridas: 2, tokens: 300, minutos: 0, aprobadas: 0, revisadas: 0, commits: 2, errores: 1, ultima: 130 },
      { flujo: 'auditar', corridas: 1, tokens: 300, minutos: 45, aprobadas: 0, revisadas: 0, commits: 0, errores: 1, ultima: 110 },
    ])
    expect(resumenFlujos(lista, 1000)).toEqual([])
  })

  test('resumenFlujos separa los dos modos de auditar', () => {
    const lista = [corrida({ flujo: 'auditar-n', tokens: 300 }), corrida({ flujo: 'auditar-o', tokens: 200 }), corrida({ flujo: 'auditar-o', tokens: 200 })]
    expect(resumenFlujos(lista, 0).map(f => [f.flujo, f.corridas, f.tokens])).toEqual([['auditar-o', 2, 400], ['auditar-n', 1, 300]])
  })

  test('haceCuanto expresa la antigüedad en una sola unidad', () => {
    const ahora = 10 * 86_400_000 + 1
    expect(haceCuanto(ahora, ahora)).toBe('ahora')
    expect(haceCuanto(ahora + 5_000, ahora)).toBe('ahora')
    expect(haceCuanto(ahora - 59_000, ahora)).toBe('ahora')
    expect(haceCuanto(ahora - 60_000, ahora)).toBe('hace 1 min')
    expect(haceCuanto(ahora - 59 * 60_000, ahora)).toBe('hace 59 min')
    expect(haceCuanto(ahora - 60 * 60_000, ahora)).toBe('hace 1 h')
    expect(haceCuanto(ahora - 23 * 3_600_000, ahora)).toBe('hace 23 h')
    expect(haceCuanto(ahora - 24 * 3_600_000, ahora)).toBe('hace 1 d')
    expect(haceCuanto(ahora - 10 * 86_400_000, ahora)).toBe('hace 10 d')
  })

  test('lineasFlujo arma las dos líneas exactas de impl, auditar y commit', () => {
    expect(lineasFlujo(
      { flujo: 'impl-n', corridas: 34, tokens: 120_000_000, minutos: 44.6, aprobadas: 4, revisadas: 5, commits: 0, errores: 0 },
      40,
    )).toEqual(['impl-n · 34 corridas · 120M', '45 min · 80 % aprobadas'])

    expect(lineasFlujo(
      { flujo: 'impl', corridas: 1, tokens: 0, minutos: 0, aprobadas: 0, revisadas: 0, commits: 0, errores: 0 },
      40,
    )).toEqual(['impl · 1 corrida', '0 min · aprobadas —'])

    expect(lineasFlujo(
      { flujo: 'commit', corridas: 30, tokens: 0, minutos: 0, aprobadas: 0, revisadas: 0, commits: 24, errores: 0 },
      40,
    )).toEqual(['commit · 30 corridas', '24 commits · 0 con error'])

    expect(lineasFlujo(
      { flujo: 'commit', corridas: 1, tokens: 0, minutos: 0, aprobadas: 0, revisadas: 0, commits: 1, errores: 1 },
      40,
    )).toEqual(['commit · 1 corrida', '1 commit · 1 con error'])

    expect(lineasFlujo(
      { flujo: 'auditar', corridas: 2, tokens: 0, minutos: 45.4, aprobadas: 0, revisadas: 0, commits: 0, errores: 0 },
      40,
    )).toEqual(['auditar · 2 corridas', '45 min · 0 detenidas'])

    expect(lineasFlujo(
      { flujo: 'auditar', corridas: 1, tokens: 0, minutos: 30, aprobadas: 0, revisadas: 0, commits: 0, errores: 1 },
      40,
    )).toEqual(['auditar · 1 corrida', '30 min · 1 detenida'])

    for (const flujo of ['auditar-n', 'auditar-o']) {
      const f = { flujo, corridas: 2, tokens: 1_200_000, minutos: 45, aprobadas: 0, revisadas: 0, commits: 0, errores: 0 }
      expect(lineasFlujo(f, 40)).toEqual([`${flujo} · 2 corridas · 1,2M`, '45 min · 0 detenidas'])
    }

    expect(lineasFlujo(
      { flujo: 'impl', corridas: 5, tokens: 0, minutos: 1234, aprobadas: 4, revisadas: 5, commits: 0, errores: 2 },
      40,
    )).toEqual(['impl · 5 corridas', '20 h 34 min · 80 % aprob. · 2 detenidas'])

    expect(lineasFlujo(
      { flujo: 'impl', corridas: 1, tokens: 0, minutos: 45, aprobadas: 1, revisadas: 1, commits: 0, errores: 1 },
      40,
    )).toEqual(['impl · 1 corrida', '45 min · 100 % aprobadas · 1 detenida'])

    expect(lineasFlujo(
      { flujo: 'impl', corridas: 1, tokens: 0, minutos: 0, aprobadas: 0, revisadas: 0, commits: 0, errores: 1 },
      40,
    )).toEqual(['impl · 1 corrida', '0 min · aprobadas — · 1 detenida'])

    expect(lineasFlujo(
      { flujo: 'auditar', corridas: 1, tokens: 0, minutos: 80, aprobadas: 0, revisadas: 0, commits: 0, errores: 0 },
      40,
    )).toEqual(['auditar · 1 corrida', '1 h 20 min · 0 detenidas'])

    const [primeraAngosta, segundaAngosta] = lineasFlujo(
      { flujo: 'impl', corridas: 5, tokens: 0, minutos: 1234, aprobadas: 4, revisadas: 5, commits: 0, errores: 2 },
      10,
    )
    expect(primeraAngosta.length).toBeLessThanOrEqual(10)
    expect(segundaAngosta.length).toBeLessThanOrEqual(10)
  })

  test('lineasFlujo recorta cada línea con «…» a interior', () => {
    const f = { flujo: 'auditar', corridas: 2, tokens: 0, minutos: 45, aprobadas: 0, revisadas: 0, commits: 0, errores: 0 }
    expect(lineasFlujo(f, 12)).toEqual(['auditar · 2…', '45 min · 0…'])
    expect(lineasFlujo(f, 1)).toEqual(['…', '…'])
    expect(lineasFlujo(f, 0)).toEqual(['', ''])
    expect(lineasFlujo(f, 16)).toEqual(['auditar · 2 cor…', '45 min · 0 dete…'])
  })

  test('lineasFlujo suelta el tiempo para conservar las corridas detenidas', () => {
    const impl = { flujo: 'impl', corridas: 5, tokens: 0, minutos: 1234, aprobadas: 4, revisadas: 5, commits: 0, errores: 2 }
    expect(lineasFlujo(impl, 40)).toEqual(['impl · 5 corridas', '20 h 34 min · 80 % aprob. · 2 detenidas'])
    expect(lineasFlujo(impl, 28)).toEqual(['impl · 5 corridas', '80 % aprob. · 2 detenidas'])
    expect(partirFallo('80 % aprob. · 2 detenidas', 2)).toEqual(['80 % aprob. · ', '2 detenidas'])

    expect(lineasFlujo(
      { flujo: 'auditar', corridas: 5, tokens: 0, minutos: 1234, aprobadas: 0, revisadas: 0, commits: 0, errores: 2 },
      20,
    )).toEqual(['auditar · 5 corridas', '2 detenidas'])
    expect(partirFallo('2 detenidas', 2)).toEqual(['', '2 detenidas'])
  })

  test('partirFallo separa la parte del fallo sin cambiar el texto', () => {
    expect(partirFallo('45 min · 100 % aprobadas · 1 detenida', 1)).toEqual(['45 min · 100 % aprobadas · ', '1 detenida'])
    expect(partirFallo('1 commit · 1 con error', 1)).toEqual(['1 commit · ', '1 con error'])
    expect(partirFallo('45 min · 0 detenidas', 0)).toEqual(['45 min · 0 detenidas', ''])
    expect(partirFallo('30 min · 1 dete…', 1)).toEqual(['30 min · ', '1 dete…'])
    expect(partirFallo('20 h 34 min · 80 %…', 2)).toEqual(['20 h 34 min · 80 %…', ''])
    expect(partirFallo('2 d 3 h · 80 % aprobadas · 2 detenidas', 2)).toEqual(['2 d 3 h · 80 % aprobadas · ', '2 detenidas'])
  })

  test('resumenFlujos: a igualdad de tokens va primero el de más corridas', () => {
    const lista = [
      corrida({ flujo: 'commit', tokens: 300 }),
      corrida({ flujo: 'auditar', tokens: 200 }),
      corrida({ flujo: 'auditar', tokens: 100 }),
      corrida({ flujo: 'impl-n', tokens: 100 }),
      corrida({ flujo: 'impl-n', tokens: 100 }),
      corrida({ flujo: 'impl-n', tokens: 100 }),
    ]
    expect(resumenFlujos(lista, 100).map(f => f.flujo)).toEqual(['impl-n', 'auditar', 'commit'])
  })

  test('haceCuanto trunca las horas, no las redondea hacia arriba', () => {
    const hora = 3_600_000
    expect(haceCuanto(0, hora + 59 * 60_000)).toBe('hace 1 h')
    expect(haceCuanto(0, 24 * hora - 1)).toBe('hace 23 h')
  })
})

describe('cabeceraFlujos', () => {
  const desde = new Date(2026, 5, 15, 0).getTime()
  const t1 = new Date(2026, 5, 16, 10).getTime()
  const t2 = new Date(2026, 5, 17, 11).getTime()

  test('suma los tokens y pluraliza las corridas', () => {
    const lista = [corrida({ t: t1, tokens: 100_000_000 }), corrida({ t: t2, tokens: 20_000_000 })]
    expect(cabeceraFlujos(lista, 'semana', desde, 40)).toEqual([
      'SEMANA 120M · 2 corridas',
      `desde ${fechaCorta(desde, 'semana')}`,
    ])
  })

  test('con una corrida usa el singular', () => {
    const lista = [corrida({ t: t1, tokens: 5000 })]
    expect(cabeceraFlujos(lista, 'hoy', desde, 40)[0]).toBe(`HOY ${tokens(5000)} · 1 corrida`)
  })

  test('sin tokens omite el total', () => {
    const lista = [corrida({ t: t1 }), corrida({ t: t2 })]
    expect(cabeceraFlujos(lista, 'semana', desde, 40)[0]).toBe('SEMANA · 2 corridas')
  })

  test('excluye las corridas anteriores a desde', () => {
    const lista = [
      corrida({ t: desde - 1, tokens: 7_000_000 }),
      corrida({ t: desde, tokens: 1_000_000 }),
    ]
    expect(cabeceraFlujos(lista, 'semana', desde, 40)[0]).toBe(`SEMANA ${tokens(1_000_000)} · 1 corrida`)
  })

  test('en todo anota desde la corrida más vieja aunque no sea la primera', () => {
    const masVieja = new Date(2026, 2, 3, 9).getTime()
    const lista = [
      corrida({ t: new Date(2026, 5, 16, 10).getTime() }),
      corrida({ t: masVieja }),
      corrida({ t: new Date(2026, 4, 1, 8).getTime() }),
    ]
    expect(cabeceraFlujos(lista, 'todo', 0, 40)[1]).toBe(`anotado desde ${fechaCorta(masVieja, 'todo')}`)
  })

  test('sin corridas en el periodo devuelve lista vacía', () => {
    expect(cabeceraFlujos([], 'semana', desde, 40)).toEqual([])
    expect(cabeceraFlujos([corrida({ t: desde - 1 })], 'semana', desde, 40)).toEqual([])
  })

  test('ninguna línea pasa de interior', () => {
    const lista = [
      corrida({ t: new Date(2026, 5, 16, 10).getTime(), tokens: 120_000_000 }),
      corrida({ t: new Date(2026, 5, 17, 11).getTime(), tokens: 1_000_000 }),
    ]
    for (const periodo of ['semana', 'todo'] as const) {
      for (const interior of [32, 6]) {
        for (const linea of cabeceraFlujos(lista, periodo, desde, interior)) {
          expect(linea.length).toBeLessThanOrEqual(interior)
        }
      }
    }
  })
})

describe('barraFlujo', () => {
  test('75 de 100 en ancho 25: barra de 20 celdas con 15 llenas y cifra 75%', () => {
    const b = barraFlujo(75, 100, 25)

    expect(b.barra).toBe(barra(75, 20))
    expect(b.barra).toHaveLength(20)
    expect([...b.barra].filter(c => c === '█')).toHaveLength(15)
    expect(b.cifra).toBe('  75%')
    expect(b.barra.length + b.cifra.length).toBe(25)
  })

  test('1 de 1000 en ancho 25: cifra <1% y una celda llena', () => {
    const b = barraFlujo(1, 1000, 25)

    expect(b.cifra).toBe('  <1%')
    expect(b.barra).toBe(barra(1, 20))
    expect([...b.barra].filter(c => c === '█')).toHaveLength(1)
    expect([...b.barra].filter(c => c === ' ')).toHaveLength(19)
    expect(b.barra.length + b.cifra.length).toBe(25)
  })

  test('con el total entero en ancho 25: cifra 100% y barra llena', () => {
    const b = barraFlujo(100, 100, 25)

    expect(b.cifra).toBe(' 100%')
    expect(b.barra).toBe(barra(100, 20))
    expect(b.barra.length + b.cifra.length).toBe(25)
  })

  test('con total 0: cifra 0% y barra sin celdas llenas', () => {
    const b = barraFlujo(0, 0, 25)

    expect(b.cifra).toBe('   0%')
    expect(b.barra).toBe(barra(0, 20))
    expect(b.barra).not.toContain('█')
    expect(b.barra.length + b.cifra.length).toBe(25)
  })
})
