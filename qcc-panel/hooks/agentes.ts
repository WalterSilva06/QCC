// Pestaña «Agentes»: los subagentes vistos en la sesión (con sus herramientas) y los archivos que se editaron. Puro: sin `$`, para poder probarlo solo.

import type { AgenteOpencode, AgenteVisto, ArchivoTocado } from '../types'
import { duracion, tokens } from './formato'
import { familia, nombreEsfuerzo } from './consumo'

/** Cuántos agentes se guardan: al pasarse se cae el terminado más viejo o, si ninguno terminó, el más viejo de todos. */
export const TOPE_AGENTES = 40

/** Cuántos archivos distintos se muestran: los más recientes. */
export const TOPE_ARCHIVOS = 10

/** Una línea de agente de la pestaña: glifo y color de su estado (`●` en curso, `◐` espera su tarea de fondo, `✓` listo, `✗` fallo), rol, descripción, la cola con el tiempo y las herramientas, y el detalle con los tokens y el modelo ('' si no hay). */
export type LineaAgente = {
  glifo: '●' | '◐' | '✓' | '✗'
  color: 'success' | 'warning' | 'subtle' | 'error'
  rol: string
  descripcion: string
  cola: string
  detalle: string
}

/** El uso de una respuesta, como lo cuenta Claude Code. */
type UsoAgente = {
  input_tokens?: unknown
  output_tokens?: unknown
  cache_read_input_tokens?: unknown
  cache_creation_input_tokens?: unknown
}

/**
 * Una línea de archivo de la pestaña: su ruta, relativa a la raíz de la sesión si está dentro de ella y cortada por delante si no cabe
 * (`rutaRelativa` y `rutaCorta`), y la cola con las ediciones y el último agente, cuyo rol puede salir recortado con «…».
 */
export type LineaArchivo = { ruta: string; cola: string }

/**
 * El rol corto de un agente: su nombre sin espacios, sin el prefijo de su plugin ni `qcc-` (`impl-n:qcc-revisor` → `revisor`,
 * `qcc-generador-commit` → `generador-commit`). Un nombre sin `qcc-` queda tal cual, con su prefijo (`caveman:cavecrew-builder`).
 */
export function rolDeAgente(nombre: string): string {
  return nombre.trim().replace(/^(?:[\w-]+:)?qcc-/, '')
}

/** «Opus 5.5 high»: el modelo y el esfuerzo de una petición, igual que en las filas de «Esta sesión». */
export function nombreModelo(modelo: string, esfuerzo: string | number | undefined): string {
  return `${familia(modelo)} ${nombreEsfuerzo(esfuerzo === undefined ? '' : String(esfuerzo))}`
}

/** Un texto limpio de espacios; lo que no es texto vale ''. */
function texto(x: unknown): string {
  return typeof x === 'string' ? x.trim() : ''
}

/**
 * Anota un agente recién lanzado, en curso y sin herramientas. Un `id` que no es un texto no vacío, o que ya está anotado, deja la lista como estaba.
 * Con más de `TOPE_AGENTES` se cae el terminado más viejo; si ninguno terminó, el más viejo de todos. Nunca muta `lista`.
 */
export function anotarAgente(
  lista: readonly AgenteVisto[] | undefined,
  nuevo: { id: unknown; tipo?: unknown; descripcion?: unknown; llamada?: unknown; t: number },
): AgenteVisto[] {
  const actual = lista ?? []
  const id = texto(nuevo.id)

  if (id === '' || actual.some(a => a.id === id)) return [...actual]

  const llamada = texto(nuevo.llamada)
  const agente: AgenteVisto = {
    id,
    tipo: texto(nuevo.tipo),
    descripcion: texto(nuevo.descripcion),
    desde: nuevo.t,
    estado: 'corriendo',
    herramientas: 0,
    ...(llamada !== '' ? { llamada } : {}),
  }
  const todos = [...actual, agente]

  if (todos.length <= TOPE_AGENTES) return todos

  const terminados = todos
    .map((a, i) => ({ i, hora: a.fin ?? a.desde, terminado: a.estado !== 'corriendo' }))
    .filter(x => x.terminado)
    .sort((x, y) => x.hora - y.hora)
  const fuera = terminados[0]?.i ?? 0

  return todos.filter((_, i) => i !== fuera)
}

