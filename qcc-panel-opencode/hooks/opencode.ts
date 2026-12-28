// Lo puro del mod panel-opencode: arma el comando que lee la base local de opencode y valida
// y convierte su salida. Sin `$`, para poder probarlo solo.

import type { AgenteOpencode, DatosOpencode, RegistroOpencode } from '../types'

/** Horas del registro que se leen de opencode: 15 días. */
export const HORAS_REGISTRO = 360

/** Nombres que muestra el panel para los modelos de opencode que los tienen propios. */
export const NOMBRES: Record<string, string> = {
  'deepseek-v4.1-flash': 'DeepSeek 4.1',
  'glm-5.3-flash': 'GLM 5.3',
  'muse-spark-1.3-contributor': 'Muse 1.3',
}

/** Nombre que muestra el panel para un modelo de opencode: el propio de `NOMBRES` o su id tal cual. */
export function nombreModelo(id: string): string {
  if (Object.hasOwn(NOMBRES, id)) return NOMBRES[id]

  return id
}

/** Esfuerzo que muestra el panel para una variante de opencode: vacío si falta o es `default`; si no, el texto recortado. */
export function nombreEsfuerzo(variante: unknown): string {
  if (typeof variante !== 'string') return ''

  const texto = variante.trim()
  if (texto === '' || texto === 'default') return ''

  return texto
}

function unir(base: string, ...partes: string[]): string {
  return [base.replace(/[\\/]+$/, ''), ...partes].join(base.includes('\\') ? '\\' : '/')
}

/**
 * Ruta de la base local de opencode: `datos` (XDG_DATA_HOME) absoluta manda aunque no haya `home`;
 * una relativa se ignora (especificación XDG). Si no, `~/.local/share/opencode/opencode.db` bajo
 * `home`; `null` sin ninguna de las dos.
 */
export function rutaBase(home: string, datos?: string): string | null {
  const carpeta = datos?.trim() ?? ''
  if (carpeta !== '' && /^([\\/]|[A-Za-z]:[\\/])/.test(carpeta)) return unir(carpeta, 'opencode', 'opencode.db')

  const limpio = home.trim()
  if (limpio === '') return null

  return unir(limpio, '.local', 'share', 'opencode', 'opencode.db')
}

/** Ruta del archivo de vínculos entre sesiones de Claude y de opencode: la carpeta de `FLUJOS_REGISTROS` o `~/.claude/flujos/registros`; `null` sin ninguna. */
export function rutaVinculos(home: string, flujos?: string): string | null {
  const carpeta = flujos?.trim() ?? ''
  if (carpeta !== '') return unir(carpeta, 'opencode-sesiones.jsonl')

  const limpio = home.trim()
  if (limpio === '') return null

  return unir(limpio, '.claude', 'flujos', 'registros', 'opencode-sesiones.jsonl')
}

/**
 * Código que corre `node -e`: recibe por argumentos (`process.argv.slice(1)`) la ruta de la base,
 * la del archivo de vínculos, el id de la sesión de Claude, las horas del registro y `dias`
 * (`'0'` para traer en `porDia` solo ayer y hoy); abre la base
 * solo para leer, espera hasta 5 s si está ocupada por otro proceso e imprime un JSON
 * `{ registro, sesion, agentes, porDia }` (filas planas
 * `[hora, modelo, variante, entrada, salida, leida, escrita]` y agentes crudos; `porDia` es todo
 * el historial por día local y con `dias` en `'0'` trae solo ayer y hoy, porque ayer se incluye
 * para no perder lo escrito entre la última lectura completa y la medianoche). El estado de un agente es `corriendo` si su sesión sigue abierta
 * (sin resultado, o con un turno nuevo empezado) y
 * ella o una descendiente escribió en los últimos 15 min, `listo` si terminó bien y `fallo` en el
 * resto. Los valores nunca van pegados al código. Si existe el archivo de vínculos y no se
 * puede leer, escribe `vinculos-ilegibles` en stderr y sale con código 0 y el mismo JSON.
 */
