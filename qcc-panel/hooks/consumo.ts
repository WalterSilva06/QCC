// Tokens del periodo por modelo y esfuerzo y por tramo. Puro: sin `$`, para poder probarlo solo.

import type { Actividad, AgenteOpencode, Consumo, DatosOpencode, FilaConsumo, Periodo, RegistroOpencode, Tramo, Unidad } from '../types'

const HORA = 3_600_000
const DIA = 24 * HORA
const SEMANA = 7 * DIA

/**
 * Lo que se guarda por sesión: hora (ms, inicio de la hora) → clave → cuatro cuentas. La clave es
 * `modelo|esfuerzo` para el hilo principal o `modelo|esfuerzo|sub` para un subagente.
 */
export type Registro = Record<string, Record<string, Cuentas>>

/** `[entrada sin caché, salida, leída de caché, escrita en caché]`, como las informa la API. */
export type Cuentas = [number, number, number, number]

export type Uso = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null
}

export type NivelEsfuerzo = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number | undefined

export const PREFIJO = 'uso:'

/** Prefijo de las claves del archivo mensual: `archivo:AAAA-MM:<sesión>`; también se leen las `archivo:AAAA-MM`, con varias sesiones. */
export const PREFIJO_ARCHIVO = 'archivo:'

/** `AAAA-MM` del mes local de `ms`. */
export function mesDe(ms: number): string {
  const f = new Date(ms)

  return `${String(f.getFullYear()).padStart(4, '0')}-${String(f.getMonth() + 1).padStart(2, '0')}`
}

/** Todos los `AAAA-MM` desde el mes de `desde` hasta el de `hasta`, ambos incluidos. */
export function mesesEnRango(desde: number, hasta: number): string[] {
  const inicio = new Date(desde)
  const fin = new Date(hasta)
  const meses: string[] = []
  let anio = inicio.getFullYear()
  let mes = inicio.getMonth()
  while (anio < fin.getFullYear() || (anio === fin.getFullYear() && mes <= fin.getMonth())) {
    meses.push(`${String(anio).padStart(4, '0')}-${String(mes + 1).padStart(2, '0')}`)
    mes += 1
    if (mes > 11) {
      mes = 0
      anio += 1
    }
  }

  return meses
}

/** Lo que tenga más de esto pasa al archivo mensual al abrir una sesión. */
export const RETENCION_MS = 15 * DIA

/** `modelo|esfuerzo` para el hilo principal (igual que los datos viejos) y `modelo|esfuerzo|sub` para un subagente. */
export function clave(modelo: string, esfuerzo: NivelEsfuerzo, subagente = false): string {
  return `${modelo}|${esfuerzo === undefined ? '' : String(esfuerzo)}${subagente ? '|sub' : ''}`
}

export function inicioDeHora(t: number): number {
  return Math.floor(t / HORA) * HORA
}

/** Suma un uso al registro de la sesión, en la hora de `t`. Devuelve un registro nuevo. */
export function anotar(r: Registro, t: number, k: string, u: Uso): Registro {
  const hora = String(inicioDeHora(t))
  const antes = r[hora]?.[k] ?? [0, 0, 0, 0]
  const despues: Cuentas = [
    antes[0] + u.input_tokens,
    antes[1] + u.output_tokens,
    antes[2] + u.cache_read_input_tokens,
    antes[3] + u.cache_creation_input_tokens,
  ]

  return { ...r, [hora]: { ...r[hora], [k]: despues } }
}

/** Lo que vuelve del store es JSON de otro proceso: se acepta solo con la forma esperada. */
export function comoRegistro(x: unknown): Registro {
  if (typeof x !== 'object' || x === null) return {}
  const r: Registro = {}
  for (const [hora, porClave] of Object.entries(x)) {
    if (!Number.isFinite(Number(hora)) || typeof porClave !== 'object' || porClave === null) continue
    const limpio: Record<string, Cuentas> = {}
    for (const [k, c] of Object.entries(porClave)) {
      if (Array.isArray(c) && c.length === 4 && c.every(n => typeof n === 'number' && Number.isFinite(n))) {
        limpio[k] = [c[0], c[1], c[2], c[3]]
      }
    }
    r[hora] = limpio
  }

  return r
}

// shortcut: el archivo guarda un registro por día y nunca se compacta; juntar los meses viejos en uno solo por mes si llega a pesar
/** Separa de `r` las horas anteriores a `corte` en días locales (clave: inicio del día) con las cuentas sumadas. */
export function archivar(r: Registro, corte: number): { quedan: Registro | null; dias: Registro } {
  const quedan: Registro = {}
  const dias: Registro = {}
  let huboViejas = false

  for (const [hora, porClave] of Object.entries(r)) {
    const h = Number(hora)
    if (h < corte) {
      huboViejas = true
      const dia = String(inicioDeDia(h))
      const acumulado = dias[dia] ?? {}
      for (const [k, c] of Object.entries(porClave)) {
        const antes = acumulado[k] ?? [0, 0, 0, 0]
        acumulado[k] = [antes[0] + c[0], antes[1] + c[1], antes[2] + c[2], antes[3] + c[3]]
      }
      dias[dia] = acumulado
    } else {
      quedan[hora] = porClave
    }
  }

  if (!huboViejas) return { quedan: Object.keys(r).length === 0 ? null : r, dias: {} }

  return { quedan: Object.keys(quedan).length === 0 ? null : quedan, dias }
}