/** Suma una herramienta al agente `id`. Un agente desconocido (o un `id` que no es texto) deja la lista como estaba: no lo crea. Nunca muta `lista`. */
export function anotarHerramienta(lista: readonly AgenteVisto[] | undefined, id: unknown): AgenteVisto[] {
  const actual = lista ?? []

  if (typeof id !== 'string' || !actual.some(a => a.id === id)) return [...actual]

  return actual.map(a => (a.id === id ? { ...a, herramientas: a.herramientas + 1 } : a))
}

/** Una cantidad de tokens: lo que no es un número finito ≥ 0 vale 0. */
function cantidad(x: unknown): number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0
}

/**
 * Suma al agente `id` los tokens de una respuesta (`salida` y `total`, con la caché) y guarda el último `modelo` visto. Un agente desconocido
 * (o un `id` que no es texto) deja la lista como estaba: no lo crea. Sin tokens y sin modelo tampoco cambia nada. Nunca muta `lista`.
 */
export function anotarGasto(
  lista: readonly AgenteVisto[] | undefined,
  id: unknown,
  uso: UsoAgente | null | undefined,
  modelo: unknown,
): AgenteVisto[] {
  const actual = lista ?? []

  if (typeof id !== 'string' || !actual.some(a => a.id === id)) return [...actual]

  const salida = cantidad(uso?.output_tokens)
  const total = cantidad(uso?.input_tokens) + salida + cantidad(uso?.cache_read_input_tokens) + cantidad(uso?.cache_creation_input_tokens)
  const nombre = texto(modelo)

  if (total <= 0 && nombre === '') return [...actual]

  return actual.map(a =>
    a.id === id
      ? {
          ...a,
          ...(total > 0 ? { salida: (a.salida ?? 0) + salida, total: (a.total ?? 0) + total } : {}),
          ...(nombre !== '' ? { modelo: nombre } : {}),
        }
      : a,
  )
}

/**
 * Cierra un agente en curso: por su `id` y, si no hay o no está, por la `llamada` (el `tool_use_id` del `Agent` que lo lanzó). `bien` decide
 * `listo` o `fallo`; `t` es su hora de fin. Un agente desconocido o que ya terminó deja la lista como estaba. Nunca muta `lista`.
 */
export function cerrarAgente(
  lista: readonly AgenteVisto[] | undefined,
  quien: { id?: unknown; llamada?: unknown },
  bien: boolean,
  t: number,
): AgenteVisto[] {
  const actual = lista ?? []
  const id = texto(quien.id)
  const llamada = texto(quien.llamada)
  const porId = id === '' ? -1 : actual.findIndex(a => a.id === id)
  const indice = porId !== -1 ? porId : llamada === '' ? -1 : actual.findIndex(a => a.llamada === llamada)
  const agente = actual[indice]

  if (agente === undefined || agente.estado !== 'corriendo') return [...actual]

  return actual.map((a, i) => (i === indice ? { ...a, estado: bien ? ('listo' as const) : ('fallo' as const), fin: t } : a))
}

/** Marca que el agente `id` lanzó una tarea en segundo plano. Un agente desconocido (o un `id` que no es texto) deja la lista como estaba. Nunca muta `lista`. */
export function anotarFondo(lista: readonly AgenteVisto[] | undefined, id: unknown): AgenteVisto[] {
  const actual = lista ?? []

  if (typeof id !== 'string' || !actual.some(a => a.id === id)) return [...actual]

  return actual.map(a => (a.id === id ? { ...a, fondo: true as const } : a))
}