export const CODIGO = String.raw`const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const [base, vinculos, claude, horas, dias] = process.argv.slice(1)
const ahora = Date.now()
const db = new DatabaseSync(base, { readOnly: true })
db.exec('PRAGMA busy_timeout = 5000')
// El desfase horario cambia durante el año: el inicio del día local se calcula por mensaje.
db.function('dia', { deterministic: true }, ms => new Date(ms).setHours(0, 0, 0, 0))
const FILAS = [
  "COALESCE(json_extract(data, '$.model.id'), '') AS modelo,",
  "json_extract(data, '$.model.variant') AS variante,",
  "SUM(COALESCE(json_extract(data, '$.tokens.input'), 0)) AS entrada,",
  "SUM(COALESCE(json_extract(data, '$.tokens.output'), 0) + COALESCE(json_extract(data, '$.tokens.reasoning'), 0)) AS salida,",
  "SUM(COALESCE(json_extract(data, '$.tokens.cache.read'), 0)) AS leida,",
  "SUM(COALESCE(json_extract(data, '$.tokens.cache.write'), 0)) AS escrita",
  "FROM session_message",
  "WHERE type = 'assistant' AND json_extract(data, '$.tokens') IS NOT NULL",
].join(' ')
const POR_HORA = 'SELECT (time_created / 3600000) * 3600000 AS hora, '
const POR_DIA = 'SELECT dia(time_created) AS hora, '
const AGRUPAR = ' GROUP BY hora, modelo, variante'
const ARBOL = [
  "WITH RECURSIVE arbol(id) AS (",
  "SELECT value FROM json_each(?)",
  "UNION",
  "SELECT s.id FROM session_v2 s JOIN arbol a ON s.parent_id = a.id)",
].join(' ')
const ultimo = campo => "(SELECT json_extract(m.data, '$.model." + campo + "') FROM session_message m WHERE m.session_id = s.id AND m.type = 'assistant' ORDER BY m.time_created DESC LIMIT 1)"
const AGENTES = [
  ARBOL,
  "SELECT s.id AS id, s.parent_id AS padre, COALESCE(s.title, '') AS titulo,",
  "COALESCE(json_extract(s.model, '$.id'), " + ultimo('id') + ", '') AS modelo,",
  "COALESCE(json_extract(s.model, '$.variant'), " + ultimo('variant') + ") AS variante,",
  "s.time_created AS desde, s.idle_outcome AS resultado, s.time_busy AS ocupada, s.time_idle AS ociosa, s.time_updated AS escrita,",
  "s.tokens_output + s.tokens_reasoning AS salida,",
  "s.tokens_input + s.tokens_output + s.tokens_reasoning + s.tokens_cache_read + s.tokens_cache_write AS total",
  "FROM session_v2 s WHERE s.id IN (SELECT id FROM arbol) ORDER BY s.time_created",
].join(' ')
const fila = r => [r.hora, r.modelo, r.variante, r.entrada, r.salida, r.leida, r.escrita]
const registro = db.prepare(POR_HORA + FILAS + ' AND time_created >= ?' + AGRUPAR).all(ahora - Number(horas) * 3600000).map(fila)
let porDia
if (dias === '0') {
  const ayer = new Date(ahora)
  ayer.setDate(ayer.getDate() - 1)
  ayer.setHours(0, 0, 0, 0)
  porDia = db.prepare(POR_DIA + FILAS + ' AND time_created >= ?' + AGRUPAR).all(ayer.getTime()).map(fila)
} else {
  porDia = db.prepare(POR_DIA + FILAS + AGRUPAR).all().map(fila)
}
const ids = new Set()
try {
  for (const linea of fs.readFileSync(vinculos, 'utf8').split(/\r?\n/)) {
    try {
      const v = JSON.parse(linea)
      if (claude !== '' && v && v.claude === claude && typeof v.opencode === 'string') ids.add(v.opencode)
    } catch {
      // Una línea rota se salta.
    }
  }
} catch (e) {
  // Sin archivo no hay vínculos; si existe y no se puede leer, se avisa y lo demás sale igual.
  if (e.code !== 'ENOENT') process.stderr.write('vinculos-ilegibles')
}
let sesion = []
let agentes = []
if (ids.size > 0) {
  const lista = JSON.stringify([...ids])
  sesion = db.prepare(ARBOL + ' ' + POR_HORA + FILAS + ' AND session_id IN (SELECT id FROM arbol)' + AGRUPAR).all(lista).map(fila)
  const filas = db.prepare(AGENTES).all(lista)
  const corte = ahora - 15 * 60000
  const porId = new Map(filas.map(f => [f.id, f]))
  const activas = new Set()
  for (const f of filas) {
    if (f.escrita < corte) continue
    for (let p = f; p && !activas.has(p.id); p = porId.get(p.padre)) activas.add(p.id)
  }
  agentes = filas.map(f => {
    const abierta = f.resultado === null || (f.ocupada !== null && f.ocupada > (f.ociosa ?? -1))
    const corriendo = abierta && activas.has(f.id)
    const estado = corriendo ? 'corriendo' : !abierta && f.resultado === 'succeeded' ? 'listo' : 'fallo'
    const fin = corriendo ? null : abierta ? f.escrita : (f.ociosa ?? f.escrita)
    return { id: f.id, titulo: f.titulo, modelo: f.modelo, variante: f.variante, desde: f.desde, fin, estado, salida: f.salida, total: f.total }
  })
}
process.stdout.write(JSON.stringify({ registro, sesion, agentes, porDia }))
`