/** Las horas de `r` anteriores a la más vieja de `uso`; si `uso` está vacío, todas. */
export function horasAnteriores(r: Registro, uso: Registro): Registro {
  const masVieja = Math.min(...Object.keys(uso).map(Number))

  return Object.fromEntries(Object.entries(r).filter(([hora]) => Number(hora) < masVieja))
}

/** Valida el archivo mensual: `sesiónId → comoRegistro(valor)`, sin sesiones vacías ni valores que no sean objeto. */
export function comoArchivo(x: unknown): Record<string, Registro> {
  if (!esObjetoPlano(x)) return {}
  const archivo: Record<string, Registro> = {}
  for (const [sesion, valor] of Object.entries(x)) {
    if (!esObjetoPlano(valor)) continue
    const registro = comoRegistro(valor)
    const conDatos: Registro = {}
    for (const [hora, porClave] of Object.entries(registro)) {
      if (Object.keys(porClave).length > 0) conDatos[hora] = porClave
    }
    if (Object.keys(conDatos).length > 0) archivo[sesion] = conDatos
  }

  return archivo
}

/**
 * El registro de `uso` más los días del `archivo` que terminan antes de la hora más vieja de
 * `uso`; si `uso` está vacío entran todos. Las claves repetidas se suman.
 */
export function conArchivo(uso: Registro, archivo: Registro): Registro {
  const claves = Object.keys(uso).map(Number).filter(Number.isFinite)
  const masVieja = claves.length === 0 ? null : Math.min(...claves)
  const resultado: Registro = {}
  for (const [clave, porClave] of Object.entries(uso)) {
    const copia: Record<string, Cuentas> = {}
    for (const [k, c] of Object.entries(porClave)) copia[k] = [c[0], c[1], c[2], c[3]]
    resultado[clave] = copia
  }
  for (const [clave, porClave] of Object.entries(archivo)) {
    const d = Number(clave)
    if (!Number.isFinite(d)) continue
    if (masVieja !== null) {
      const f = new Date(d)
      const finDia = new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1).getTime()
      if (finDia > masVieja) continue
    }
    const acumulado = resultado[clave] ?? {}
    for (const [k, c] of Object.entries(porClave)) {
      const antes = acumulado[k] ?? [0, 0, 0, 0]
      acumulado[k] = [antes[0] + c[0], antes[1] + c[1], antes[2] + c[2], antes[3] + c[3]]
    }
    resultado[clave] = acumulado
  }

  return resultado
}

/**
 * Dónde empieza «esta semana»: la ventana del límite semanal (su reinicio menos 7 días),
 * para que las cifras se lean junto a ese %. Sin ese límite, los últimos 7 días.
 */
export function inicioSemana(limites: readonly { kind: string; resetsAt?: string }[], ahora: number): number {
  const reinicio = Date.parse(limites.find(l => l.kind === 'seven_day')?.resetsAt ?? '')
  if (Number.isFinite(reinicio) && reinicio > ahora) return reinicio - SEMANA

  return ahora - SEMANA
}

/** El rango de un periodo: lo que acotan filas y total, y lo que cubren los tramos del gráfico. */
export type Rango = {
  desde: number
  hasta: number
  unidad: Unidad
  tramoDesde: number
  tramoHasta: number
  anterior: { desde: number; hasta: number } | null
}

/**
 * Rango local de `periodo` para `ahora`: `desde`/`hasta` acotan filas y total, y
 * `tramoDesde`/`tramoHasta` cubren los tramos del gráfico. `primero` es el dato más viejo.
 */
