// Metadatos por sesión del historial del panel. Puro: sin `$`, para poder probarlo solo.
import { inicioDeHora } from './consumo'

export const PREFIJO_META = 'meta:'

/** [t, % 5h, % semanal] */
export type PuntoLimite = [number, number | null, number | null]

export type Meta = {
  cuenta: string
  proyecto: string
  respuestas: Record<string, number>
  limites: PuntoLimite[]
}

/** Último segmento de la ruta de la cuenta; vacía o ausente → `.claude`. */
export function cuentaDe(configDir: string | null | undefined): string {
  const limpio = (configDir ?? '').trim().replace(/[\\/]+$/, '')
  if (limpio === '') return '.claude'
  const partes = limpio.split(/[\\/]/)

  return partes[partes.length - 1] || '.claude'
}

/** Último segmento de la ruta del proyecto; `''` si falta. */
export function proyectoDe(ruta: string | null | undefined): string {
  const limpio = (ruta ?? '').trim().replace(/[\\/]+$/, '')
  if (limpio === '') return ''
  const partes = limpio.split(/[\\/]/)

  return partes[partes.length - 1] ?? ''
}

/** Valida los metadatos que vuelven del store. */
export function comoMeta(x: unknown): Meta | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return null
  const o = x as Record<string, unknown>
  if (typeof o.cuenta !== 'string') return null

  const respuestas: Record<string, number> = {}
  if (typeof o.respuestas === 'object' && o.respuestas !== null && !Array.isArray(o.respuestas)) {
    for (const [clave, valor] of Object.entries(o.respuestas as Record<string, unknown>)) {
      if (clave.trim() === '' || !Number.isFinite(Number(clave))) continue
      if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) continue
      respuestas[clave] = valor
    }
  }

  const limites: PuntoLimite[] = []
  if (Array.isArray(o.limites)) {
    for (const punto of o.limites) {
      if (!Array.isArray(punto) || punto.length !== 3) continue
      const [t, cinco, semana] = punto as unknown[]
      if (typeof t !== 'number' || !Number.isFinite(t)) continue
      const cincoOk = typeof cinco === 'number' && Number.isFinite(cinco)
      const semanaOk = typeof semana === 'number' && Number.isFinite(semana)
      if (cinco !== null && !cincoOk) continue
      if (semana !== null && !semanaOk) continue
      limites.push([t, cinco as number | null, semana as number | null])
    }
  }

  return {
    cuenta: o.cuenta,
    proyecto: typeof o.proyecto === 'string' ? o.proyecto : '',
    respuestas,
    limites,
  }
}

/** Suma una respuesta en la hora de `t`; cuenta y proyecto quedan los nuevos. No muta `m`. */
export function anotarRespuesta(m: Meta | null, t: number, cuenta: string, proyecto: string): Meta {
  const respuestas = { ...(m?.respuestas ?? {}) }
  const hora = String(inicioDeHora(t))
  respuestas[hora] = (respuestas[hora] ?? 0) + 1

  return { cuenta, proyecto, respuestas, limites: [...(m?.limites ?? [])] }
}

/** Agrega un punto de límites si hay medición y cambió respecto al último punto. */
export function anotarLimites(
  m: Meta | null,
  t: number,
  cuenta: string,
  proyecto: string,
  limites: readonly { kind: string; percentUsed: number }[],
): Meta | null {
  const cinco = limites.find(l => l.kind === 'five_hour' && Number.isFinite(l.percentUsed))?.percentUsed ?? null
  const semana = limites.find(l => l.kind === 'seven_day' && Number.isFinite(l.percentUsed))?.percentUsed ?? null
  if (cinco === null && semana === null) return null

  const puntos = m?.limites ?? []
  const ultimo = puntos[puntos.length - 1]
  if (ultimo && ultimo[1] === cinco && ultimo[2] === semana) return null

  return {
    cuenta,
    proyecto,
    respuestas: { ...(m?.respuestas ?? {}) },
    limites: [...puntos, [t, cinco, semana]],
  }
}

/** Suma las respuestas de `metas` cuya hora sigue dentro de la última hora hasta `desde`. */
export function respuestasDesde(metas: Iterable<Meta>, desde: number): number {
  let total = 0
  for (const m of metas) {
    for (const [hora, n] of Object.entries(m.respuestas)) {
      if (Number(hora) + 3600000 > desde) total += n
    }
  }

  return total
}