/** Suelta la marca `fondo` del agente `id` (su tarea de fondo ya no cuenta). Sin marca o desconocido, deja la lista como estaba. Nunca muta `lista`. */
export function quitarFondo(lista: readonly AgenteVisto[] | undefined, id: string): AgenteVisto[] {
  return (lista ?? []).map(a => {
    if (a.id !== id || a.fondo === undefined) return a
    const { fondo: _fondo, ...resto } = a

    return resto
  })
}

/**
 * Reabre al agente `id` al empezar otra petición: si está en `listo` o `fallo` (también tras un reintento fallido) vuelve a `corriendo` sin `fin` ni `espera`;
 * si está `corriendo`, solo le quita `espera`. Si no hay nada que cambiar, devuelve la misma lista. Nunca muta `lista`.
 */
export function reanudarAgente(lista: readonly AgenteVisto[] | undefined, id: string): AgenteVisto[] {
  const actual = lista ?? []
  const agente = actual.find(a => a.id === id)

  if (agente === undefined) return actual as AgenteVisto[]

  if (agente.estado === 'listo' || agente.estado === 'fallo') {
    return actual.map(a => {
      if (a.id !== id) return a
      const { fin: _fin, espera: _espera, ...resto } = a

      return { ...resto, estado: 'corriendo' as const }
    })
  }

  if (agente.espera === undefined) return actual as AgenteVisto[]

  return actual.map(a => {
    if (a.id !== id) return a
    const { espera: _espera, ...resto } = a

    return resto
  })
}

/** Si el agente `id` espera una tarea suya en segundo plano. */
export function esperaFondo(lista: readonly AgenteVisto[] | undefined, id: string): boolean {
  return (lista ?? []).some(a => a.id === id && a.estado === 'corriendo' && a.fondo === true)
}

/** El agente `id` terminó su turno esperando su tarea de fondo: quita `fondo` (su siguiente turno sin herramientas ya es el final) y anota `espera` con su fila `fila`. Nunca muta `lista`. */
export function pasarAEspera(lista: readonly AgenteVisto[] | undefined, id: string, fila: string): AgenteVisto[] {
  return (lista ?? []).map(a => {
    if (a.id !== id || a.fondo !== true) return a
    const { fondo: _fondo, ...resto } = a

    return { ...resto, espera: fila }
  })
}

/** Las filas de actividad de los agentes en curso que esperan su tarea de fondo. */
export function filasEnEspera(lista: readonly AgenteVisto[] | undefined): string[] {
  return (lista ?? []).flatMap(a => (a.estado === 'corriendo' && a.espera !== undefined ? [a.espera] : []))
}

/** Cuántos agentes siguen `corriendo` con el modelo·esfuerzo `config` («Sonnet 5.5 high»); los sin `modelo` aún no cuentan. */
export function agentesEnCurso(lista: readonly AgenteVisto[], config: string): number {
  return lista.filter(a => a.estado === 'corriendo' && a.modelo === config).length
}

/**
 * Cuántos agentes de opencode corren con `modelo` y `esfuerzo`: el esfuerzo se compara ya mostrado,
 * así que `''` y `—` son el mismo. Sin lista, 0.
 */
export function enCursoOpencode(agentes: AgenteOpencode[] | null | undefined, modelo: string, esfuerzo: string): number {
  const nivel = nombreEsfuerzo(esfuerzo)

  return (agentes ?? []).filter(a => a.estado === 'corriendo' && a.modelo === modelo && nombreEsfuerzo(a.esfuerzo) === nivel).length
}

/** Cuántos agentes de opencode están `corriendo`. Sin lista, 0. */
export function totalEnCursoOpencode(agentes: AgenteOpencode[] | null | undefined): number {
  return (agentes ?? []).filter(a => a.estado === 'corriendo').length
}

/**
 * Anota una edición de `ruta` por el agente de rol `agente` (`principal` para el hilo principal) a la hora `t`. El archivo pasa a ser el más
 * reciente y suma una edición. Una `ruta` que no es un texto no vacío deja la lista como estaba. Guarda todos los archivos distintos
 * editados en la sesión. Nunca muta `lista`.
 */
