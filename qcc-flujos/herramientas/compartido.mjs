// Parte estimada del gasto de límites y costo por transcript.
const VENTANA = { '5h': 'five_hour', sem: 'seven_day' }

/**
 * Reescribe cada ventana con `+`, `≈+` o `≥+` como `<ventana> <prefijo><parte> % (de <total> de la cuenta)`
 * cuando `parte` ({ five_hour, seven_day }) trae un número para esa ventana; el resto queda igual.
 */
export function lineaParte(limites, parte) {
  if (parte === undefined) return limites
  return String(limites)
    .split(' · ')
    .map((segmento) => {
      const m = segmento.match(/^(5h|sem) (\+|[≈≥]\+)(.+)$/)
      if (!m) return segmento
      const propia = parte?.[VENTANA[m[1]]]
      if (typeof propia !== 'number' || !Number.isFinite(propia)) return segmento
      const [, nombre, prefijo, resto] = m
      return `${nombre} ${prefijo}${String(propia).replace('.', ',')} % (de ${prefijo}${resto} de la cuenta)`
    })
    .join(' · ')
}

// $/MTok: entrada, escritura de caché 5 min, escritura 1 h, lectura, salida (platform.claude.com/docs/en/about-claude/pricing).
const PRECIOS = {
  opus: [4, 5, 8, 0.2, 20],
  sonnet: [2, 2.5, 4, 0.1, 10],
  haiku: [0.1, 0.125, 0.2, 0.01, 0.5],
  haikuLargo: [0.5, 0.625, 1, 0.05, 2.5],
}

/** Costo de API equivalente (USD) de un mensaje: el peso del modelo en los límites. `0` para modelos desconocidos. */
export function costoDe(usage = {}, modelo = '') {
  const familia = /opus/.test(modelo) ? 'opus' : /sonnet/.test(modelo) ? 'sonnet' : /haiku/.test(modelo) ? 'haiku' : null
  if (!familia) return 0
  const ent = usage.input_tokens ?? 0
  const lei = usage.cache_read_input_tokens ?? 0
  const esc = usage.cache_creation_input_tokens ?? 0
  const esc1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const p = PRECIOS[familia === 'haiku' && ent + lei + esc > 100_000 ? 'haikuLargo' : familia]
  return (ent * p[0] + (esc - esc1h) * p[1] + esc1h * p[2] + lei * p[3] + (usage.output_tokens ?? 0) * p[4]) / 1e6
}

/** Costo de los mensajes del asistente entre `desde` y `hasta`, sin repetir id ni contar `<synthetic>`. */
export function costoEventos(eventos, desde, hasta) {
  const vistos = new Set()
  let c = 0
  for (const e of eventos) {
    const m = e.message
    if (e.type !== 'assistant' || !m?.usage || m.model === '<synthetic>' || vistos.has(m.id)) continue
    if (!(e.timestamp >= desde && e.timestamp <= hasta)) continue
    vistos.add(m.id)
    c += costoDe(m.usage, m.model)
  }
  return c
}

/** La parte propia del aumento: `delta` × costo propio / costo de toda la cuenta en el intervalo; `undefined` sin datos. */
export const parteDe = (delta, propio, total) => (Number.isFinite(delta) && total > 0 ? Math.round(delta * Math.min(1, propio / total) * 10) / 10 : undefined)
