import { describe, expect, test } from 'claude-code/testing'

import {
  ESPERA_MAX_MS,
  anotar,
  clave,
  estadoActividad,
  estadoDeFila,
  idDeFila,
  idFila,
  idsDeActividad,
  inicioDeHora,
  iniciarPeticion,
  limpiarPendientes,
  resumir,
  terminarPeticion,
} from '../hooks/consumo'
import type { Registro } from '../hooks/consumo'
import type { Actividad, FilaConsumo } from '../types'

const AHORA = Date.parse('2026-10-09T15:00:00Z')

const USO = { input_tokens: 1_000, output_tokens: 2_000, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 7_000 }

describe('actividad (puro)', () => {
  const T0 = 5_000_000
  const A = idFila('claude-opus-5-5', 'high', false)
  const B = idFila('claude-opus-5-5', 'high', true)

  test('inicio → activo', async () => {
    const a = iniciarPeticion({}, A, T0)

    expect(a[A]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 })
    expect(estadoActividad(a, A, T0)).toBe('activo')
    expect(estadoActividad(a, B, T0)).toBe('inactivo')
  })

  test('fin con herramienta pendiente y otra fila en vuelo → espera', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = iniciarPeticion(a, B, T0)
    a = terminarPeticion(a, A, T0 + 1_000, true)

    expect(a[A]).toEqual({ enVuelo: 0, pendiente: true, desde: T0 + 1_000 })
    expect(estadoActividad(a, A, T0 + 2_000)).toBe('espera')
    expect(estadoActividad(a, B, T0 + 2_000)).toBe('activo')
  })

  test('estadoDeFila: activo gana a espera, espera gana a inactivo, sin ids inactivo y la espera caduca', async () => {
    // A en vuelo, B esperando una herramienta: activo gana.
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = terminarPeticion(iniciarPeticion(a, B, T0), B, T0 + 1_000, true)
    expect(estadoDeFila(a, [A, B], T0 + 2_000)).toBe('activo')
    expect(estadoDeFila(a, [B, A], T0 + 2_000)).toBe('activo')

    // Sin nada en vuelo, una espera y un inactivo: espera.
    const pendiente = terminarPeticion(a, A, T0 + 1_000, false)
    expect(estadoDeFila(pendiente, [A, B], T0 + 2_000)).toBe('espera')

    // Lista vacía o ids desconocidos: inactivo.
    expect(estadoDeFila(a, [], T0)).toBe('inactivo')
    expect(estadoDeFila(a, ['desconocida'], T0)).toBe('inactivo')

    // Un solo id: el mismo estado que estadoActividad.
    expect(estadoDeFila(a, [A], T0)).toBe(estadoActividad(a, A, T0))

    // La espera caduca a los ESPERA_MAX_MS.
    expect(estadoDeFila(pendiente, [B], T0 + 1_000 + ESPERA_MAX_MS)).toBe('espera')
    expect(estadoDeFila(pendiente, [B], T0 + 1_000 + ESPERA_MAX_MS + 1)).toBe('inactivo')
  })

  test('la misma fila pendiente sin ninguna otra activa → espera', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = terminarPeticion(a, A, T0 + 1_000, true)

    expect(estadoActividad(a, A, T0 + 2_000)).toBe('espera')
    // Otra fila conocida pero sin nada en vuelo no cambia nada.
    a = terminarPeticion(iniciarPeticion(a, B, T0 + 3_000), B, T0 + 4_000, false)
    expect(estadoActividad(a, A, T0 + 5_000)).toBe('espera')
    expect(estadoActividad(a, B, T0 + 5_000)).toBe('inactivo')
  })

  test('fin sin herramienta → inactivo, aunque otra fila esté activa', async () => {
    let a: Actividad = iniciarPeticion({}, A, T0)
    a = iniciarPeticion(a, B, T0)
    a = terminarPeticion(a, A, T0 + 1_000, false)

    expect(a[A]?.pendiente).toBe(false)
    expect(estadoActividad(a, A, T0 + 2_000)).toBe('inactivo')
  })

  test('los contadores nunca son negativos: terminar más veces de las que se inició', async () => {
    let a: Actividad = terminarPeticion({}, A, T0, false)
    expect(a[A]?.enVuelo).toBe(0)

    a = iniciarPeticion(a, A, T0)
    a = terminarPeticion(a, A, T0 + 1, false)
    a = terminarPeticion(a, A, T0 + 2, false)
    a = terminarPeticion(a, A, T0 + 3, true)

    expect(a[A]?.enVuelo).toBe(0)
    // La última terminación pidió herramienta: sin otra fila activa ahora también es espera.
    expect(estadoActividad(a, A, T0 + 4)).toBe('espera')
  })

  test('dos peticiones simultáneas de la misma fila: con una que termina sigue activa', async () => {
    let a: Actividad = iniciarPeticion(iniciarPeticion({}, A, T0), A, T0 + 1)
    expect(a[A]?.enVuelo).toBe(2)

    a = terminarPeticion(a, A, T0 + 2, false)
    expect(a[A]?.enVuelo).toBe(1)
    expect(estadoActividad(a, A, T0 + 3)).toBe('activo')

    a = terminarPeticion(a, A, T0 + 4, false)
    expect(estadoActividad(a, A, T0 + 5)).toBe('inactivo')
  })

  test('iniciar una petición borra la espera de su fila', async () => {
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0 + 1, true)
    expect(a[A]?.pendiente).toBe(true)

    a = iniciarPeticion(a, A, T0 + 2)
    expect(a[A]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 + 2 })
  })

  test('la espera caduca pasados ESPERA_MAX_MS', async () => {
    expect(ESPERA_MAX_MS).toBe(30 * 60_000)
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0, true)

    expect(estadoActividad(a, A, T0 + ESPERA_MAX_MS)).toBe('espera')
    expect(estadoActividad(a, A, T0 + ESPERA_MAX_MS + 1)).toBe('inactivo')
  })

  test('limpiarPendientes: quita toda espera y no toca lo que sigue en vuelo; no muta', async () => {
    let a: Actividad = iniciarPeticion({}, B, T0)
    a = terminarPeticion(iniciarPeticion(a, A, T0), A, T0 + 1, true)
    const copia = JSON.parse(JSON.stringify(a)) as Actividad
    const limpia = limpiarPendientes(a)

    expect(limpia[A]).toEqual({ enVuelo: 0, pendiente: false, desde: T0 + 1 })
    expect(limpia[B]).toEqual({ enVuelo: 1, pendiente: false, desde: T0 })
    expect(estadoActividad(limpia, A, T0 + 2)).toBe('inactivo')
    expect(a).toEqual(copia)
    expect(limpiarPendientes({})).toEqual({})
  })

  test('las funciones no mutan la actividad que reciben', async () => {
    const a: Actividad = Object.freeze({ [A]: Object.freeze({ enVuelo: 1, pendiente: false, desde: T0 }) })

    expect(iniciarPeticion(a, A, T0 + 1)[A]?.enVuelo).toBe(2)
    expect(terminarPeticion(a, A, T0 + 1, true)[A]?.enVuelo).toBe(0)
    expect(a[A]?.enVuelo).toBe(1)
  })

  test('idFila coincide con el id de las filas de resumir (principal, subagente y sin esfuerzo)', async () => {
    const h = inicioDeHora(AHORA)
    let r: Registro = {}
    r = anotar(r, h, clave('claude-opus-5-5', 'high'), USO)
    r = anotar(r, h, clave('claude-opus-5-5', 'high', true), USO)
    r = anotar(r, h, clave('claude-haiku-5-5', undefined), USO)
    r = anotar(r, h, clave('claude-sonnet-4-20250514', 'xhigh', true), USO)
    const s = resumir([r], h - 1)

    expect(s.filas.map(idDeFila).sort()).toEqual(
      [
        idFila('claude-opus-5-5', 'high', false),
        idFila('claude-opus-5-5', 'high', true),
        idFila('claude-haiku-5-5', undefined, false),
        idFila('claude-sonnet-4-20250514', 'xhigh', true),
      ].sort(),
    )
    expect(idFila('claude-opus-5-5', 'high', false)).toBe('Opus 5.5|high|principal')
    expect(idFila('claude-haiku-5-5', undefined, true)).toBe('Haiku 5.5|—|subagente')
  })

  test('idsDeActividad: una fila sin unir da su id; una unida da principal y/o subagente según lo que tenga', async () => {
    const base = { modelo: 'Opus 5.5', esfuerzo: 'high', origen: 'principal' as const, salida: 0, cuentas: [0, 0, 0, 0] as [number, number, number, number] }
    const sinUnir: FilaConsumo = { ...base, total: 500 }

    expect(idsDeActividad(sinUnir)).toEqual([idDeFila(sinUnir)])
    expect(idsDeActividad({ ...base, origen: 'subagente', total: 500 })).toEqual(['Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 200 })).toEqual(['Opus 5.5|high|principal', 'Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 500 })).toEqual(['Opus 5.5|high|subagente'])
    expect(idsDeActividad({ ...base, total: 500, sub: 0 })).toEqual(['Opus 5.5|high|principal'])
  })
})