export function anotarArchivo(lista: readonly ArchivoTocado[] | undefined, ruta: unknown, agente: string, t: number): ArchivoTocado[] {
  const actual = lista ?? []

  if (typeof ruta !== 'string' || ruta.trim() === '') return [...actual]

  const previo = actual.find(a => a.ruta === ruta)
  const nuevo: ArchivoTocado = { ruta, veces: (previo?.veces ?? 0) + 1, agente, t }

  return [...actual.filter(a => a.ruta !== ruta), nuevo]
}

/**
 * `ruta` relativa a `raiz`: quita de `raiz` los separadores finales y, si `ruta` empieza por ella seguida de un separador y queda algo detrás,
 * devuelve el resto con sus separadores originales. Compara `\` y `/` como iguales, y sin distinguir mayúsculas solo si `raiz` empieza por
 * letra de unidad o por `\\`. Si no está dentro, devuelve `ruta` intacta.
 */
export function rutaRelativa(ruta: string, raiz: string): string {
  const base = raiz.replace(/[\\/]+$/, '')
  if (base === '') return ruta

  const plegar = /^([a-z]:|\\\\)/i.test(raiz)
  const norma = (s: string) => {
    const t = s.replace(/\\/g, '/')

    return plegar ? t.toLowerCase() : t
  }
  const prefijo = `${norma(base)}/`
  if (!norma(ruta).startsWith(prefijo)) return ruta

  const resto = ruta.slice(base.length + 1)

  return resto === '' ? ruta : resto
}

/** `ruta` en `max` caracteres: si no cabe, corta por delante en el primer separador desde el que «…» y el resto caben; si no hay, por caracteres. */
function rutaCorta(ruta: string, max: number): string {
  if (ruta.length <= max) return ruta

  for (let i = 0; i < ruta.length; i++) {
    if ((ruta[i] === '/' || ruta[i] === '\\') && ruta.length - i + 1 <= max) return `…${ruta.slice(i)}`
  }

  return max <= 1 ? '…' : `…${ruta.slice(ruta.length - (max - 1))}`
}

/** La línea de detalle de un agente: salida y total (la salida se omite si es 0 o si con ella la línea pasa de `ancho` y hay total y modelo) y su modelo. '' si no hay cifras ni modelo. */
function detalleDe(a: AgenteVisto, ancho: number): string {
  const total = cantidad(a.total)
  const salida = cantidad(a.salida)
  const modelo = texto(a.modelo)
  const cifras = total > 0 ? [...(salida > 0 ? [`sal ${tokens(salida)}`] : []), `total ${tokens(total)}`].join(' · ') : ''

  if (cifras === '' && modelo === '') return ''

  const linea = `  ${[cifras, modelo].filter(x => x !== '').join(' · ')}`
  if (linea.length <= ancho || salida === 0 || total === 0 || modelo === '') return linea

  return `  total ${tokens(total)} · ${modelo}`
}

/** La línea de detalle de un agente de opencode: solo el total (sin `sal`) y su modelo con esfuerzo, recortada a `ancho`. */
function detalleOpencode(a: AgenteOpencode, ancho: number): string {
  const total = cantidad(a.total)
  const modelo = texto(a.modelo)
  const cifras = total > 0 ? `total ${tokens(total)}` : ''
  const nombre = modelo === '' ? '' : `${modelo} ${nombreEsfuerzo(texto(a.esfuerzo))}`
  const detalle = cifras === '' && nombre === '' ? '' : `  ${[cifras, nombre].filter(x => x !== '').join(' · ')}`
  const limite = Math.max(1, ancho)
  if (detalle.length <= limite) return detalle

  return `${detalle.slice(0, limite - 1).trimEnd()}…`
}

