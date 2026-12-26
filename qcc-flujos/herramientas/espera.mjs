// Tiempo de la corrida esperando a una persona.

/** Une intervalos [a, b] (ms) recortados a [d, h] y devuelve los ms cubiertos, sin contar dos veces los superpuestos. */
export function cubierto(intervalos, d, h) {
  const xs = intervalos.map(([a, b]) => [Math.max(a, d), Math.min(b, h)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  let total = 0
  let fin = -Infinity
  for (const [a, b] of xs) {
    if (b <= fin) continue
    total += b - Math.max(a, fin)
    fin = b
  }
  return total
}

/**
 * Minutos esperando a la persona entre `desde` y `hasta` (ISO) en el transcript principal: cada AskUserQuestion desde su
 * tool_use hasta su tool_result (mismo id; sin resultado, hasta el siguiente evento con hora, o `hasta`) y, si no hay
 * respuesta, hasta el siguiente evento con `timestamp` de cualquier tipo o `hasta`. Los intervalos superpuestos cuentan
 * una vez. Devuelve `{ espera, preguntas, sinRespuesta }` (minutos con dos decimales).
 */
export function esperaDe(eventos, desde, hasta) {
  const ev = eventos.filter((e) => e.timestamp)
  const ms = (t) => Date.parse(t)
  const usos = new Map()
  const resultados = new Map()
  for (const e of ev) {
    const c = e.message?.content
    if (!Array.isArray(c)) continue
    for (const b of c) {
      if (!b || typeof b !== 'object') continue
      if (e.type === 'assistant' && b.type === 'tool_use' && b.name === 'AskUserQuestion' && !usos.has(b.id)) usos.set(b.id, e.timestamp)
      if (e.type === 'user' && b.type === 'tool_result' && !resultados.has(b.tool_use_id)) resultados.set(b.tool_use_id, e.timestamp)
    }
  }
  let sinRespuesta = 0
  const preguntas = [...usos].map(([id, t]) => {
    let r = resultados.get(id)
    if (!r) {
      sinRespuesta++
      r = ev.find((e) => e.timestamp > t)?.timestamp ?? hasta
    }
    return [ms(t), ms(r)]
  })
  const d = ms(desde)
  const h = ms(hasta)
  const min = (x) => Math.round(x / 600) / 100
  return { espera: min(cubierto(preguntas, d, h)), preguntas: preguntas.length, sinRespuesta }
}

/**
 * Minutos que la sesión esperó a comandos que vencieron su timeout: las líneas de un resultado que empiezan con
 * `Command did not complete within its <n>s timeout`, como las escribe Claude Code. El mismo texto citado dentro de otra
 * línea (un informe, un archivo leído) no cuenta.
 */
export function colgadosDe(eventos, desde, hasta) {
  let s = 0
  for (const e of eventos) {
    if (!(e.timestamp >= desde && e.timestamp <= hasta)) continue
    const c = e.message?.content
    if (!Array.isArray(c)) continue
    for (const b of c) {
      if (!b || typeof b !== 'object') continue
      const txt = b.type !== 'tool_result' ? '' : typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => (typeof x?.text === 'string' ? x.text : '')).join('\n') : ''
      const m = txt.match(/^Command did not complete within its (\d+)s timeout/m)
      if (m) s += Number(m[1])
    }
  }
  return Math.round(s / 0.6) / 100
}