export function rangoPeriodo(
  periodo: Periodo,
  limites: readonly { kind: string; resetsAt?: string }[],
  ahora: number,
  primero: number | null,
): Rango {
  const f = new Date(ahora)
  const y = f.getFullYear()
  const m = f.getMonth()
  const d = f.getDate()

  if (periodo === 'hoy') {
    const desde = new Date(y, m, d).getTime()

    return {
      desde,
      hasta: ahora,
      unidad: 'hora',
      tramoDesde: desde,
      tramoHasta: new Date(y, m, d + 1).getTime() - 1,
      anterior: {
        desde: new Date(y, m, d - 1).getTime(),
        hasta: new Date(y, m, d - 1, f.getHours(), f.getMinutes(), f.getSeconds(), f.getMilliseconds()).getTime(),
      },
    }
  }

  if (periodo === 'semana') {
    const desde = inicioSemana(limites, ahora)

    return {
      desde,
      hasta: ahora,
      unidad: 'dia',
      tramoDesde: Math.min(new Date(y, m, d - 6).getTime(), inicioDeDia(desde)),
      tramoHasta: ahora,
      anterior: { desde: desde - SEMANA, hasta: ahora - SEMANA },
    }
  }

  if (periodo === 'mes') {
    const desde = new Date(y, m, 1).getTime()
    const desdeAnterior = new Date(y, m - 1, 1).getTime()
    const finAnterior = new Date(y, m, 1).getTime() - 1
    const hastaAnterior = Math.min(
      new Date(y, m - 1, d, f.getHours(), f.getMinutes(), f.getSeconds(), f.getMilliseconds()).getTime(),
      finAnterior,
    )

    return {
      desde,
      hasta: ahora,
      unidad: 'dia',
      tramoDesde: desde,
      tramoHasta: new Date(y, m + 1, 1).getTime() - 1,
      anterior: { desde: desdeAnterior, hasta: hastaAnterior },
    }
  }

  if (periodo === 'anio') {
    const desde = new Date(y, 0, 1).getTime()
    const desdeAnterior = new Date(y - 1, 0, 1).getTime()
    const finAnterior = new Date(y, 0, 1).getTime() - 1
    const hastaAnterior = Math.min(
      new Date(y - 1, m, d, f.getHours(), f.getMinutes(), f.getSeconds(), f.getMilliseconds()).getTime(),
      finAnterior,
    )

    return {
      desde,
      hasta: ahora,
      unidad: 'mes',
      tramoDesde: desde,
      tramoHasta: new Date(y + 1, 0, 1).getTime() - 1,
      anterior: { desde: desdeAnterior, hasta: hastaAnterior },
    }
  }

  const desde = primero ?? ahora
  const inicio = new Date(desde)
  const meses = (y - inicio.getFullYear()) * 12 + (m - inicio.getMonth())

  return {
    desde,
    hasta: ahora,
    unidad: meses > 24 ? 'anio' : 'mes',
    tramoDesde: desde,
    tramoHasta: ahora,
    anterior: null,
  }
}

/**
 * Total del periodo anterior de `rango` en `registros`; `null` si no hay periodo anterior
 * comparable o si el registro empieza después de su inicio. Un día archivado que cruza el corte
 * cuenta en proporción a sus horas transcurridas, porque su detalle por hora ya no existe.
 */
export function compararAnterior(registros: readonly Registro[], rango: Rango, primero: number | null): number | null {
  const anterior = rango.anterior
  if (anterior === null || primero === null || primero > anterior.desde) return null

  const corte = inicioDeDia(rango.hasta - RETENCION_MS)
  let total = 0
  for (const r of registros) {
    for (const [hora, porClave] of Object.entries(r)) {
      const h = Number(hora)
      if (!(h + HORA > anterior.desde && h < anterior.hasta)) continue
      const parte = h < corte && h === inicioDeDia(h) ? Math.min(1, (anterior.hasta - h) / DIA) : 1
      for (const c of Object.values(porClave)) total += (c[0] + c[1] + c[2] + c[3]) * parte
    }
  }

  return Math.round(total)
}

/**
 * `claude-opus-5-5` → «Opus 5.5»; `claude-opus-4-20250514` → «Opus 4» (una fecha de 8 dígitos
 * no es versión menor); `claude-3-5-sonnet-20241022` → «Sonnet 3.5». Sin versión reconocible,
 * solo la familia; sin familia, el id tal cual.
 */