/**
 * Argumentos de `node -e` que leen la base de opencode con el código de `CODIGO`; con `conDias`
 * en `false` pide en `porDia` solo ayer y hoy.
 */
export function comando(base: string, vinculos: string, claude: string, horas: number, conDias = true): string[] {
  return ['node', '-e', CODIGO, base, vinculos, claude, String(horas), conDias ? '1' : '0']
}

type AgenteCrudo = {
  id: string
  titulo: string
  modelo: string
  variante: string | null
  desde: number
  fin: number | null
  estado: AgenteOpencode['estado']
  salida: number
  total: number
}

function esNumero(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isFinite(valor)
}

function aRegistro(filas: unknown[]): RegistroOpencode | null {
  const registro: RegistroOpencode = {}
  for (const fila of filas) {
    if (!Array.isArray(fila) || fila.length !== 7) return null

    const [hora, modelo, variante, entrada, salida, leida, escrita] = fila
    if (!esNumero(hora) || typeof modelo !== 'string') return null
    if (variante !== null && typeof variante !== 'string') return null
    if (!esNumero(entrada) || !esNumero(salida) || !esNumero(leida) || !esNumero(escrita)) return null

    const porHora = registro[String(hora)] ?? {}
    const clave = `${nombreModelo(modelo)}|${nombreEsfuerzo(variante)}`
    const previas = porHora[clave] ?? [0, 0, 0, 0]
    porHora[clave] = [previas[0] + entrada, previas[1] + salida, previas[2] + leida, previas[3] + escrita]
    registro[String(hora)] = porHora
  }

  return registro
}

function leerAgente(valor: unknown): AgenteCrudo | null {
  if (typeof valor !== 'object' || valor === null) return null

  const agente = valor as Record<string, unknown>
  if (typeof agente.id !== 'string' || agente.id === '') return null
  if (typeof agente.titulo !== 'string' || typeof agente.modelo !== 'string') return null
  if (agente.variante !== null && typeof agente.variante !== 'string') return null
  if (!esNumero(agente.desde)) return null
  if (agente.fin !== null && !esNumero(agente.fin)) return null
  if (agente.estado !== 'corriendo' && agente.estado !== 'listo' && agente.estado !== 'fallo') return null
  if (!esNumero(agente.salida) || !esNumero(agente.total)) return null

  return {
    id: agente.id,
    titulo: agente.titulo,
    modelo: agente.modelo,
    variante: agente.variante,
    desde: agente.desde,
    fin: agente.fin,
    estado: agente.estado,
    salida: agente.salida,
    total: agente.total,
  }
}

/** Aviso cuando la base de opencode no se pudo leer por un fallo sin causa más específica. */
export const FALLO_LECTURA = 'opencode: no se pudo leer su base; se reintenta cada minuto'

