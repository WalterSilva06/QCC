// Columnas y eje de la evolución en el tiempo del periodo. Puro: sin `$`, para poder probarlo solo.

import type { Tramo, Unidad } from '../types'
import { etiquetaDia } from './consumo'
import { columnas, disposicionColumnas } from './formato'

export type Evolucion = {
  /** `alto` cadenas de exactamente `ancho` caracteres (la primera es la de arriba). */
  filas: string[]
  /** Cadena de exactamente `ancho` caracteres con las marcas del eje. */
  eje: string
  /** Total del tramo más grande (en las unidades de `Tramo.total`). */
  maximo: number
  /** Posición (índice de carácter, `[ini, fin)`) de las columnas del tramo actual, o `null`. */
  actual: { ini: number; fin: number } | null
  /** Posición del rótulo del tramo actual dentro de `eje`, o `null` si ese tramo no lleva rótulo dibujado. */
  ejeActual: { ini: number; fin: number } | null
}

const INICIALES_MES = 'EFMAMJJASOND'

type Marca = { indice: number; texto: string }

/** Índice de la columna dibujada para el tramo original `i`. */
function columnaDe(i: number, n: number, ancho: number): number {
  if (n <= ancho) return i

  return Math.floor((i * ancho) / n)
}

/** Totales por columna: los tramos tal cual o, si sobran, el mayor de cada uno de los `ancho` grupos consecutivos. */
function valoresDe(tramos: readonly Tramo[], ancho: number): number[] {
  const n = tramos.length
  if (n <= ancho) return tramos.map(t => t.total)
  const grupos = Array.from({ length: ancho }, () => 0)
  tramos.forEach((t, i) => {
    const g = Math.floor((i * ancho) / n)
    grupos[g] = Math.max(grupos[g] ?? 0, t.total)
  })

  return grupos
}

/** Marcas del eje con el índice del tramo original al que pertenecen. */
function marcasDe(tramos: readonly Tramo[], unidad: Unidad, grosor: number): Marca[] {
  const n = tramos.length
  const marcas: Marca[] = []
  if (unidad === 'hora') {
    tramos.forEach((t, i) => {
      const hora = new Date(t.inicio).getHours()
      if (hora % 6 === 0) marcas.push({ indice: i, texto: `${hora}h` })
    })
  } else if (unidad === 'dia') {
    if (n <= 8) {
      const indices = grosor >= 3
        ? tramos.map((_, i) => i)
        : [...new Set([0, Math.floor(n / 2), n - 1])]
      for (const i of indices) {
        const t = tramos[i]
        if (t === undefined) continue
        let texto = etiquetaDia(t.inicio).split(' ')[0] ?? ''
        // Con 8 días y grosor 3, tres letras se pegan: dos letras dejan un espacio entre rótulos.
        if (n === 8 && grosor === 3) texto = texto.slice(0, 2)
        marcas.push({ indice: i, texto })
      }
    } else {
      for (const i of [0, 7, 14, 21, 28]) {
        const t = tramos[i]
        if (t !== undefined) marcas.push({ indice: i, texto: String(new Date(t.inicio).getDate()) })
      }
    }
  } else if (unidad === 'mes') {
    if (n <= 12) {
      tramos.forEach((t, i) => {
        const mes = new Date(t.inicio).getMonth()
        marcas.push({ indice: i, texto: INICIALES_MES[mes] ?? '' })
      })
    } else {
      tramos.forEach((t, i) => {
        const f = new Date(t.inicio)
        if (f.getMonth() === 0) {
          marcas.push({ indice: i, texto: String(f.getFullYear() % 100).padStart(2, '0') })
        }
      })
    }
  } else {
    tramos.forEach((t, i) => {
      const anio = new Date(t.inicio).getFullYear()
      const texto = grosor >= 4 ? String(anio) : String(anio % 100).padStart(2, '0')
      marcas.push({ indice: i, texto })
    })
  }

  return marcas
}

/**
 * Gráfico de evolución del periodo: `alto` filas de columnas y un eje de marcas, ambos de exactamente
 * `ancho` caracteres. Agrupa los tramos en `ancho` columnas si son más que el ancho, y cada columna
 * agrupada muestra el mayor de sus tramos; `actual` marca las columnas del último tramo cuyo `inicio`
 * es anterior o igual a `ahora` y `ejeActual` da la posición de su rótulo en `eje` si se dibujó.
 */
export function evolucion(
  tramos: readonly Tramo[],
  unidad: Unidad,
  ancho: number,
  alto: number,
  ahora: number,
): Evolucion {
  const n = tramos.length
  const valores = valoresDe(tramos, ancho)
  const filas = columnas(valores, ancho, alto)
  const maximo = valores.length === 0 ? 0 : Math.max(0, ...valores)
  const { grosor, izq } = disposicionColumnas(valores.length, ancho)
  const marcas = marcasDe(tramos, unidad, grosor)
  const eje = Array.from({ length: Math.max(0, ancho) }, () => ' ')
  const hueco = unidad === 'dia' && n === 8 ? 1 : 0
  let indiceActual = -1
  for (let i = 0; i < n; i++) {
    const t = tramos[i]
    if (t !== undefined && t.inicio <= ahora) indiceActual = i
  }
  let finAnterior = -1
  let ejeActual: Evolucion['ejeActual'] = null
  for (const marca of marcas) {
    const columna = columnaDe(marca.indice, n, ancho)
    const pos = izq + columna * grosor
    if (pos < finAnterior + hueco || pos + marca.texto.length > ancho) continue
    for (let k = 0; k < marca.texto.length; k++) eje[pos + k] = marca.texto[k] ?? ' '
    if (marca.indice === indiceActual) ejeActual = { ini: pos, fin: pos + marca.texto.length }
    finAnterior = pos + marca.texto.length
  }

  let actual: Evolucion['actual'] = null
  if (indiceActual >= 0) {
    const ini = izq + columnaDe(indiceActual, n, ancho) * grosor
    actual = { ini, fin: ini + grosor }
  }

  return { filas, eje: eje.join(''), maximo, actual, ejeActual }
}