/** Los glifos y colores de estado, comunes a los agentes de Claude y de opencode (`●` en `success` en curso, `✓` en `subtle` listo, `✗` en `error` fallo); el `◐` en `warning` del que espera su tarea de fondo se pone en `resumenAgentes`. */
function glifoDe(estado: 'corriendo' | 'listo' | 'fallo'): Pick<LineaAgente, 'glifo' | 'color'> {
  return {
    glifo: estado === 'corriendo' ? '●' : estado === 'listo' ? '✓' : '✗',
    color: estado === 'corriendo' ? 'success' : estado === 'listo' ? 'subtle' : 'error',
  }
}

/** Una entrada de la mezcla de agentes, con su hora, si terminó y si espera su tarea de fondo, para ordenar, contar y aplicar el tope. */
type EntradaAgente = {
  orden: number
  desde: number
  hora: number
  terminado: boolean
  esperando: boolean
  esClaude: boolean
  herramientas: number
  linea: LineaAgente
}

/**
 * Lo que dibuja la pestaña, en la hora `t` y con `ancho` columnas: el resumen («3 agentes · 1 corriendo · 1 esperando · 1 con fallo · 12 herramientas»; «esperando»
 * sale solo si hay alguno y no cuenta en «corriendo», y «con fallo» sale solo si hay alguno), una línea por agente —primero los que están en curso o esperando y después los terminados,
 * y dentro de cada grupo el más reciente primero; los de opencode se mezclan con los de Claude por su hora de inicio dentro de cada grupo— y una
 * por archivo de los últimos `TOPE_ARCHIVOS`, el más reciente primero. El tiempo de un agente en curso corre hasta `t`; el de uno terminado queda fijo.
 * Con `opencode`, el tope `TOPE_AGENTES` vale para los dos juntos. El resumen cuenta todos los agentes recibidos y, si no caben en el tope, empieza por `40 de N agentes`.
 * Cada agente de Claude trae su `detalle` («  sal 2k · total 100k · Sonnet 5.5 high»), con lo que se sepa de sus tokens y su modelo; si no cabe en `ancho` y hay total y modelo, se omite `sal`; '' si no se sabe nada.
 * El de opencode trae solo el total y su modelo con esfuerzo, y nunca cuenta herramientas.
 * Cada archivo va relativo a `raiz` (`rutaRelativa`), con la ruta cortada por delante en un separador si no cabe, y el rol se recorta por el final
 * para dejarle a la ruta hasta la mitad de la línea.
 */