/** Aviso cuando el proceso que lee la base de opencode no arrancó o pasó el tope de tiempo. */
export const FALLO_PROCESO = 'opencode: node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal'

/** Aviso cuando la base de opencode tiene otras tablas o columnas de las esperadas. */
export const FALLO_ESQUEMA = 'opencode: su base no tiene el formato esperado; actualiza opencode y panel-opencode'

/** Aviso cuando otro proceso mantiene ocupada la base de opencode más de 5 s. */
export const FALLO_OCUPADA = 'opencode: su base está ocupada por otro proceso; se reintenta cada minuto'

/** Aviso cuando la base de opencode está dañada. */
export const FALLO_DANADA = 'opencode: su base está dañada; ciérralo y ábrelo de nuevo, y si sigue, restaura opencode.db de una copia'

/** Aviso cuando existe el archivo de vínculos de opencode pero no se puede leer. */
export const FALLO_VINCULOS = 'opencode: no se pudo leer opencode-sesiones.jsonl; faltan sus agentes en esta sesión; revisa los permisos del archivo'

/** Devuelve `FALLO_VINCULOS` si `stderr` trae la marca `vinculos-ilegibles`, aunque venga con otros avisos; si no, `null`. */
export function avisoDeVinculos(stderr: string): string | null {
  if (stderr.includes('vinculos-ilegibles')) return FALLO_VINCULOS

  return null
}

/**
 * Explica por qué falló la lectura de la base de opencode según su `stderr`: un `node` sin
 * `node:sqlite` o sin `db.function`, una base que no se puede abrir (con `base`, la ruta que nombra
 * el aviso), una base con otro esquema (tabla o columna inexistente), una base ocupada por otro
 * proceso, una base dañada o el aviso genérico de `FALLO_LECTURA`.
 */
export function causaDeFallo(stderr: string, base = '~/.local/share/opencode/opencode.db'): string {
  if (
    stderr.includes('ERR_UNKNOWN_BUILTIN_MODULE') ||
    stderr.includes('No such built-in module') ||
    /db\.function is not a function/.test(stderr)
  ) {
    return 'opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)'
  }
  if (stderr.includes('unable to open database file')) {
    return `opencode: no se pudo abrir ${base}; abre opencode una vez para crearla`
  }
  if (/no such (table|column)/i.test(stderr)) return FALLO_ESQUEMA
  if (/database (table )?is locked/i.test(stderr)) return FALLO_OCUPADA
  if (/database disk image is malformed|file is not a database/i.test(stderr)) return FALLO_DANADA

  return FALLO_LECTURA
}

/** Valida la salida JSON del proceso que lee opencode y la convierte al formato del estado; cualquier forma inválida da `null`. */
export function leerDatos(salida: string): DatosOpencode | null {
  let crudo: unknown
  try {
    crudo = JSON.parse(salida)
  } catch {
    return null
  }
  if (typeof crudo !== 'object' || crudo === null) return null

  const { registro, sesion, agentes, porDia } = crudo as Record<string, unknown>
  if (!Array.isArray(registro) || !Array.isArray(sesion) || !Array.isArray(agentes)) return null
  if (porDia !== undefined && !Array.isArray(porDia)) return null

  const convertidoRegistro = aRegistro(registro)
  const convertidaSesion = aRegistro(sesion)
  const convertidoPorDia = porDia === undefined ? {} : aRegistro(porDia)
  if (convertidoRegistro === null || convertidaSesion === null || convertidoPorDia === null) return null

  const lista: AgenteOpencode[] = []
  for (const valor of agentes) {
    const agente = leerAgente(valor)
    if (agente === null) return null

    lista.push({
      id: agente.id,
      titulo: agente.titulo,
      modelo: nombreModelo(agente.modelo),
      esfuerzo: nombreEsfuerzo(agente.variante),
      desde: agente.desde,
      ...(agente.fin === null ? {} : { fin: agente.fin }),
      estado: agente.estado,
      salida: agente.salida,
      total: agente.total,
    })
  }

  return { registro: convertidoRegistro, sesion: convertidaSesion, agentes: lista, porDia: convertidoPorDia, horas: HORAS_REGISTRO }
}
