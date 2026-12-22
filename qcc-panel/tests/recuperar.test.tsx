import { describe, expect, test } from 'claude-code/testing'

import { CODIGO, comando, leerRecuperado } from '../hooks/recuperar'

describe('comando', () => {
  test('arma el argv con el código, las carpetas y la ruta de conocidas', () => {
    const carpetas = ['/a/projects', 'C:\\b\\projects']
    const ruta = '/tmp/conocidas.json'

    expect(comando(carpetas, ruta)).toEqual(['node', '-e', CODIGO, JSON.stringify(carpetas), ruta])
  })
})

describe('leerRecuperado', () => {
  test('salida inválida o que no es objeto da null', () => {
    expect(leerRecuperado('')).toBeNull()
    expect(leerRecuperado('basura')).toBeNull()
    expect(leerRecuperado('null')).toBeNull()
    expect(leerRecuperado('[]')).toBeNull()
    expect(leerRecuperado('5')).toBeNull()
    expect(leerRecuperado('"x"')).toBeNull()
  })

  test('salida válida devuelve las sesiones con sus registros', () => {
    const valor = {
      s1: {
        '3600000': {
          'claude-opus-5-5|': [10, 20, 30, 40],
          'claude-sonnet-5-5||sub': [1, 2, 3, 4],
        },
      },
      s2: {
        '7200000': { 'claude-haiku-5-5|': [0, 5, 0, 0] },
      },
    }

    expect(leerRecuperado(JSON.stringify(valor))).toEqual(valor)
    expect(leerRecuperado('{}')).toEqual({})
  })

  test('descarta cuentas y sesiones inválidas', () => {
    const salida = JSON.stringify({
      s1: {
        '3600000': {
          'claude-opus-5-5|': [1, 2, 3, 4],
          'claude-sonnet-5-5|': [1, 2, 3],
          'claude-haiku-5-5|': ['1', 2, 3, 4],
        },
        '3600001': { 'claude-sonnet-5-5|': [1, 2, 3, null] },
        nohora: { 'claude-opus-5-5|': [1, 2, 3, 4] },
      },
      s2: 'no es registro',
      s3: { '3600000': {} },
      s4: { '3600000': { 'claude-opus-5-5|': [1, 2, 3, Number.NaN] } },
    })

    expect(leerRecuperado(salida)).toEqual({
      s1: {
        '3600000': {
          'claude-opus-5-5|': [1, 2, 3, 4],
        },
      },
    })
  })
})