export function resumenAgentes(
  agentes: readonly AgenteVisto[] | undefined,
  archivos: readonly ArchivoTocado[] | undefined,
  t: number,
  ancho: number,
  opencode: AgenteOpencode[] = [],
  raiz = '',
): { resumen: string; agentes: LineaAgente[]; archivos: LineaArchivo[] } {
  const vistos = agentes ?? []
  const entradasClaude: EntradaAgente[] = [...vistos].reverse().map((a, i) => {
    const estado = a.estado
    const fin = estado === 'corriendo' ? t : (a.fin ?? t)
    const esperando = estado === 'corriendo' && a.espera !== undefined

    return {
      orden: i,
      desde: a.desde,
      hora: estado === 'corriendo' ? a.desde : (a.fin ?? a.desde),
      terminado: estado !== 'corriendo',
      esperando,
      esClaude: true,
      herramientas: a.herramientas,
      linea: {
        ...(esperando ? { glifo: '◐' as const, color: 'warning' as const } : glifoDe(estado)),
        rol: rolDeAgente(a.tipo) || 'agente',
        descripcion: a.descripcion,
        cola: ` ${duracion(fin - a.desde)} · ${a.herramientas} herr.`,
        detalle: detalleDe(a, ancho),
      },
    }
  })
  const entradasOpencode: EntradaAgente[] = [...opencode].reverse().map((a, i) => {
    const estado = a.estado
    const fin = estado === 'corriendo' ? t : (a.fin ?? t)

    return {
      orden: vistos.length + i,
      desde: a.desde,
      hora: estado === 'corriendo' ? a.desde : (a.fin ?? a.desde),
      terminado: estado !== 'corriendo',
      esperando: false,
      esClaude: false,
      herramientas: 0,
      linea: {
        ...glifoDe(estado),
        rol: texto(a.titulo) || 'agente',
        descripcion: '',
        cola: ` ${duracion(fin - a.desde)}`,
        detalle: detalleOpencode(a, ancho),
      },
    }
  })
  let entradas = [...entradasClaude, ...entradasOpencode]
  if (entradasOpencode.length > 0) {
    entradas = entradas.sort((a, b) => b.desde - a.desde || a.orden - b.orden)
  }
  entradas = [...entradas.filter(e => !e.terminado), ...entradas.filter(e => e.terminado)]
  const total = entradas.length
  const corriendo = entradas.filter(e => !e.terminado && !e.esperando).length
  const esperando = entradas.filter(e => e.esperando).length
  const fallidos = entradas.filter(e => e.linea.glifo === '✗').length
  const herramientas = entradas.reduce((suma, e) => suma + e.herramientas, 0)
  const hayClaude = entradas.some(e => e.esClaude)
  let mostradas = entradas
  while (mostradas.length > TOPE_AGENTES) {
    const terminados = mostradas.filter(e => e.terminado)
    const candidatos = terminados.length > 0 ? terminados : mostradas
    let fuera = candidatos[0] as EntradaAgente
    for (const e of candidatos) {
      if (e.hora < fuera.hora || (e.hora === fuera.hora && e.desde < fuera.desde)) fuera = e
    }
    mostradas = mostradas.filter(e => e !== fuera)
  }
  mostradas = [...mostradas.filter(e => !e.terminado), ...mostradas.filter(e => e.terminado)]
  const mostrarHerramientas = opencode.length === 0 || hayClaude
  const recortado = mostradas.length < total
  const resumen = [
    recortado ? `${mostradas.length} de ${total} agentes` : `${total} ${total === 1 ? 'agente' : 'agentes'}`,
    `${corriendo} corriendo`,
    ...(esperando > 0 ? [`${esperando} esperando`] : []),
    ...(fallidos > 0 ? [`${fallidos} con fallo`] : []),
    ...(mostrarHerramientas ? [`${herramientas} ${herramientas === 1 ? 'herramienta' : 'herramientas'}`] : []),
  ].join(' · ')

  return {
    resumen,
    agentes: mostradas.map(e => e.linea),
    archivos: [...(archivos ?? [])].slice(-TOPE_ARCHIVOS).reverse().map(a => {
      const ruta = rutaRelativa(a.ruta, raiz)
      const prefijo = ` ×${a.veces} · `
      const sitio = Math.max(1, ancho - prefijo.length - a.agente.length, Math.min(ruta.length, Math.floor(ancho / 2)))
      const maxRol = Math.max(1, ancho - sitio - prefijo.length)
      const rol = a.agente.length <= maxRol ? a.agente : `${a.agente.slice(0, maxRol - 1)}…`

      return { ruta: rutaCorta(ruta, sitio), cola: prefijo + rol }
    }),
  }
}

/** Separa un resumen de agentes en trozos por color: `N con fallo` en `error`, `N esperando` en `warning` y el resto en `null`, sin perder los separadores. */
export function partesResumen(resumen: string): { texto: string; color: 'warning' | 'error' | null }[] {
  const partes: { texto: string; color: 'warning' | 'error' | null }[] = []
  let pendiente = ''

  const vaciar = () => {
    if (pendiente !== '') partes.push({ texto: pendiente, color: null })
    pendiente = ''
  }

  resumen.split(' · ').forEach((trozo, i) => {
    if (i > 0) pendiente += ' · '
    const color: 'warning' | 'error' | null = /^\d+ con fallo$/.test(trozo) ? 'error' : /^\d+ esperando$/.test(trozo) ? 'warning' : null
    if (color === null) pendiente += trozo
    else {
      vaciar()
      partes.push({ texto: trozo, color })
    }
  })
  vaciar()

  return partes
}