export function familia(modelo: string): string {
  const m = /(opus|sonnet|haiku|fable)/i.exec(modelo)
  if (m?.[1] === undefined) return modelo

  const nombre = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()
  const despues = /^[-_ ]?(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?/.exec(modelo.slice(m.index + m[1].length))
  const antes = /(?:^|[-_ ])(\d{1,2})(?:[-.](\d{1,2}))?[-_ ]$/.exec(modelo.slice(0, m.index))
  const v = despues ?? antes
  if (v?.[1] === undefined) return nombre

  return `${nombre} ${v[1]}${v[2] === undefined ? '' : `.${v[2]}`}`
}

/** `medium` → «medium»; vacío (modelo sin esfuerzo) → «—»; un número sale tal cual. */
export function nombreEsfuerzo(nivel: string): string {
  if (nivel === '') return '—'

  return nivel
}

const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/** `sáb 10`, `mié 7`: nombre corto del día local de `ms` y su número. */
export function etiquetaDia(ms: number): string {
  const f = new Date(ms)

  return `${DIAS_CORTOS[f.getDay()] ?? ''} ${f.getDate()}`
}

/** Comienzo (ms) del día local de `ms`. */
export function inicioDeDia(ms: number): number {
  const f = new Date(ms)
  f.setHours(0, 0, 0, 0)

  return f.getTime()
}

/** Comienzo (ms) del tramo local de `ms` para `unidad`. */
export function inicioDeTramo(ms: number, unidad: Unidad): number {
  if (unidad === 'hora') {
    const dia = inicioDeDia(ms)

    return dia + Math.floor((ms - dia) / HORA) * HORA
  }
  if (unidad === 'dia') return inicioDeDia(ms)
  const f = new Date(ms)

  return unidad === 'mes' ? new Date(f.getFullYear(), f.getMonth(), 1).getTime() : new Date(f.getFullYear(), 0, 1).getTime()
}

/** Inicio del tramo siguiente a `momento`, avanzando por calendario local. */
function siguienteTramo(momento: number, unidad: Unidad): number {
  if (unidad === 'hora') return momento + HORA
  const f = new Date(momento)
  if (unidad === 'dia') return new Date(f.getFullYear(), f.getMonth(), f.getDate() + 1).getTime()

  return unidad === 'mes'
    ? new Date(f.getFullYear(), f.getMonth() + 1, 1).getTime()
    : new Date(f.getFullYear() + 1, 0, 1).getTime()
}

/**
 * Los totales por tramo local, de más viejo a más nuevo y sin huecos (los tramos sin uso
 * valen 0), desde el tramo de `desde` hasta el de `hasta`, ambos incluidos. Avanza por
 * calendario para que un cambio de hora no duplique ni pierda un tramo.
 */
export function porTramo(totales: ReadonlyMap<number, number>, unidad: Unidad, desde: number, hasta: number): Tramo[] {
  if (totales.size === 0) return []
  const inicio = inicioDeTramo(desde, unidad)
  const fin = inicioDeTramo(hasta, unidad)
  const tramos: Tramo[] = []
  for (let t = inicio; t <= fin; t = siguienteTramo(t, unidad)) {
    tramos.push({ inicio: t, total: totales.get(t) ?? 0 })
  }

  return tramos
}

/**
 * Suma los registros de todas las sesiones desde `desde`, por familia de modelo y esfuerzo,
 * de mayor a menor, y por tramo de `unidad` (día local si no se pasan `tramos`). Una hora
 * cuenta entera si termina después de `desde`. Con `ahora`, la lista de tramos llega hasta
 * el tramo de `ahora`.
 */
export function resumir(
  registros: readonly Registro[],
  desde: number,
  ahora?: number,
  tramos?: { unidad: Unidad; desde: number; hasta: number },
): Consumo {
  return resumirCon(registros, desde, ahora, familia, tramos)
}

/** Como `resumir`, con la función que nombra cada modelo; los nombres ya puestos pasan tal cual. */
function resumirCon(
  registros: readonly Registro[],
  desde: number,
  ahora: number | undefined,
  nombreModelo: (modelo: string) => string,
  tramos?: { unidad: Unidad; desde: number; hasta: number },
): Consumo {
  const filas = new Map<string, FilaConsumo>()
  const totales = new Map<number, number>()
  const unidad = tramos?.unidad ?? 'dia'
  let primera: number | null = null

  for (const r of registros) {
    for (const [hora, porClave] of Object.entries(r)) {
      const h = Number(hora)
      if (primera === null || h < primera) primera = h
      if (h + HORA <= desde) continue
      // La hora guardada que cruza el inicio del periodo cuenta entera en el total, así que va al primer tramo.
      const tramo = inicioDeTramo(Math.max(h, desde), unidad)

      for (const [k, c] of Object.entries(porClave)) {
        // `modelo|esfuerzo` (principal) o `modelo|esfuerzo|sub` (subagente).
        const partes = k.split('|')
        const subagente = partes.length >= 3 && partes[partes.length - 1] === 'sub'
        if (subagente) partes.pop()
        const nivel = partes.length > 1 ? (partes.pop() ?? '') : ''
        const modelo = nombreModelo(partes.join('|'))
        const esfuerzo = nombreEsfuerzo(nivel)
        const origen = subagente ? 'subagente' : 'principal'
        const id = `${modelo}|${esfuerzo}|${origen}`
        const fila = filas.get(id) ?? { modelo, esfuerzo, origen, total: 0, salida: 0, cuentas: [0, 0, 0, 0] as Cuentas }
        fila.total += c[0] + c[1] + c[2] + c[3]
        fila.salida += c[1]
        fila.cuentas[0] += c[0]
        fila.cuentas[1] += c[1]
        fila.cuentas[2] += c[2]
        fila.cuentas[3] += c[3]
        filas.set(id, fila)
        totales.set(tramo, (totales.get(tramo) ?? 0) + c[0] + c[1] + c[2] + c[3])
      }
    }
  }

  const lista = [...filas.values()].filter(f => f.total > 0).sort((a, b) => b.total - a.total)
  const cuentas: Cuentas = [0, 0, 0, 0]
  for (const f of lista) {
    cuentas[0] += f.cuentas[0]
    cuentas[1] += f.cuentas[1]
    cuentas[2] += f.cuentas[2]
    cuentas[3] += f.cuentas[3]
  }
  let listaTramos: Tramo[] = []
  if (totales.size > 0) {
    const inicio = tramos?.desde ?? Math.min(...totales.keys())
    const fin = tramos?.hasta ?? Math.max(...totales.keys(), ahora === undefined ? -Infinity : inicioDeTramo(ahora, unidad))
    listaTramos = porTramo(totales, unidad, inicio, fin)
  }

  return {
    desde,
    filas: lista,
    total: lista.reduce((s, f) => s + f.total, 0),
    salida: lista.reduce((s, f) => s + f.salida, 0),
    cuentas,
    registroDesde: primera,
    unidad,
    tramos: listaTramos,
  }
}

/**
 * Junta las filas del mismo modelo y esfuerzo (principal y subagentes) en una sola, de origen
 * `principal`, y las reordena por total. Los totales, las cuentas, los tramos y las fechas no cambian.
 */
export function unirOrigenes(s: Consumo): Consumo {
  const unidas = new Map<string, FilaConsumo>()

  for (const f of s.filas) {
    const id = `${f.modelo}|${f.esfuerzo}`
    const fila = unidas.get(id) ?? { modelo: f.modelo, esfuerzo: f.esfuerzo, origen: 'principal', total: 0, salida: 0, sub: 0, cuentas: [0, 0, 0, 0] as Cuentas }
    fila.total += f.total
    fila.salida += f.salida
    fila.cuentas[0] += f.cuentas[0]
    fila.cuentas[1] += f.cuentas[1]
    fila.cuentas[2] += f.cuentas[2]
    fila.cuentas[3] += f.cuentas[3]
    if (f.origen === 'subagente') fila.sub = (fila.sub ?? 0) + f.total
    unidas.set(id, fila)
  }

  return { ...s, filas: [...unidas.values()].sort((a, b) => b.total - a.total) }
}

/**
 * Junta en una fila «otros» un grupo de filas, con sus totales, cuentas y `sub` sumados.
 */
function juntarFilas(filas: readonly FilaConsumo[]): FilaConsumo {
  const cuentas: Cuentas = [0, 0, 0, 0]
  for (const f of filas) {
    cuentas[0] += f.cuentas[0]
    cuentas[1] += f.cuentas[1]
    cuentas[2] += f.cuentas[2]
    cuentas[3] += f.cuentas[3]
  }
  const otras: FilaConsumo = {
    modelo: 'otros',
    esfuerzo: '—',
    origen: 'principal',
    total: filas.reduce((s, f) => s + f.total, 0),
    salida: filas.reduce((s, f) => s + f.salida, 0),
    cuentas,
  }
  if (filas.some(f => f.sub !== undefined)) otras.sub = filas.reduce((s, f) => s + (f.sub ?? 0), 0)

  return otras
}

/**
 * Junta al final en una fila «otros» las filas con menos del `minimo` del total del periodo (con
 * menos de dos no junta nada) y, con `tope`, las que sobren de ese número de filas: conserva las
 * `tope - 1` primeras y junta el resto con la fila «otros» si ya existe. Nunca devuelve más de
 * `tope` filas. No muta el consumo de entrada.
 */
export function juntarOtros(consumo: Consumo | null, minimo = 0.005, tope?: number): Consumo | null {
  if (consumo === null || consumo.total <= 0) return consumo
  const chicas = consumo.filas.filter(f => f.total / consumo.total < minimo)
  const juntadas = chicas.length >= 2
  const base = juntadas
    ? [...consumo.filas.filter(f => f.total / consumo.total >= minimo), juntarFilas(chicas)]
    : [...consumo.filas]
  if (tope === undefined || tope < 2 || base.length <= tope) return juntadas ? { ...consumo, filas: base } : consumo
  const filas = [...base.slice(0, tope - 1), juntarFilas(base.slice(tope - 1))]

  return { ...consumo, filas }
}

/** `true` si `x` es un objeto plano (no null, no arreglo). */
function esObjetoPlano(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

/** Valida las cuentas de un uso: cuatro números finitos no negativos. */
function cuentasValidas(c: unknown): c is [number, number, number, number] {
  return Array.isArray(c) && c.length === 4 && c.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)
}

/** Copia las horas y modelos válidos de un registro de opencode; descarta el resto. */
function registroOpencodeValido(x: unknown): RegistroOpencode | null {
  if (!esObjetoPlano(x)) return null
  const r: RegistroOpencode = {}
  for (const [hora, porClave] of Object.entries(x)) {
    if (!Number.isFinite(Number(hora)) || !esObjetoPlano(porClave)) continue
    const limpio: Record<string, [number, number, number, number]> = {}
    for (const [k, c] of Object.entries(porClave)) {
      if (cuentasValidas(c)) limpio[k] = [c[0], c[1], c[2], c[3]]
    }
    if (Object.keys(limpio).length > 0) r[hora] = limpio
  }

  return r
}

/** Copia un agente de opencode válido; `null` si le falta o sobra un campo con forma incorrecta. */
function agenteOpencodeValido(x: unknown): AgenteOpencode | null {
  if (!esObjetoPlano(x)) return null
  const { id, titulo, modelo, esfuerzo, desde, fin, estado, salida, total } = x
  if (typeof id !== 'string' || typeof titulo !== 'string' || typeof modelo !== 'string' || typeof esfuerzo !== 'string') return null
  if (typeof desde !== 'number' || !Number.isFinite(desde)) return null
  if (estado !== 'corriendo' && estado !== 'listo' && estado !== 'fallo') return null
  if (typeof salida !== 'number' || !Number.isFinite(salida) || typeof total !== 'number' || !Number.isFinite(total)) return null
  if (fin !== undefined && (typeof fin !== 'number' || !Number.isFinite(fin))) return null
  const agente: AgenteOpencode = { id, titulo, modelo, esfuerzo, desde, estado, salida, total }
  if (fin !== undefined) agente.fin = fin

  return agente
}

/** Valida y copia la lista de agentes de opencode de `valor`; `null` si `valor` o `agentes` no tienen la forma esperada. */
export function leerAgentesOpencode(valor: unknown): AgenteOpencode[] | null {
  if (!esObjetoPlano(valor) || !Array.isArray(valor.agentes)) return null
  const agentes: AgenteOpencode[] = []
  for (const a of valor.agentes) {
    const limpio = agenteOpencodeValido(a)
    if (limpio !== null) agentes.push(limpio)
  }

  return agentes
}

/**
 * Lee los datos que deja la extensión panel-opencode; `null` si no tienen la forma esperada.
 * Con `conHistorial` en `false` valida `registro` sin copiarlo (queda `{}`) y no lee `porDia`.
 */
export function leerDatosOpencode(valor: unknown, conHistorial = true): DatosOpencode | null {
  if (!esObjetoPlano(valor)) return null
  let registro: RegistroOpencode | null
  if (conHistorial) {
    registro = registroOpencodeValido(valor.registro)
  } else {
    registro = esObjetoPlano(valor.registro) ? {} : null
  }
  const sesion = registroOpencodeValido(valor.sesion)
  const agentes = leerAgentesOpencode(valor)
  if (registro === null || sesion === null || agentes === null) return null
  const datos: DatosOpencode = { registro, sesion, agentes }
  if (conHistorial) {
    const porDia = valor.porDia === undefined ? null : registroOpencodeValido(valor.porDia)
    if (porDia !== null) datos.porDia = porDia
  }
  if (typeof valor.horas === 'number' && Number.isFinite(valor.horas) && valor.horas > 0) datos.horas = valor.horas

  return datos
}

/**
 * Suma las filas de opencode al consumo de Claude desde `desde`, sin pasar los nombres de
 * opencode por `familia`; devuelve el consumo combinado y los totales de cada origen. Con
 * `tramos`, arma los tramos del gráfico en esa unidad y rango.
 */
export function conOpencode(
  base: Consumo | null,
  registro: RegistroOpencode | null | undefined,
  origen: 'directo' | 'sub',
  desde: number,
  ahora: number,
  tramos?: { unidad: Unidad; desde: number; hasta: number },
): { semana: Consumo | null, claude: number, opencode: number } {
  const claude = base?.total ?? 0
  const sinOpencode = { semana: base, claude, opencode: 0 }
  if (registro === null || registro === undefined) return sinOpencode

  const recorte: Registro = {}
  for (const [hora, porClave] of Object.entries(registro)) {
    const h = Number(hora)
    if (!Number.isFinite(h) || h + HORA <= desde) continue
    const limpio: Record<string, Cuentas> = {}
    for (const [k, c] of Object.entries(porClave)) {
      if (!cuentasValidas(c)) continue
      const claveFila = origen === 'sub' ? `${k}|sub` : k
      limpio[claveFila] = [c[0], c[1], c[2], c[3]]
    }
    if (Object.keys(limpio).length > 0) recorte[hora] = limpio
  }
  if (Object.keys(recorte).length === 0) return sinOpencode

  const semanaOpencode = resumirCon([recorte], desde, ahora, m => m, tramos)
  // La barra pinta el tramo de subagentes con `sub`, que en la base pone `unirOrigenes`.
  for (const f of semanaOpencode.filas) if (f.origen === 'subagente') f.sub = f.total
  if (semanaOpencode.total === 0) return sinOpencode
  if (base === null) return { semana: semanaOpencode, claude: 0, opencode: semanaOpencode.total }

  const filas = new Map<string, FilaConsumo>()
  for (const f of base.filas) filas.set(`${f.modelo}|${f.esfuerzo}|${f.origen}`, { ...f, cuentas: [...f.cuentas] as Cuentas })
  for (const f of semanaOpencode.filas) {
    const id = `${f.modelo}|${f.esfuerzo}|${f.origen}`
    const previa = filas.get(id)
    if (previa === undefined) filas.set(id, { ...f, cuentas: [...f.cuentas] as Cuentas })
    else {
      previa.total += f.total
      previa.salida += f.salida
      previa.sub = (previa.sub ?? 0) + (f.sub ?? 0)
      previa.cuentas[0] += f.cuentas[0]
      previa.cuentas[1] += f.cuentas[1]
      previa.cuentas[2] += f.cuentas[2]
      previa.cuentas[3] += f.cuentas[3]
    }
  }
  const lista = [...filas.values()].sort((a, b) => b.total - a.total)

  const totales = new Map<number, number>()
  for (const t of base.tramos) totales.set(t.inicio, (totales.get(t.inicio) ?? 0) + t.total)
  for (const t of semanaOpencode.tramos) totales.set(t.inicio, (totales.get(t.inicio) ?? 0) + t.total)
  const listaTramos = tramos !== undefined
    ? porTramo(totales, tramos.unidad, tramos.desde, tramos.hasta)
    : [...totales.entries()].sort((a, b) => a[0] - b[0]).map(([inicio, total]) => ({ inicio, total }))

  const fechas = [base.registroDesde, semanaOpencode.registroDesde].filter((x): x is number => x !== null)
  const registroDesde = fechas.length > 0 ? Math.min(...fechas) : null

  return {
    semana: {
      desde: base.desde,
      filas: lista,
      total: claude + semanaOpencode.total,
      salida: base.salida + semanaOpencode.salida,
      cuentas: [
        base.cuentas[0] + semanaOpencode.cuentas[0],
        base.cuentas[1] + semanaOpencode.cuentas[1],
        base.cuentas[2] + semanaOpencode.cuentas[2],
        base.cuentas[3] + semanaOpencode.cuentas[3],
      ],
      registroDesde,
      unidad: tramos?.unidad ?? base.unidad,
      tramos: listaTramos,
    },
    claude,
    opencode: semanaOpencode.total,
  }
}

/** Las claves «modelo|esfuerzo» de las filas que vienen de un registro de opencode; ignora el tramo `sub`. */
export function clavesDeOpencode(registro: RegistroOpencode | null | undefined): Set<string> {
  const claves = new Set<string>()
  for (const porClave of Object.values(registro ?? {})) {
    for (const k of Object.keys(porClave)) {
      const partes = k.split('|')
      if (partes.length >= 3 && partes[partes.length - 1] === 'sub') partes.pop()
      const esfuerzo = partes.length > 1 ? (partes.pop() ?? '') : ''
      claves.add(`${partes.join('|')}|${nombreEsfuerzo(esfuerzo)}`)
    }
  }

  return claves
}

/** `true` si el consumo tiene la forma vigente (cuentas y tramos propios y en cada fila); una de versión anterior se trata como `null`. */
export function esConsumoVigente(c: Consumo | null | undefined): c is Consumo {
  if (typeof c !== 'object' || c === null) return false
  const forma = c as unknown as { cuentas?: unknown; tramos?: unknown; filas?: unknown }
  if (!Array.isArray(forma.cuentas) || !Array.isArray(forma.tramos) || !Array.isArray(forma.filas)) return false

  return forma.filas.every(fila => typeof fila === 'object' && fila !== null && Array.isArray((fila as { cuentas?: unknown }).cuentas))
}

/** Cálculo de la vista de Consumo: la semana unida, su rango y la comparación con el periodo anterior */
export function vistaConsumo(
  sem: Consumo | null,
  datos: DatosOpencode | null,
  per: Periodo,
  limites: readonly { kind: string; resetsAt?: string }[],
  t: number,
): { vista: Consumo | null; semUnida: Consumo | null; registroOp: RegistroOpencode | undefined; rango: Rango } {
  const semUnida = sem === null ? null : unirOrigenes(sem)
  const clavesPorDia = datos?.porDia !== undefined ? Object.keys(datos.porDia).map(Number) : []
  let primero = sem?.registroDesde ?? null
  if (per === 'todo' && clavesPorDia.length > 0) {
    const masViejo = Math.min(...clavesPorDia)
    primero = primero === null ? masViejo : Math.min(primero, masViejo)
  }
  const rango = rangoPeriodo(per, limites, t, primero)
  const registroOp = per === 'hoy' || per === 'semana' ? datos?.registro : datos?.porDia
  const conOp = conOpencode(semUnida, registroOp, 'directo', rango.desde, t, {
    unidad: rango.unidad,
    desde: rango.tramoDesde,
    hasta: rango.tramoHasta,
  })
  const baseVista = conOp.semana
  let vista: Consumo | null = null
  if (semUnida !== null && baseVista !== null) {
    const anteriorClaude = semUnida?.anterior
    let anterior: number | undefined
    if (typeof anteriorClaude === 'number') {
      if (registroOp === undefined) {
        anterior = anteriorClaude
      } else {
        const primeroOp =
          per === 'hoy' || per === 'semana' ? t - (datos?.horas ?? 192) * 3_600_000 : Number.NEGATIVE_INFINITY
        const anteriorOp = compararAnterior([comoRegistro(registroOp)], rango, primeroOp)
        if (anteriorOp !== null) anterior = anteriorClaude + anteriorOp
      }
    }
    const origenDesde =
      (per === 'anio' || per === 'todo') && semUnida.registroDesde !== null && clavesPorDia.length > 0
        ? { claude: semUnida.registroDesde, opencode: Math.min(...clavesPorDia) }
        : undefined
    vista = {
      ...baseVista,
      periodo: per,
      ...(anterior !== undefined ? { anterior } : {}),
      ...(semUnida.sesiones !== undefined ? { sesiones: semUnida.sesiones } : {}),
      ...(semUnida.respuestas !== undefined ? { respuestas: semUnida.respuestas } : {}),
      ...(semUnida.otraCuenta !== undefined ? { otraCuenta: semUnida.otraCuenta } : {}),
      ...(origenDesde !== undefined ? { origenDesde } : {}),
    }
  }

  return { vista, semUnida, registroOp, rango }
}

/** Cuánto vale una espera (respuesta que pidió una herramienta) antes de darla por perdida: 30 min. */
export const ESPERA_MAX_MS = 30 * 60_000

/**
 * El id de una fila de la tabla: el mismo que forma `resumir` con `familia`,
 * `nombreEsfuerzo` y el origen (`principal` o `subagente`).
 */
export function idFila(modeloId: string, esfuerzo: NivelEsfuerzo, subagente: boolean): string {
  return `${familia(modeloId)}|${nombreEsfuerzo(esfuerzo === undefined ? '' : String(esfuerzo))}|${subagente ? 'subagente' : 'principal'}`
}

/** El id de una fila ya resumida; coincide con `idFila` de las peticiones que la formaron. */
export function idDeFila(f: FilaConsumo): string {
  return `${f.modelo}|${f.esfuerzo}|${f.origen}`
}

/**
 * Los ids de actividad de una fila: uno si no está unida (`sub` sin definir); si está unida, el de
 * `principal` si le queda algo y el de `subagente` si tiene `sub`, en ese orden.
 */
export function idsDeActividad(f: FilaConsumo): string[] {
  if (f.sub === undefined) return [idDeFila(f)]

  const ids: string[] = []
  if (f.total - f.sub > 0) ids.push(`${f.modelo}|${f.esfuerzo}|principal`)
  if (f.sub > 0) ids.push(`${f.modelo}|${f.esfuerzo}|subagente`)

  return ids
}

/** Una petición al modelo sale: una más en vuelo y ya no espera. Devuelve una actividad nueva. */
export function iniciarPeticion(a: Actividad, id: string, t: number): Actividad {
  return { ...a, [id]: { enVuelo: (a[id]?.enVuelo ?? 0) + 1, pendiente: false, desde: t } }
}

/**
 * Una petición termina (o falla): una menos en vuelo, nunca por debajo de 0.
 * Si su respuesta pidió una herramienta, la fila queda pendiente de otra petición.
 */
export function terminarPeticion(a: Actividad, id: string, t: number, pideHerramienta: boolean): Actividad {
  return { ...a, [id]: { enVuelo: Math.max(0, (a[id]?.enVuelo ?? 0) - 1), pendiente: pideHerramienta, desde: t } }
}

/** Quita toda espera (el turno del hilo principal terminó), salvo la de las filas `conservar`; no toca lo que sigue en vuelo. */
export function limpiarPendientes(a: Actividad, conservar: readonly string[] = []): Actividad {
  return Object.fromEntries(Object.entries(a).map(([id, f]) => [id, conservar.includes(id) ? f : { ...f, pendiente: false }]))
}

/**
 * `activo`: la fila tiene una petición en curso. `espera`: su última respuesta pidió una herramienta
 * (cualquiera, no solo un subagente) y aún no empezó la siguiente petición de esa fila, hace menos
 * de `ESPERA_MAX_MS`. Si no, `inactivo`.
 */
export function estadoActividad(a: Actividad, id: string, ahora: number): 'activo' | 'espera' | 'inactivo' {
  const f = a[id]
  if (f === undefined) return 'inactivo'
  if (f.enVuelo > 0) return 'activo'

  return f.pendiente && ahora - f.desde <= ESPERA_MAX_MS ? 'espera' : 'inactivo'
}

/** El estado del glifo de actividad (● ◐ ○) de una fila: `activo` si algún id lo está; si no, `espera` si alguno espera; si no, `inactivo`. */
export function estadoDeFila(a: Actividad, ids: string[], ahora: number): 'activo' | 'espera' | 'inactivo' {
  const estados = ids.map(id => estadoActividad(a, id, ahora))
  if (estados.includes('activo')) return 'activo'

  return estados.includes('espera') ? 'espera' : 'inactivo'
}
