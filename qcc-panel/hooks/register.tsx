import { atom, read, update } from 'claude-code'
import type { Color, EngineInterface, Register, SessionContextUsage, SessionRateLimit, TurnStepResult } from 'claude-code'

import type { Actividad, Consumo, CorridaFlujo, DatosOpencode, Esfuerzo, FilaConsumo, Medida, Periodo, Pestana, RegistroOpencode } from '../types'
import {
  agentesEnCurso,
  anotarAgente,
  anotarArchivo,
  anotarGasto,
  anotarHerramienta,
  cerrarAgente,
  enCursoOpencode,
  anotarFondo,
  esperaFondo,
  nombreModelo,
  pasarAEspera,
  quitarFondo,
  reanudarAgente,
  filasEnEspera,
  resumenAgentes,
  rolDeAgente,
  TOPE_ARCHIVOS,
  totalEnCursoOpencode,
} from './agentes'
import { anotarCache, decidirAvisoContexto, restante, tasaAciertos, TTL_CACHE_MS } from './cache'
import { avisoCarpeta, comandoCarpeta, tipoDeRuta } from './carpeta'
import type { SistemaCarpeta } from './carpeta'
import { rutaLimites, snapshotLimites } from './limites'
import {
  aDesglose,
  barraPartida,
  conPulso,
  cuotaUsado,
  desgloseTramos,
  etiquetasAlineadas,
  falta,
  lineaContexto,
  lineaLimite,
  lineaSubtotales,
  marcador,
  nombreCorto,
  ordenar,
  ordenLeyenda,
  pct,
  pctParte,
  periodoValido,
  pestanaValida,
  relleno,
  repartir,
  resumenContexto,
  textoCache,
  tokens,
  tono,
  tonoCompactacion,
  totalConSalida,
  tramos,
  unirPorColor,
  yaReinicio,
} from './formato'
import type { TrozoBarra } from './formato'
import {
  PREFIJO,
  PREFIJO_ARCHIVO,
  RETENCION_MS,
  anotar,
  archivar,
  clave,
  comoArchivo,
  comoRegistro,
  compararAnterior,
  conArchivo,
  conOpencode,
  estadoActividad,
  estadoDeFila,
  familia,
  horasAnteriores,
  idFila,
  idsDeActividad,
  inicioDeDia,
  juntarOtros,
  leerAgentesOpencode,
  leerDatosOpencode,
  iniciarPeticion,
  mesDe,
  mesesEnRango,
  nombreEsfuerzo,
  limpiarPendientes,
  rangoPeriodo,
  resumir,
  unirOrigenes,
  terminarPeticion,
} from './consumo'
import type { NivelEsfuerzo, Registro, Uso } from './consumo'
import { evolucion } from './evolucion'
import { cabeceraConsumo, composicion, origenes, partesDeOrigen, resumenPeriodo } from './graficos'
import { cabeceraFlujos, comando as comandoFlujos, haceCuanto, leerCorridas, lineasFlujo, partirFallo, resumenFlujos, rutaRegistros } from './flujos'
import {
  PREFIJO_META,
  anotarLimites,
  anotarRespuesta,
  comoMeta,
  cuentaDe,
  proyectoDe,
  respuestasDesde,
} from './historial'
import type { Meta } from './historial'
import { comando as comandoRecuperar, leerRecuperado } from './recuperar'

const PANEL = 'qcc-panel'
const COLUMNAS = 40
/** Columnas que se lleva cada tarjeta: el borde (1 + 1) y el hueco interior (1 + 1). */
const MARCO = 4
/** Columnas que pide al abrirse: el marco del dock se lleva algunas y el interior de las tarjetas tiene que quedar en `COLUMNAS`. */
const COLUMNAS_APERTURA = 48
const TICK_MS = 30_000
const SCROLL_MS = 150
/** Cada cuánto avanza el atom `fase` con una petición en curso; el pulso cambia de color cada dos pasos. */
const PULSO_MS = 120
/** Cada cuánto se redibuja «Agentes» con actividad, para que avancen los segundos de los agentes en curso. */
const SEGUNDO_AGENTES_MS = 1_000
/** Color del destello de las barras de «Esta sesión» con una petición en curso: un blanco apagado y cálido, para no encandilar. */
const DESTELLO = '#d8cfc6'

/** `key` de la fila de pestañas, para apuntarle con `$.ui.scroll` al cambiar de pestaña. */
const CLAVE_PESTANAS = 'pestanas'

const medida = atom({ plugin: 'panel', key: 'medida' } as const, null)
const esfuerzo = atom({ plugin: 'panel', key: 'esfuerzo' } as const, null)
const ahora = atom({ plugin: 'panel', key: 'ahora' } as const, 0)
const desglose = atom({ plugin: 'panel', key: 'desglose' } as const, null)
const precisando = atom({ plugin: 'panel', key: 'precisando' } as const, false)
const consumo = atom({ plugin: 'panel', key: 'consumo' } as const, null)
const sesion = atom({ plugin: 'panel', key: 'sesion' } as const, null)
const pestana = atom({ plugin: 'panel', key: 'pestana' } as const, 'inicio')
const periodo = atom({ plugin: 'panel', key: 'periodo' } as const, 'semana')
const flujos = atom({ plugin: 'panel', key: 'flujos' } as const, null)
const fallaFlujos = atom({ plugin: 'panel', key: 'fallaFlujos' } as const, null)
const fallaConsumo = atom({ plugin: 'panel', key: 'fallaConsumo' } as const, false)
const actividad = atom({ plugin: 'panel', key: 'actividad' } as const, {})
const home = atom({ plugin: 'panel', key: 'home' } as const, null)
const cache = atom({ plugin: 'panel', key: 'cache' } as const, null)
const avisoContexto = atom({ plugin: 'panel', key: 'avisoContexto' } as const, 0)
const agentes = atom({ plugin: 'panel', key: 'agentes' } as const, [])
const archivos = atom({ plugin: 'panel', key: 'archivos' } as const, [])
const fase = atom({ plugin: 'panel', key: 'fase' } as const, 0)
// Solo se lee: lo escribe la extensión opcional panel-opencode.
const datosOpencode = atom({ plugin: 'panel-opencode', key: 'datos' } as const, null)
// Solo se lee: el aviso de la última lectura de la extensión opcional panel-opencode, haya o no datos.
const avisoOpencode = atom({ plugin: 'panel-opencode', key: 'aviso' } as const, null)

/** Color de cada glifo de actividad de «Esta sesión» según el estado de su origen (el del principal y el del subagente pueden diferir). */
const COLOR_ACTIVIDAD = { activo: 'success', espera: 'warning', inactivo: 'subtle' } as const

/** Glifo de actividad de cada fila según su estado: activo (●), espera (◐) o inactivo (○). */
const GLIFO_ACTIVIDAD = { activo: '●', espera: '◐', inactivo: '○' } as const

/** El estado de toda la sesión en la cabecera del panel: el de la petición más activa de la sesión, tenga o no fila. */
const TEXTO_ACTIVIDAD = { activo: '● trabajando', espera: '◐ esperando', inactivo: '○ en reposo' } as const

/** La pestaña abierta. Fuera del prefijo `uso:`: el archivado y la suma del consumo no la tocan. */
const PREF_PESTANA = 'prefs:pestana'

/** El periodo abierto en la pestaña Consumo; fuera del prefijo `uso:` por la misma razón. */
const PREF_PERIODO = 'prefs:periodo'

/** Color del tramo de subagentes en las tablas («Esta sesión» y «Consumo»). */
const COLOR_SUB = 'purple_FOR_SUBAGENTS_ONLY'

/** Nombre y color de cada tramo de la barra de tokens, en su orden. */
const COLORES_TOKENS = [['entrada', 'claude'], ['salida', 'success'], ['leída', 'subtle'], ['escrita', 'warning']] as const

/** Fondo de lo vacío de las barras: un relleno liso, porque cada terminal dibuja `░` a su manera. */
const FONDO_VACIO = 'userMessageBackground'

/** Aviso de Consumo cuando falla la relectura y conserva las cifras anteriores. */
const SIN_ACTUALIZAR_CONSUMO = 'sin actualizar: no se pudo leer el consumo'

/** Nota de Consumo cuando opencode no tiene historial por día en la extensión. */
const NOTA_SIN_HISTORIAL = 'opencode sin historial: solo Claude'

/** Columnas de las cifras de cada fila: total (7) + salida (7). */
const COLUMNAS_CIFRAS = 14

/** Líneas de arriba de la tarjeta de Consumo: cabecera del panel, pestañas y LÍMITES con su borde. */
const LINEAS_ARRIBA = 10
/**
 * Líneas fijas de la tarjeta de Consumo: botones 1, cabecera 2, evolución 5, leyenda 1,
 * composición 2, separaciones y borde 6; el resumen, las filas de más de las pestañas y las
 * filas de leyenda de colores se descuentan aparte.
 */
const LINEAS_FIJAS = 17
/** Columnas que reserva la evolución para ` máx ` más el número más largo de `tokens`. */
const ANCHO_MAXIMO = 12

// Las escrituras al store van en fila: el hilo principal y los subagentes responden a la vez.
let cola: Promise<unknown> = Promise.resolve()

function enFila<T>(trabajo: () => Promise<T>): Promise<T> {
  const hecho = cola.then(trabajo)
  cola = hecho.catch(() => undefined)

  return hecho
}

// La relectura del consumo corre en segundo plano: una en curso y como mucho una pendiente.
let releyendo = false
let otraRelectura = false

/** Si la última respuesta no se pudo anotar: una racha de fallos avisa una sola vez. */
let fallaAnotar = false

/** Las claves «modelo|esfuerzo» de las filas que vienen de un registro de opencode; ignora el tramo `sub`. */
function clavesDeOpencode(registro: RegistroOpencode | null | undefined): Set<string> {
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
function esConsumoVigente(c: Consumo | null | undefined): c is Consumo {
  if (typeof c !== 'object' || c === null) return false
  const forma = c as unknown as { cuentas?: unknown; tramos?: unknown; filas?: unknown }
  if (!Array.isArray(forma.cuentas) || !Array.isArray(forma.tramos) || !Array.isArray(forma.filas)) return false

  return forma.filas.every(fila => typeof fila === 'object' && fila !== null && Array.isArray((fila as { cuentas?: unknown }).cuentas))
}

/** La cuenta de este proceso (`CLAUDE_CONFIG_DIR`); `.claude` si falla. */
async function cuentaActual($: EngineInterface): Promise<string> {
  try {
    return cuentaDe(await $.env.get('CLAUDE_CONFIG_DIR'))
  } catch {
    return '.claude'
  }
}

/** El último segmento de la raíz de la sesión; `''` si falla. */
async function proyectoActual($: EngineInterface): Promise<string> {
  try {
    return proyectoDe(await $.session.root())
  } catch {
    return ''
  }
}

/**
 * Una clave por sesión: dos terminales abiertas no se pisan la misma clave.
 * Se cuenta todo lo que la API informó, hilo principal y subagentes.
 */
async function anotarUso(
  $: EngineInterface,
  modelo: string,
  nivel: NivelEsfuerzo,
  subagente: boolean,
  uso: Uso,
) {
  await enFila(async () => {
    const id = await $.session.id()
    const k = `${PREFIJO}${id}`
    const t = await $.clock.now()
    const antes = comoRegistro(await $.store.get(k))
    await $.store.set(k, anotar(antes, t, clave(modelo, nivel, subagente), uso))
    try {
      const kMeta = `${PREFIJO_META}${id}`
      const meta = anotarRespuesta(comoMeta(await $.store.get(kMeta)), t, await cuentaActual($), await proyectoActual($))
      await $.store.set(kMeta, meta)
    } catch {
      // Sin metadatos el consumo sigue igual.
    }
  })
  releerEnFondo($)
}

/** Anota los límites medidos en los metadatos de la sesión cuando cambian. Nunca rechaza. */
async function anotarMetadatosLimites($: EngineInterface, limites: readonly SessionRateLimit[]) {
  try {
    await enFila(async () => {
      const id = await $.session.id()
      const kMeta = `${PREFIJO_META}${id}`
      const t = await $.clock.now()
      const m = anotarLimites(
        comoMeta(await $.store.get(kMeta)),
        t,
        await cuentaActual($),
        await proyectoActual($),
        limites,
      )
      if (m !== null) await $.store.set(kMeta, m)
    })
  } catch {
    // Sin metadatos los límites siguen midiendo.
  }
}

/**
 * Suma todas las sesiones del store (lee también lo que otras terminales escribieron)
 * y, aparte, solo la clave de esta sesión, entera. Con mes, año o todo suma además a
 * Consumo el archivo mensual del rango; hoy y semana no suman el archivo a Consumo.
 * Las claves `archivo:` propias o sin sesión tras el prefijo (formato viejo) se leen
 * siempre, con cualquier periodo, y lo de fuera del periodo sirve solo para «Esta
 * sesión» (`sesion`). En Semana aparta las sesiones cuyo `meta:` dice otra cuenta (su
 * total va a `otraCuenta`), suma las respuestas de las incluidas y nunca excluye la
 * propia. Con `soloSesion`, lee solo la clave propia y las `archivo:` propias o sin
 * sesión tras el prefijo, y actualiza nada más `sesion` sin leer `meta:` ni tocar
 * `consumo` ni `fallaConsumo`. Si falla una `archivo:` propia de fuera del periodo,
 * Consumo se escribe igual y «Esta sesión» conserva su cifra. Un fallo conserva las
 * cifras y anota `fallaConsumo`. Una lectura de un periodo que ya no está abierto no
 * se escribe.
 */
async function releerConsumo($: EngineInterface, periodoElegido?: Periodo, soloSesion = false) {
  try {
    const t = await $.clock.now()
    const m = await read($, medida)
    const p = periodoElegido ?? (await read($, periodo)) ?? 'semana'
    const idPropia = await $.session.id()
    const esArchivoPropio = (k: string) =>
      k.startsWith(PREFIJO_ARCHIVO) && (k.endsWith(`:${idPropia}`) || !k.slice(PREFIJO_ARCHIVO.length).includes(':'))
    const limites = m?.limites ?? []
    const usos = new Map<string, Registro>()
    let deEsta: Registro = {}
    const todas = await $.store.keys()
    const claves = soloSesion ? todas.filter(k => k === `${PREFIJO}${idPropia}` || esArchivoPropio(k)) : todas
    for (const k of claves) {
      if (!k.startsWith(PREFIJO)) continue
      const r = comoRegistro(await $.store.get(k))
      usos.set(k.slice(PREFIJO.length), r)
      if (k === `${PREFIJO}${idPropia}`) deEsta = r
    }
    const rangoBase = p === 'mes' || p === 'anio' ? rangoPeriodo(p, limites, t, null) : null
    const meses =
      rangoBase === null
        ? null
        : mesesEnRango(Math.min(rangoBase.desde, rangoBase.anterior?.desde ?? rangoBase.desde), t)
    const delPeriodo = new Set<string>(
      p === 'todo'
        ? claves.filter(k => k.startsWith(PREFIJO_ARCHIVO))
        : meses === null
          ? []
          : claves.filter(
              k =>
                k.startsWith(PREFIJO_ARCHIVO) &&
                meses.includes(k.slice(PREFIJO_ARCHIVO.length).split(':')[0] ?? ''),
            ),
    )
    const archivos = new Map<string, Registro>()
    let archivoPropio: Registro = {}
    let faltaPropio = false
    for (const k of claves) {
      if (!k.startsWith(PREFIJO_ARCHIVO)) continue
      if (!delPeriodo.has(k) && !esArchivoPropio(k)) continue
      let archivo: Record<string, Registro>
      try {
        archivo = comoArchivo(await $.store.get(k))
      } catch (error) {
        if (delPeriodo.has(k)) throw error
        faltaPropio = true
        continue
      }
      if (delPeriodo.has(k)) {
        for (const [id, r] of Object.entries(archivo)) {
          archivos.set(id, { ...(archivos.get(id) ?? {}), ...r })
        }
      }
      const r = archivo[idPropia]
      if (r !== undefined) archivoPropio = { ...archivoPropio, ...r }
    }
    const porId = new Map<string, Registro>()
    for (const id of new Set([...usos.keys(), ...archivos.keys()])) {
      const combinado = conArchivo(usos.get(id) ?? {}, archivos.get(id) ?? {})
      porId.set(id, combinado)
    }
    deEsta = conArchivo(deEsta, archivoPropio)
    if (soloSesion) {
      if (!faltaPropio) await update($, sesion, () => resumir([deEsta], 0))

      return
    }
    const primeroDe = (ids: Iterable<string>): number | null => {
      let primero: number | null = null
      for (const id of ids) {
        for (const k of Object.keys(porId.get(id) ?? {})) {
          const n = Number(k)
          if (Number.isFinite(n) && (primero === null || n < primero)) primero = n
        }
      }

      return primero
    }
    let primero = primeroDe(porId.keys())
    let rango = rangoPeriodo(p, limites, t, primero)
    const cuentaPropia = await cuentaActual($)
    const desdeMeta = Math.min(rango.desde, rango.anterior?.desde ?? rango.desde)
    const metas = new Map<string, Meta>()
    for (const [id, r] of porId) {
      const tieneDesde = Object.keys(r).some(k => {
        const h = Number(k)
        return Number.isFinite(h) && h + 3_600_000 > desdeMeta
      })
      if (!tieneDesde) continue
      try {
        const meta = comoMeta(await $.store.get(`${PREFIJO_META}${id}`))
        if (meta !== null) metas.set(id, meta)
      } catch {
        // Sin sus metadatos la sesión cuenta con las demás.
      }
    }
    let incluidos = porId
    let otraCuenta = 0
    if (p === 'semana') {
      incluidos = new Map()
      for (const [id, r] of porId) {
        const meta = metas.get(id)
        const ajena = id !== idPropia && meta !== undefined && meta.cuenta !== '' && meta.cuenta !== cuentaPropia
        if (!ajena) {
          incluidos.set(id, r)
        } else {
          for (const [hora, porClave] of Object.entries(r)) {
            const h = Number(hora)
            if (!(h + 3_600_000 > rango.desde)) continue
            for (const c of Object.values(porClave)) otraCuenta += c[0] + c[1] + c[2] + c[3]
          }
        }
      }
    }
    primero = primeroDe(incluidos.keys())
    rango = rangoPeriodo(p, limites, t, primero)
    const registros = [...incluidos.values()]
    const resumen = resumir(registros, rango.desde, t, { unidad: rango.unidad, desde: rango.tramoDesde, hasta: rango.tramoHasta })
    const sesiones = registros.filter(r =>
      Object.keys(r).some(k => {
        const h = Number(k)
        return Number.isFinite(h) && h + 3_600_000 > rango.desde
      }),
    ).length
    const metasIncluidas: Meta[] = []
    for (const id of incluidos.keys()) {
      const meta = metas.get(id)
      if (meta !== undefined) metasIncluidas.push(meta)
    }
    const respuestas = respuestasDesde(metasIncluidas, rango.desde)
    const anterior = compararAnterior(registros, rango, primero)
    const base = {
      ...resumen,
      periodo: p,
      ...(sesiones > 0 ? { sesiones } : {}),
      ...(respuestas > 0 ? { respuestas } : {}),
      ...(otraCuenta > 0 ? { otraCuenta } : {}),
    }
    const escribir = ((await read($, periodo)) ?? 'semana') === p
    if (escribir) {
      await update($, consumo, () => (anterior === null ? base : { ...base, anterior }))
      try {
        const fallo = (await read($, fallaConsumo)) ?? false
        if (fallo) await update($, fallaConsumo, () => false)
      } catch {
        // Sin estado no se puede quitar el aviso; las cifras recién leídas valen igual.
      }
    }
    if (!faltaPropio) await update($, sesion, () => resumir([deEsta], 0))
  } catch {
    if (soloSesion) return
    // Conserva las cifras de la última lectura y anota `fallaConsumo`.
    try {
      const fallo = (await read($, fallaConsumo)) ?? false
      if (!fallo) await update($, fallaConsumo, () => true)
    } catch {
      // Sin estado el panel sigue con lo que tenía.
    }
  }
}

/**
 * `true` si la pestaña abierta no es Consumo y ya hay en `consumo` una lectura válida del
 * periodo abierto: basta releer lo de la propia sesión. Ante un error, `false`.
 */
async function bastaLaSesion($: EngineInterface): Promise<boolean> {
  try {
    const abierta = pestanaValida(await read($, pestana))
    if (abierta === 'consumo') return false
    const c = await read($, consumo)
    const p = periodoValido(await read($, periodo))

    return esConsumoVigente(c) && c.periodo === p
  } catch {
    return false
  }
}

/**
 * Lanza la relectura del consumo sin esperarla: si ya hay una en curso marca otra pendiente,
 * y al terminar la actual se repite una vez para contar lo que llegó mientras tanto.
 */
function releerEnFondo($: EngineInterface): void {
  if (releyendo) {
    otraRelectura = true

    return
  }
  releyendo = true
  void (async () => {
    try {
      do {
        otraRelectura = false
        await releerConsumo($, undefined, await bastaLaSesion($))
      } while (otraRelectura)
    } finally {
      releyendo = false
    }
  })().catch(() => undefined)
}

/** Lee los registros de los flujos y anota sus corridas en `flujos`; un fallo conserva las corridas leídas y anota el motivo en `fallaFlujos`. Nunca rechaza. */
async function releerFlujos($: EngineInterface) {
  let corridas: CorridaFlujo[] | null = null
  let carpeta: string | null = null
  let motivo = motivoCarpetaPersonal()
  try {
    const config = ((await $.env.get('FLUJOS_REGISTROS')) ?? '').trim()
    carpeta = rutaRegistros((await carpetaPersonal($)).trim(), config)
    if (carpeta === null) {
      motivo = motivoCarpetaPersonal()
    } else {
      let r: { exitCode: number; stdout?: string } | null = null
      try {
        r = await $.process.run(comandoFlujos(carpeta), { timeoutMs: 20_000 })
      } catch {
        motivo = 'node no arrancó o tardó más de 20 s; prueba «node -v» en la terminal'
      }
      if (r !== null) {
        if (r.exitCode === 0) {
          corridas = leerCorridas(r.stdout ?? '')
          motivo = corridas === null ? `revisa los .jsonl de ${carpeta}` : ''
        } else {
          motivo = `revisa los .jsonl de ${carpeta}`
        }
      }
    }
  } catch {
    motivo = carpeta !== null ? `revisa los .jsonl de ${carpeta}` : motivoCarpetaPersonal()
  }
  try {
    if (corridas !== null) {
      const leidas = corridas
      await update($, fallaFlujos, () => null)
      await update($, flujos, () => leidas)
    } else {
      const actual = await read($, flujos)
      await update($, fallaFlujos, () => motivo)
      if (!Array.isArray(actual)) await update($, flujos, () => 'error')
    }
  } catch {
    // Sin estado, la tarjeta sigue con lo anterior.
  }
}

/**
 * Cambia la actividad de las filas con la hora actual. Nunca rechaza: un fallo del panel
 * no puede frenar ni cambiar una petición al modelo.
 */
async function marcarActividad($: EngineInterface, cambio: (a: Actividad, t: number) => Actividad) {
  try {
    const t = await $.clock.now()
    await update($, actividad, a => cambio(a, t))
  } catch {
    // Sin seguimiento los glifos de actividad quedan como estaban.
  }
}

/**
 * Lo de hace más de 15 días se archiva por día en `archivo:AAAA-MM:<sesión>`: la semana del límite nunca
 * mira tan atrás. La clave lleva la sesión para que dos terminales no se pisen: `enFila` solo ordena este proceso.
 */
async function archivarStore($: EngineInterface) {
  await enFila(async () => {
    const corte = inicioDeDia((await $.clock.now()) - RETENCION_MS)
    for (const k of await $.store.keys()) {
      if (!k.startsWith(PREFIJO)) continue
      const id = k.slice(PREFIJO.length)
      const registro = comoRegistro(await $.store.get(k))
      const { dias } = archivar(registro, corte)
      if (Object.keys(dias).length === 0) continue
      const porMes = new Map<string, Registro>()
      for (const [dia, porClave] of Object.entries(dias)) {
        const mes = mesDe(Number(dia))
        porMes.set(mes, { ...(porMes.get(mes) ?? {}), [dia]: porClave })
      }
      for (const [mes, diasDelMes] of porMes) {
        const kArchivo = `${PREFIJO_ARCHIVO}${mes}:${id}`
        const archivo = comoArchivo(await $.store.get(kArchivo))
        archivo[id] = { ...(archivo[id] ?? {}), ...diasDelMes }
        await $.store.set(kArchivo, archivo)
      }
      // Se relee justo antes de escribir: otra terminal puede haber anotado mientras se archivaba.
      const { quedan } = archivar(comoRegistro(await $.store.get(k)), corte)
      if (quedan === null) await $.store.delete(k)
      else await $.store.set(k, quedan)
    }
  })
}

/**
 * `summary` responde con el uso de la última respuesta y estimaciones locales, sin
 * llamadas de conteo. `full` cuenta cada categoría con la API de conteo de tokens,
 * solo a pedido. Devuelve `true` si guardó un desglose y `false` si la respuesta vino
 * sin `breakdown` o hubo un error; nunca rechaza.
 */
async function medirDesglose($: EngineInterface, detalle: 'summary' | 'full'): Promise<boolean> {
  try {
    const uso = await $.session.usage({ breakdown: detalle })
    const b = uso.context.breakdown
    if (b === undefined) return false
    await update($, desglose, () => aDesglose(b, detalle === 'full'))

    return true
  } catch {
    // Sin desglose el panel sigue con la barra simple.
    return false
  }
}

/**
 * Lleva la fila de pestañas al borde de arriba de la ventana del panel, para que el contenido
 * de la pestaña nueva se vea desde su principio. Un fallo o un `{ deny }` no importan: el panel sigue como estaba.
 */
async function mostrarPestanas($: EngineInterface) {
  try {
    await $.ui.scroll({ in: PANEL, to: { key: CLAVE_PESTANAS }, block: 'start' })
  } catch {
    // Sin desplazamiento el usuario sube con la rueda.
  }
}

/** El pedido de la carpeta personal en vuelo, compartido: dos escrituras del snapshot de límites no abren dos `node -p`. */
let lecturaCasa: Promise<string> | null = null
/** Hora del último fallo al pedir la carpeta personal; no se reinicia en el `.finally` de `lecturaCasa` porque borraría la espera. */
let falloCasa: number | null = null
/** Si el último fallo de la carpeta personal fue porque `node -p` lanzó (sin node en el PATH o pasado el tope). */
let falloCasaNode = false

/** Motivo de Flujos cuando no hay carpeta personal: nombra `node` si el último pedido lanzó. */
function motivoCarpetaPersonal() {
  return falloCasaNode
    ? 'node no arrancó o tardó más de 5 s; prueba «node -v» en la terminal'
    : 'no se encontró la carpeta personal; se reintenta solo, o define FLUJOS_REGISTROS y abre otra sesión'
}

/** Pide la carpeta personal a `node` si aún no se conoce: un fallo no se guarda y se reintenta en la siguiente petición pasados 30 s. Nunca rechaza. */
async function pedirCarpetaPersonal($: EngineInterface): Promise<string> {
  try {
    const guardada = (await read($, home)) ?? null
    if (guardada !== null) return guardada

    if (falloCasa !== null) {
      const t = await $.clock.now()
      if (t - falloCasa < 30_000) return ''
    }

    let pedida = ''
    try {
      const r = await $.process.run(['node', '-p', 'require("os").homedir()'], { timeoutMs: 5_000 })
      falloCasaNode = false
      if (r.exitCode === 0) pedida = r.stdout.trim()
    } catch {
      // Sin la carpeta personal el snapshot solo se escribe con `CLAUDE_CONFIG_DIR`.
      falloCasaNode = true
    }
    if (pedida === '') {
      falloCasa = await $.clock.now()
      return ''
    }
    falloCasa = null
    await update($, home, () => pedida)

    return pedida
  } catch {
    return ''
  }
}

/** La carpeta personal (`''` si no se supo). Otra petición mientras tanto espera a la que va en vuelo. */
function carpetaPersonal($: EngineInterface): Promise<string> {
  if (lecturaCasa === null) {
    lecturaCasa = pedirCarpetaPersonal($).finally(() => {
      lecturaCasa = null
    })
  }

  return lecturaCasa
}

/** Lo último que se escribió en `qcc-limites.json` (sin su hora) y cuándo: con los mismos límites se reescribe a lo sumo una vez por minuto. */
let snapshotEscrito: { clave: string; t: number } | null = null

/**
 * Escribe en la carpeta de la cuenta (`CLAUDE_CONFIG_DIR`, o `~/.claude`) el % de 5 h y semanal de la última medición: `corrida.mjs` de /impl
 * lo lee al empezar y al cerrar cada corrida, porque no recibe los límites de otro modo. Nunca rechaza: sin ruta o sin escritura, /impl anota «s/d».
 */
async function escribirLimites($: EngineInterface, limites: readonly SessionRateLimit[]) {
  try {
    const t = await $.clock.now()
    const snapshot = snapshotLimites(limites, t)
    if (snapshot === null) return

    const clave = JSON.stringify({ ...snapshot, t: 0 })
    if (snapshotEscrito !== null && snapshotEscrito.clave === clave && t - snapshotEscrito.t < 60_000) return

    const config = await $.env.get('CLAUDE_CONFIG_DIR')
    const ruta = rutaLimites(config ? '' : await carpetaPersonal($), config)
    if (ruta === null) return

    await $.fs.write(ruta, `${JSON.stringify(snapshot)}\n`)
    snapshotEscrito = { clave, t }
  } catch {
    // Sin snapshot, /impl anota los límites como «s/d».
  }
}

/** Suma una herramienta al subagente que la llama (un agente desconocido no cambia nada). Nunca rechaza: no puede frenar una herramienta. */
async function contarHerramienta($: EngineInterface, agentId: string | null | undefined, enFondo = false) {
  try {
    if (typeof agentId === 'string') {
      await update($, agentes, antes => anotarHerramienta(antes ?? [], agentId))
      // Una tarea en segundo plano suya: su próximo turno sin herramientas será una espera.
      if (enFondo) await update($, agentes, antes => anotarFondo(antes ?? [], agentId))
    }
  } catch {
    // Sin la cuenta, la línea del agente queda con una herramienta menos.
  }
}

/**
 * Suma al subagente la respuesta que acaba de dar (salida, total con caché y su modelo·esfuerzo); un agente desconocido no cambia nada.
 * El nombre se calcula dentro para que un error lo atrape el try. Nunca rechaza: no puede frenar una petición.
 */
async function registrarGastoAgente(
  $: EngineInterface,
  agentId: string,
  uso: TurnStepResult['usage'],
  modelo: string,
  esfuerzo: string | number | undefined,
) {
  try {
    const nombre = modelo === '' ? '' : nombreModelo(modelo, esfuerzo)
    await update($, agentes, antes => anotarGasto(antes ?? [], agentId, uso, nombre))
  } catch {
    // Sin la cuenta, la línea del agente queda sin cifras.
  }
}

/** Pasa a un subagente de «lanzó su tarea de fondo» a «espera su tarea» (en la fila `fila`). Nunca rechaza: no puede frenar una petición. */
async function soltarEspera($: EngineInterface, agentId: string, fila: string) {
  try {
    await update($, agentes, antes => pasarAEspera(antes ?? [], agentId, fila))
  } catch {
    // Sin soltarla, su próxima respuesta sin herramientas volvería a ser una espera.
  }
}

/** Cierra como `listo` al subagente que dio su respuesta final, o como `fallo` si su petición no respondió (`bien` en false). Nunca rechaza: no puede frenar una petición. */
async function cerrarAlResponder($: EngineInterface, agentId: string, bien = true) {
  try {
    const t = await $.clock.now()
    await update($, agentes, antes => cerrarAgente(antes ?? [], { id: agentId }, bien, t))
  } catch {
    // Sin cerrarlo, sigue contando en « xN» hasta /clear o /resume.
  }
}

/**
 * Lo que anota una herramienta al volver: un `Agent` que falló cierra a su subagente como `fallo` (si salió bien lo cierra su respuesta final), y un `Edit`, `Write` o
 * `NotebookEdit` que salió bien anota su archivo con el rol de quien lo tocó. `resultado` es lo que devolvió `next` (sin él si falló).
 * Nunca rechaza: no puede cambiar el resultado ni el error de la herramienta.
 */
async function anotarAlVolver(
  $: EngineInterface,
  e: { tool: string; agentId?: string | null; tool_use_id?: unknown },
  resultado: unknown,
  bien: boolean,
) {
  try {
    if (e.tool !== 'Agent' && e.tool !== 'Edit' && e.tool !== 'Write' && e.tool !== 'NotebookEdit') return

    const t = await $.clock.now()

    if (e.tool === 'Agent') {
      // Si salió bien, el agente (en primer o segundo plano) lo cierra su respuesta final (`turn.step`); aquí solo se cierra un fallo.
      if (!bien) {
        const r = objeto(resultado)
        await update($, agentes, antes => cerrarAgente(antes ?? [], { id: r?.agentId, llamada: e.tool_use_id }, false, t))
      }

      return
    }

    if (!bien) return

    const campos = e as unknown as Record<string, unknown>
    const ruta = e.tool === 'NotebookEdit' ? (campos.notebook_path ?? campos.file_path) : campos.file_path
    const quien = e.agentId
    let rol = 'principal'
    if (typeof quien === 'string') {
      const visto = ((await read($, agentes)) ?? []).find(a => a.id === quien)
      rol = visto === undefined ? 'agente' : rolDeAgente(visto.tipo) || 'agente'
    }
    await update($, archivos, antes => anotarArchivo(antes ?? [], ruta, rol, t))
  } catch {
    // Sin la anotación, la pestaña «Agentes» queda como estaba.
  }
}

/**
 * Elige la pestaña, la recuerda entre sesiones y lleva la fila de pestañas al borde de la ventana. Elegir Consumo o Flujos (también de nuevo) relee sus datos.
 */
async function elegirPestana($: EngineInterface, p: Pestana) {
  await update($, pestana, () => p)
  try {
    await $.store.set(PREF_PESTANA, p)
  } catch {
    // Sin store vale solo para esta sesión.
  }
  // Las filas nuevas aún no se dibujaron: se espera un momento antes de desplazar.
  try {
    $.clock.after(SCROLL_MS, () => {
      void mostrarPestanas($)
    })
  } catch {
    // Sin reloj no hay desplazamiento.
  }
  if (p === 'flujos') void releerFlujos($)
  if (p === 'consumo') releerEnFondo($)
}

/**
 * Elige el periodo de la pestaña Consumo, lo recuerda entre sesiones y relee el consumo.
 * Pulsar el periodo abierto no cambia nada.
 */
async function elegirPeriodo($: EngineInterface, p: Periodo) {
  const actual = (await read($, periodo)) ?? 'semana'
  if (p === actual) return
  await update($, periodo, () => p)
  try {
    await $.store.set(PREF_PERIODO, p)
  } catch {
    // Sin store vale solo para esta sesión.
  }
  await releerConsumo($, p)
}

async function precisar($: EngineInterface) {
  let yaEstaba = false
  await update($, precisando, antes => {
    yaEstaba = antes

    return true
  })
  if (yaEstaba) return
  let medido = false

  try {
    medido = await medirDesglose($, 'full')
  } finally {
    await update($, precisando, () => false)
  }
  if (!medido) avisar($, 'No se pudo precisar el contexto: sigue la última medición.')
}

/** Un aviso que nunca rompe: si el toast falla, no pasa nada. */
function avisar($: EngineInterface, texto: string) {
  try {
    // El tipo dice `void`, pero un motor puede devolver una promesa: si rechaza, no queda sin capturar.
    const r: unknown = $.ui.toast(texto)
    if (r instanceof Promise) r.catch(() => undefined)
  } catch {
    // Sin aviso, /panel carpeta, /panel recuperar, los avisos de contexto, el consumo sin anotar y Precisar siguen sin romper nada.
  }
}

/**
 * Abre la raíz de la sesión en el explorador del sistema. La ruta va solo como `cwd`,
 * nunca como argumento ni por un shell; nunca rechaza.
 */
async function abrirCarpeta($: EngineInterface): Promise<string> {
  let ruta = ''
  let comando: string[] = []

  try {
    const raiz = await $.session.root()
    const tipo = tipoDeRuta(raiz)
    if (tipo === null) {
      const texto = 'No se pudo abrir la carpeta: la ruta de la sesión no es válida.'
      avisar($, texto)

      return texto
    }
    ruta = raiz

    let sistema: SistemaCarpeta = 'windows'
    if (tipo !== 'windows') {
      const uname = await $.process.run(['uname', '-s'], { timeoutMs: 5_000 })
      sistema = uname.stdout.trim() === 'Darwin' ? 'mac' : 'otro'
    }

    comando = comandoCarpeta(sistema)
    const r = await $.process.run(comando, { cwd: ruta, timeoutMs: 15_000 })
    if (r.exitCode !== 0) {
      const texto = avisoCarpeta(ruta, comando[0] ?? '', r.exitCode)
      avisar($, texto)

      return texto
    }

    return `Carpeta abierta: ${ruta}`
  } catch {
    const texto = ruta ? avisoCarpeta(ruta, comando[0] ?? '', null) : 'No se pudo abrir la carpeta.'
    avisar($, texto)

    return texto
  }
}

/** Une segmentos con el separador de `base` (barra invertida si ya la usa). */
function unirRuta(base: string, ...partes: string[]): string {
  const limpio = base.replace(/[\\/]+$/, '')
  const sep = limpio.includes('\\') ? '\\' : '/'

  return [limpio, ...partes].join(sep)
}

const PREFIJO_RECUPERANDO = 'recuperando:'

/** Sesiones ya anotadas en el store; una con marca `recuperando:<id>` no cuenta salvo la sesión actual. */
async function sesionesConocidas($: EngineInterface, idPropia: string, claves?: readonly string[]): Promise<Set<string>> {
  const todas = claves ?? await $.store.keys()
  const conMarca = new Set<string>()
  for (const k of todas) {
    if (k.startsWith(PREFIJO_RECUPERANDO)) conMarca.add(k.slice(PREFIJO_RECUPERANDO.length))
  }
  const conocidas = new Set<string>()
  const sumar = (id: string) => {
    if (id === idPropia || !conMarca.has(id)) conocidas.add(id)
  }
  for (const k of todas) {
    if (k.startsWith(PREFIJO)) {
      sumar(k.slice(PREFIJO.length))
    } else if (k.startsWith(PREFIJO_ARCHIVO)) {
      for (const id of Object.keys(comoArchivo(await $.store.get(k)))) sumar(id)
    }
  }

  return conocidas
}

/**
 * Recupera el consumo de los transcripts de Claude Code que aún no están en el store,
 * archivando por día lo anterior a la retención y anotando el resto en `uso:<sesión>`.
 * Una sesión con marca `recuperando:<id>` se rehace: sus `archivo:` se fusionan por día
 * sin duplicar y a `uso:<id>` se le suman solo las horas anteriores a la más vieja que ya
 * tiene; al terminar bien se borra la marca. Si una sesión falla, conserva su marca, sigue
 * con las demás y al final informa lo recuperado y cuántas faltaron. El total informado
 * cuenta solo lo escrito. Toda respuesta posterior a una lectura válida termina con los
 * transcripts o carpetas ilegibles, si los hay.
 * Nunca rechaza: un fallo devuelve su causa y el siguiente paso; si falla a mitad,
 * conserva lo guardado y relee Consumo.
 */
async function recuperarConsumo($: EngineInterface): Promise<string> {
  let aviso = ''
  try {
    const configEnv = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
    const home = (await carpetaPersonal($)).trim()
    const config = configEnv !== '' ? configEnv : home === '' ? '' : unirRuta(home, '.claude')
    if (config === '') return 'No se pudo recuperar el consumo: no se encontró la carpeta de Claude. Define CLAUDE_CONFIG_DIR y abre una sesión nueva.'

    const carpetas = [unirRuta(config, 'projects')]
    if (home !== '') {
      const deCasa = unirRuta(unirRuta(home, '.claude'), 'projects')
      if (!carpetas.includes(deCasa)) carpetas.push(deCasa)
    }
    const idPropia = await $.session.id()
    const claves = await $.store.keys()
    const yaAnotadas = await sesionesConocidas($, idPropia, claves)
    yaAnotadas.add(idPropia)
    const ruta = unirRuta(config, 'qcc-recuperar.json')
    try {
      await $.fs.write(ruta, JSON.stringify([...yaAnotadas]))
    } catch {
      return `No se pudo recuperar el consumo: no se pudo escribir ${ruta}. Revisa los permisos de esa carpeta y repite /panel recuperar.`
    }
    const textoNode = 'No se pudo recuperar el consumo: node no terminó de leer los transcripts (tope de 2 min). Comprueba que «node» funcione en la terminal y repite /panel recuperar.'
    avisar($, 'Recuperando el consumo de los transcripts: puede tardar hasta 2 min.')
    let r: { exitCode: number; stdout?: string; stderr?: string }
    try {
      r = await $.process.run(comandoRecuperar(carpetas, ruta), { timeoutMs: 120_000 })
    } catch {
      return textoNode
    }
    const recuperado = r.exitCode === 0 ? leerRecuperado(r.stdout ?? '') : null
    if (recuperado === null) return textoNode
    const texto = r.stderr?.trim() ?? ''
    if (/^[1-9]\d*$/.test(texto)) {
      aviso = texto === '1' ? ' 1 transcript o carpeta no se pudo leer.' : ` ${texto} transcripts o carpetas no se pudieron leer.`
    }

    let recuperadas = 0
    let fallidas = 0
    let total = 0
    const resumen = () =>
      recuperadas === 1
        ? `Recuperada 1 sesión · ${tokens(total)} tokens.`
        : `Recuperadas ${recuperadas} sesiones · ${tokens(total)} tokens.`
    const corte = inicioDeDia((await $.clock.now()) - RETENCION_MS)
    for (const [id, registro] of Object.entries(recuperado)) {
      if (yaAnotadas.has(id)) continue
      let escrito: Registro[] = []
      const estado = await enFila(async (): Promise<'hecha' | 'saltada' | 'error'> => {
        const escritas: { clave: string; previo: unknown }[] = []
        const marca = `${PREFIJO_RECUPERANDO}${id}`
        try {
          const previa = await $.store.get(marca)
          const crudoUso = await $.store.get(`${PREFIJO}${id}`)
          if (crudoUso !== undefined && crudoUso !== null && (previa === undefined || previa === null)) {
            return 'saltada'
          }
          // Los días que siguen en `uso:` no van al archivo: `archivarStore` los escribe enteros y pisaría lo recuperado.
          const diasEnUso = new Set(Object.keys(comoRegistro(crudoUso)).map(hora => inicioDeDia(Number(hora))))
          const enUso: Registro = {}
          const fueraDeUso: Registro = {}
          for (const [hora, porClave] of Object.entries(registro)) {
            const destino = diasEnUso.has(inicioDeDia(Number(hora))) ? enUso : fueraDeUso
            destino[hora] = porClave
          }
          const { quedan, dias } = archivar(fueraDeUso, corte)
          const porMes = new Map<string, Registro>()
          for (const [dia, porClave] of Object.entries(dias)) {
            const mes = mesDe(Number(dia))
            porMes.set(mes, { ...(porMes.get(mes) ?? {}), [dia]: porClave })
          }
          await $.store.set(marca, true)
          for (const [mes, diasDelMes] of porMes) {
            const kArchivo = `${PREFIJO_ARCHIVO}${mes}:${id}`
            const previo = await $.store.get(kArchivo)
            const archivo = comoArchivo(previo)
            archivo[id] = { ...(archivo[id] ?? {}), ...diasDelMes }
            await $.store.set(kArchivo, archivo)
            escritas.push({ clave: kArchivo, previo })
          }
          // Se relee justo antes de escribir: otra terminal puede haber anotado mientras se archivaba.
          const uso = comoRegistro(await $.store.get(`${PREFIJO}${id}`))
          const nuevas = horasAnteriores({ ...enUso, ...quedan }, uso)
          if (Object.keys(nuevas).length > 0) await $.store.set(`${PREFIJO}${id}`, { ...nuevas, ...uso })
          try {
            await $.store.delete(marca)
          } catch {
            // La marca sobrante solo obliga a rehacer la sesión sin duplicar.
          }

          escrito = [dias, nuevas]

          return escrito.every(r => Object.keys(r).length === 0) ? 'saltada' : 'hecha'
        } catch {
          for (const { clave, previo } of escritas.reverse()) {
            try {
              if (previo === undefined || previo === null) await $.store.delete(clave)
              else await $.store.set(clave, previo)
            } catch {
              // La marca queda para reintentar la sesión aunque alguna clave siga escrita.
            }
          }

          return 'error'
        }
      })
      if (estado === 'error') {
        fallidas += 1
        continue
      }
      if (estado === 'saltada') continue
      recuperadas += 1
      for (const porClave of escrito.flatMap(r => Object.values(r))) {
        for (const c of Object.values(porClave)) total += c[0] + c[1] + c[2] + c[3]
      }
    }
    await releerConsumo($)

    if (fallidas > 0 && recuperadas === 0) return `No se pudo guardar el consumo recuperado. Repite /panel recuperar: no duplica nada.${aviso}`
    if (fallidas > 0) {
      return `${resumen()} Falló al guardar ${fallidas === 1 ? 'otra sesión' : `otras ${fallidas} sesiones`}: repite /panel recuperar para completar; no duplica nada.${aviso}`
    }
    if (recuperadas === 0) return `No hay consumo por recuperar.${aviso}`

    return `${resumen()}${aviso}`
  } catch {
    return `No se pudo recuperar el consumo de los transcripts. Repite /panel recuperar: no duplica nada.${aviso}`
  }
}

function aMedida(context: SessionContextUsage, limites: readonly SessionRateLimit[]): Medida {
  return {
    tokens: context.tokens,
    ventana: context.window,
    porcentaje: context.percent,
    limites: ordenar(limites).map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
  }
}

function objeto(x: unknown): Record<string, unknown> | undefined {
  return typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : undefined
}

/** Antes del primer turno no hay petición que leer: se deduce de settings.json. */
async function esfuerzoDeAjustes($: EngineInterface): Promise<Esfuerzo | null> {
  const modelo = await $.session.model()
  const ajustes = await $.settings.read()
  const porModelo = objeto(objeto(ajustes.modelSettings)?.[modelo])
  const nivel = porModelo?.effortLevel ?? ajustes.effortLevel

  return typeof nivel === 'string' ? { nivel, modelo, origen: 'ajustes' } : null
}

/** Tras `/clear` o `/resume` ya corre la sesión nueva: ventana y límites de nuevo (cifras locales, gratis). */
async function releerTrasLimpiar($: EngineInterface) {
  try {
    const uso = await $.session.usage()
    await update($, medida, () => aMedida(uso.context, uso.rateLimits))
  } catch {
    // Queda lo limpiado; el próximo turno vuelve a medir.
  }
  // La sesión nueva tiene otra clave: «Esta sesión» arranca vacía.
  await releerConsumo($)
}

/** Tras `/clear`, relee los plugins editados en disco. Una recarga no dispara `session.end`: no hay bucle. */
async function recargarPlugins($: EngineInterface) {
  try {
    await $.command.run({ command: 'reload-plugins' })
  } catch {
    // Sin recarga el panel sigue igual; queda `/reload-plugins` a mano.
  }
}

/** Abre el panel sin fondo propio: se ve el de la terminal, sea cual sea. */
function abrir($: EngineInterface) {
  return $.ui.open({ id: PANEL, title: 'Uso', columns: COLUMNAS_APERTURA, rows: 3, backgroundColor: 'transparent' })
}

/** La pestaña que nombra un argumento de `/panel`, o `null` si no es ninguna de las cuatro. */
function pestanaDeOrden(orden: string): Pestana | null {
  if (orden === 'inicio' || orden === 'consumo' || orden === 'flujos' || orden === 'agentes') return orden

  return null
}

export const register: Register = on => {
  falloCasa = null
  falloCasaNode = false
  fallaAnotar = false
  on('session.start', async ($, e, next) => {
    // Cada paso va aparte: si uno falla, el consumo, el tick y el panel igual arrancan.
    try {
      await $.command.register({
        name: 'panel',
        description: 'Abre el panel de contexto, límites de uso y esfuerzo; «inicio», «consumo», «flujos» y «agentes» lo abren en esa pestaña, «carpeta» abre la carpeta del proyecto y «recuperar» importa el consumo de los transcripts',
      })
    } catch {
      // Sin el comando el panel se abre igual.
    }
    try {
      const uso = await $.session.usage()
      await update($, medida, () => aMedida(uso.context, uso.rateLimits))
    } catch {
      // Sin medida el panel dice que se mide tras la 1.ª respuesta.
    }
    try {
      const inicial = await esfuerzoDeAjustes($)
      await update($, esfuerzo, actual => actual ?? inicial)
    } catch {
      // Sin esfuerzo el panel muestra «—» hasta el primer turno.
    }
    try {
      // La hora actual (no 0) cambia el valor del atom y obliga a redibujar tras un reload.
      const t = await $.clock.now()
      await update($, ahora, () => t)
      await update($, precisando, () => false)
    } catch {
      // El tick de 30 s lo corrige.
    }
    try {
      await update($, actividad, () => ({}))
    } catch {
      // Sin limpiar, la caducidad de la espera lo corrige.
    }
    let guardada: Pestana = 'inicio'
    try {
      guardada = pestanaValida(await $.store.get(PREF_PESTANA))
      await update($, pestana, () => guardada)
    } catch {
      // Sin store arranca en «Inicio».
    }
    if (guardada === 'flujos') void releerFlujos($)
    try {
      const guardado = periodoValido(await $.store.get(PREF_PERIODO))
      await update($, periodo, () => guardado)
    } catch {
      // Sin store arranca en «Semana».
    }
    await medirDesglose($, 'summary')
    // El arranque no espera al store: archiva y relee en segundo plano.
    void archivarStore($).catch(() => undefined).then(() => releerEnFondo($))

    // Mueve la cuenta regresiva y relee lo de la pestaña abierta (Consumo o Flujos); no llama a ningún modelo.
    $.clock.every(TICK_MS, () => {
      void $.clock.now().then(t => update($, ahora, () => t)).catch(() => undefined)
      void (async () => {
        const abierta = await read($, pestana)
        if (abierta === 'flujos') await releerFlujos($)
        else if (abierta === 'consumo') releerEnFondo($)
      })().catch(() => undefined)
    })

    // El pulso solo avanza (y redibuja) mientras alguna fila o agente de opencode está en curso; en reposo no redibuja.
    // En Consumo y Flujos no corre porque no lo muestran. En Agentes con algún agente tampoco sube `fase`: solo pone al
    // día `ahora` como mucho una vez por segundo, para que avancen los tiempos.
    $.clock.every(PULSO_MS, () => {
      void (async () => {
        const abierta = await read($, pestana)
        if (abierta === 'consumo' || abierta === 'flujos') return
        const act = (await read($, actividad)) ?? {}
        let corriendo = 0
        let deOpencode = 0
        try {
          const deExtension = leerAgentesOpencode(await read($, datosOpencode))
          corriendo = totalEnCursoOpencode(deExtension)
          deOpencode = deExtension?.length ?? 0
        } catch {
          // Sin la extensión, solo cuenta la actividad de Claude.
        }
        const t = await $.clock.now()
        const hayActividad =
          corriendo > 0 || Object.keys(act).some(id => estadoActividad(act, id, t) === 'activo')
        if (!hayActividad) return
        if (abierta === 'agentes' && (((await read($, agentes)) ?? []).length > 0 || deOpencode > 0)) {
          if (t - ((await read($, ahora)) ?? 0) >= SEGUNDO_AGENTES_MS) await update($, ahora, () => t)

          return
        }
        await update($, fase, n => (n ?? 0) + 1)
      })().catch(() => undefined)
    })

    try {
      // Tras `/reload-plugins` el panel puede seguir con el dibujo anterior y sus botones sin efecto.
      $.ui.invalidate('ui.render')
    } catch {
      // Sin redibujo se corrige con el próximo cambio de estado.
    }

    void abrir($).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'panel' }, async ($, e) => {
    // `/panel carpeta` abre la carpeta y `/panel consumo` abre el panel en esa pestaña, sin depender del foco ni del ratón.
    const args = e.args.trim()
    const orden = args.toLowerCase()
    if (orden === 'carpeta') return { text: await abrirCarpeta($) }
    if (orden === 'recuperar') return { text: await recuperarConsumo($) }
    const pestanaPedida = pestanaDeOrden(orden)
    if (orden !== '' && pestanaPedida === null) {
      return { text: `No conozco «${args}». Usa /panel, /panel inicio, /panel consumo, /panel flujos, /panel agentes, /panel carpeta o /panel recuperar.` }
    }

    if (pestanaPedida === 'agentes') {
      const hayClaude = ((await read($, agentes)) ?? []).length > 0
      let hayOpencode = false
      if (!hayClaude) {
        try {
          hayOpencode = (leerAgentesOpencode(await read($, datosOpencode))?.length ?? 0) > 0
        } catch {
          // Sin la extensión, solo cuentan los agentes de Claude.
        }
      }
      if (!hayClaude && !hayOpencode) {
        return { text: 'Todavía no hay agentes en esta sesión: la pestaña Agentes sale con el primero.' }
      }
    }

    let isPlaced: boolean
    try {
      ({ isPlaced } = await abrir($))
    } catch {
      return { text: 'No se pudo abrir el panel de uso. Vuelve a escribir /panel.' }
    }
    if (pestanaPedida !== null) await elegirPestana($, pestanaPedida)

    return { text: isPlaced ? 'Panel de uso abierto.' : 'Panel de uso: ensancha la terminal para verlo.' }
  })

  on('session.measure', async ($, e, next) => {
    try {
      await update($, medida, () => aMedida(e.context, e.rateLimits))
    } catch {
      // Sin la medida nueva el panel conserva la anterior; límites, desglose y aviso siguen.
    }
    // En segundo plano: la medición no espera al archivo.
    void escribirLimites($, e.rateLimits)
    await anotarMetadatosLimites($, e.rateLimits)
    if (e.changed.includes('context')) await medirDesglose($, 'summary')
    // Un toast al cruzar 80 % y otro al cruzar 95 %; bajo 80 % se rearma. Usa el porcentaje del panel (sobre lo que cabe antes de compactar), por eso el desglose se mide antes. Un error aquí no frena la medición.
    try {
      const decision: { aviso: string | null } = { aviso: null }
      const d = await read($, desglose)
      const r = d === null ? null : resumenContexto(d)
      const porcentaje =
        e.context.percent === undefined
          ? undefined
          : r !== null && r.compacta
            ? r.porcentaje
            : e.context.percent
      await update($, avisoContexto, antes => {
        const res = decidirAvisoContexto(antes === 80 || antes === 95 ? antes : 0, porcentaje)
        decision.aviso = res.aviso

        return res.avisado
      })
      if (decision.aviso !== null) avisar($, decision.aviso)
    } catch {
      // Sin el aviso el panel sigue midiendo.
    }
    // El reinicio del límite semanal decide dónde empieza la semana.
    if (e.changed.includes('rateLimits')) {
      if (await bastaLaSesion($)) {
        await releerConsumo($, undefined, true)
      } else {
        let enFondo = false
        try {
          const c = await read($, consumo)
          enFondo =
            pestanaValida(await read($, pestana)) === 'consumo' &&
            esConsumoVigente(c) &&
            c.periodo === periodoValido(await read($, periodo))
        } catch {
          enFondo = false
        }
        if (enFondo) {
          releerEnFondo($)
        } else {
          await releerConsumo($)
        }
      }
    }

    return next(e)
  })

  // `session.start` no limpia estos atoms: sin esto el panel seguiría con el contexto anterior
  // en `/clear` o `/resume` hasta el próximo turno. Los límites son de la cuenta y siguen valiendo.
  on('session.end', async ($, e, next) => {
    try {
      // Cualquier razón: lo que estaba en vuelo ya no cuenta para la sesión que sigue.
      await update($, actividad, () => ({}))
    } catch {
      // No puede frenar el cierre.
    }
    if (e.reason === 'clear' || e.reason === 'resume') {
      try {
        await update($, medida, m => (m === null ? null : { ventana: m.ventana, limites: m.limites }))
        await update($, desglose, () => null)
        await update($, precisando, () => false)
        await update($, sesion, () => null)
        await update($, cache, () => null)
        await update($, avisoContexto, () => 0)
        await update($, agentes, () => [])
        await update($, archivos, () => [])
      } catch {
        // No puede frenar el cierre.
      }
      $.clock.after(1_000, () => {
        void releerTrasLimpiar($)
        if (e.reason === 'clear') void recargarPlugins($)
        if (e.reason === 'resume') void medirDesglose($, 'summary')
      })
    }

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      try {
        const nivel = e.effort === undefined ? 'sin esfuerzo' : String(e.effort)
        await update($, esfuerzo, () => ({ nivel, modelo: e.model, origen: 'turno' as const }))
      } catch {
        // El panel no puede frenar una petición al modelo.
      }
    }

    // La fila se abre y se cierra con el id de la petición, no con el de la respuesta.
    const id = idFila(e.model, e.effort, e.agentId !== undefined)
    await marcarActividad($, (a, t) => iniciarPeticion(a, id, t))

    let pideHerramienta = false
    // Un subagente sin herramientas que espera una tarea suya en segundo plano no terminó: sigue en curso, esperando (amarillo).
    let esperando = false
    if (e.agentId !== undefined) {
      const reanudado = e.agentId
      // La petición reanuda al agente: deja de esperar o lo reabre si ya había terminado; un fallo al escribir no puede frenarla
      try {
        await update($, agentes, antes => reanudarAgente(antes ?? [], reanudado))
      } catch {
        // Sin reabrirlo, sigue saliendo terminado o en espera.
      }
    }
    let r: TurnStepResult
    let respondio = false
    try {
      r = yield* next(e)
      respondio = true
      try {
        pideHerramienta = r.toolUses.length > 0 || r.stopReason === 'tool_use'
        if (!pideHerramienta && e.agentId !== undefined) {
          const id = e.agentId
          esperando = esperaFondo(await read($, agentes), id)
          pideHerramienta = esperando
        }
      } catch {
        // Sin saberlo, la fila queda inactiva.
      }
    } finally {
      // Falle o no la petición, el contador baja; el error de `next` sigue su camino intacto.
      await marcarActividad($, (a, t) => terminarPeticion(a, id, t, pideHerramienta))
      if (!respondio && e.agentId !== undefined) await cerrarAlResponder($, e.agentId, false)
    }

    const agentId = e.agentId
    if (agentId !== undefined) {
      // Una respuesta sin herramientas es la final: cierra al agente, en primer o segundo plano; si esperaba su tarea de fondo, solo suelta la marca.
      if (esperando) await soltarEspera($, agentId, id)
      else if (!pideHerramienta) await cerrarAlResponder($, agentId)
      else {
        try {
          // Si vuelve a pedir herramientas, ya no espera su tarea de fondo: su próxima respuesta sin herramientas es la final.
          await update($, agentes, antes => quitarFondo(antes ?? [], agentId))
        } catch {
          // Sin soltarla, esa respuesta final se tomaría por otra espera.
        }
      }
    }

    if (r.usage !== null) {
      // Lo que gastó el subagente en esta respuesta, para su línea de detalle en «Agentes».
      if (agentId !== undefined) await registrarGastoAgente($, agentId, r.usage, r.usage.model || e.model, e.effort)
      const uso = r.usage
      try {
        await anotarUso($, r.usage.model || e.model, e.effort, e.agentId !== undefined, r.usage)
        fallaAnotar = false
      } catch {
        // Perder una cuenta es mejor que frenar la respuesta.
        if (!fallaAnotar) avisar($, 'No se pudo anotar el consumo de esta respuesta: Consumo mostrará de menos.')
        fallaAnotar = true
      }
      // El caché del prompt es del hilo principal; las respuestas de los subagentes no lo mueven.
      if (e.agentId === undefined) {
        try {
          const hora = await $.clock.now()
          await update($, cache, antes => anotarCache(antes ?? null, uso, hora))
        } catch {
          // Sin la cuenta regresiva la respuesta sigue igual.
        }
      }
    }

    return r
  })

  // El turno del hilo principal terminó: ninguna fila espera ya una herramienta.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      try {
        // Los subagentes que esperan su tarea de fondo siguen esperando: su glifo de actividad no vuelve a ○.
        const filas = filasEnEspera(await read($, agentes))
        await update($, actividad, a => limpiarPendientes(a, filas))
      } catch {
        // La espera caduca sola a los 30 min.
      }
    }

    return next(e)
  })

  // Solo observa: la herramienta corre y su resultado vuelve tal cual (un error de `next` no se traga).
  on('tool.call', async ($, e, next) => {
    // La pestaña «Agentes» anota la herramienta antes y, al volver, su archivo o el cierre de su `Agent`; el resultado y el error de `next` pasan intactos.
    await contarHerramienta($, e.agentId, (e as unknown as Record<string, unknown>).run_in_background === true)
    let r: Awaited<ReturnType<typeof next>>
    try {
      r = await next(e)
    } catch (error) {
      await anotarAlVolver($, e, undefined, false)
      throw error
    }
    await anotarAlVolver($, e, r, true)

    return r
  })

  // Solo observa: el lanzamiento sigue su camino (nunca se niega) y su resultado, o su error, vuelve tal cual.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    // Cualquier subagente queda anotado para la pestaña «Agentes»; sin `agentId` en el resultado no hay nada que anotar.
    try {
      const vivo = objeto(r)?.agentId
      const t = await $.clock.now()
      await update($, agentes, antes => anotarAgente(antes ?? [], { id: vivo, tipo: e.subagentType, descripcion: e.description, llamada: e.tool_use_id, t }))
    } catch {
      // Sin la anotación, la pestaña «Agentes» no lo muestra.
    }

    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const m = await read($, medida)
    const esf = await read($, esfuerzo)
    const d = await read($, desglose)
    const ocupado = await read($, precisando)
    const semLeido = await read($, consumo)
    const sesLeido = await read($, sesion)
    const act = await read($, actividad)
    const per = periodoValido(await read($, periodo))
    const sem = esConsumoVigente(semLeido) && semLeido.periodo === per ? semLeido : null
    const ses = esConsumoVigente(sesLeido) ? sesLeido : null
    // Atoms nuevos: tras un `/reload-plugins` el estado anterior puede no traerlos.
    const pestGuardada = (await read($, pestana)) ?? 'inicio'
    const corridasFlujos = (await read($, flujos)) ?? null
    const fallaLeida = (await read($, fallaFlujos)) ?? null
    const fallaConsumoLeida = (await read($, fallaConsumo)) ?? false
    const cac = (await read($, cache)) ?? null
    const ags = (await read($, agentes)) ?? []
    const arcs = (await read($, archivos)) ?? []
    await read($, ahora)
    const paso = (await read($, fase)) ?? 0
    let datos: DatosOpencode | null = null
    try {
      datos = leerDatosOpencode(await read($, datosOpencode), pestanaValida(pestGuardada) === 'consumo')
    } catch {
      // Sin la extensión, el panel se dibuja como sin opencode.
    }
    let aviso: string | null = null
    try {
      const v = await read($, avisoOpencode)
      aviso = typeof v === 'string' && v.length > 0 ? v : null
    } catch {
      // Sin la extensión, no hay aviso que mostrar.
    }
    const corriendoOpencode = totalEnCursoOpencode(datos?.agentes)
    const hayAgentes = ags.length > 0 || (datos?.agentes.length ?? 0) > 0
    const t = await $.clock.now()

    // «Agentes» solo existe con algún agente anotado: oculta, dibuja «Inicio» y la preferencia guardada no se borra.
    const pest = pestanaValida(pestGuardada, { agentes: hayAgentes })

    // Todo va en tarjetas con borde: lo de dentro mide el cuerpo menos el marco.
    const interior = Math.max(1, e.props.bodyColumns - MARCO)
    const ancho = Math.max(6, Math.min(40, interior))

    /**
     * Una barra de `barra`: lo lleno en `color` y lo vacío, los espacios del final, con fondo `FONDO_VACIO`.
     * Un tramo de largo 0 no lleva `Text`.
     */
    const pintarBarra = (clave: string, texto: string, color: Color | undefined) => {
      const lleno = texto.trimEnd()
      const vacio = texto.slice(lleno.length)

      return [
        ...(lleno === '' ? [] : [<Text key={`${clave}-lleno`} color={color}>{lleno}</Text>]),
        ...(vacio === '' ? [] : [<Text key={`${clave}-vacio`} backgroundColor={FONDO_VACIO}>{vacio}</Text>]),
      ]
    }

    /**
     * La barra de una fila: un `Text` por tramo (principal, subagente y vacío), sin los de largo 0.
     * Con `activa` (petición en curso) su parte llena destella con `conPulso` en `DESTELLO`, al ritmo del atom `fase`; fuera del destello cada tramo conserva su color.
     */
    const barraConTramos = (parte: number, sub: number, anchoBarra: number, activa: boolean) => {
      const b = barraPartida(parte, sub, anchoBarra)
      const llenos: TrozoBarra[] = [
        { texto: b.principal, color: 'claude' },
        { texto: b.sub, color: COLOR_SUB },
      ]
      // Solo palpita lo lleno: lo vacío queda quieto.
      const trozos = activa ? conPulso(llenos, paso, DESTELLO) : unirPorColor(llenos)

      return [
        ...trozos.flatMap((x, i) => pintarBarra(`trozo-${i}`, x.texto, x.color)),
        ...pintarBarra('trozo', b.vacio, undefined),
      ]
    }

    /** Una fila es de opencode si su modelo|esfuerzo sale de las claves de su registro; las de Claude conservan su actividad. */
    const esDeOpencode = (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) =>
      clavesOpencode.has(`${f.modelo}|${nombreEsfuerzo(f.esfuerzo)}`)
    /** El « xN» de una fila: N = agentes en curso con su modelo·esfuerzo (0 sin ninguno). */
    const enCurso = (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) =>
      esDeOpencode(clavesOpencode, f)
        ? enCursoOpencode(datos?.agentes, f.modelo, f.esfuerzo)
        : agentesEnCurso(ags, `${f.modelo} ${f.esfuerzo}`)
    /** El estado de una fila para su glifo de actividad: activo, espera o inactivo. */
    const estadoFila = (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) =>
      esDeOpencode(clavesOpencode, f)
        ? (enCurso(clavesOpencode, f) > 0 ? 'activo' : 'inactivo')
        : estadoDeFila(act, idsDeActividad(f), t)

    /**
     * Tokens por modelo y esfuerzo de la sesión.
     * Alinea en columnas las etiquetas de sus propias filas (familia · versión · esfuerzo).
     * Bajo cada fila va su barra con el % de la sección (barra + % = ancho).
     * Con `conActividad`, cada fila lleva un solo glifo de actividad (● ◐ ○) y « xN» (`agentesEnCurso`, x0 sin ninguno). El glifo
     * lleva el color de la fila (`estadoDeFila`): verde si alguna petición está en vuelo, amarillo si espera, gris si está inactiva.
     * Con `conDesglose`, bajo la barra de cada fila con subagentes va su desglose (`desgloseTramos`).
     * El encabezado lleva el total y la salida.
     */
    const tabla = (
      titulo: string,
      prefijo: string,
      s: Consumo | null,
      desde: string | null,
      conActividad = false,
      conDesglose = false,
      cabecera: JSX.Element | null = null,
      subtotales: { claude: number; opencode: number } | null = null,
      clavesOpencode: ReadonlySet<string> = new Set(),
    ) => {
      const conSalida = s === null ? '' : totalConSalida(s.total, s.salida)
      // Las etiquetas van en columnas y dejan sitio a las cifras y, con `conActividad`, al sufijo « ● xN».
      const anchoSufijo =
        conActividad && s !== null ? Math.max(0, ...s.filas.map(f => ' ● x'.length + String(enCurso(clavesOpencode, f)).length)) : 0
      const etiquetas =
        s !== null ? etiquetasAlineadas(s.filas, Math.max(1, interior - COLUMNAS_CIFRAS - anchoSufijo)) : []

      return (
        <Box key={`tabla-${prefijo}`} flexDirection="column" marginTop={prefijo === 'n' ? 0 : 1}>
          <Box>
            <Box flexGrow={1}>
              {cabecera ?? <Text bold color="claude">{titulo}</Text>}
              {/* Esta sesión vacía cabe en una línea: el título y, detrás, lo que falta. */}
              {cabecera === null && prefijo === 'n' && (s === null || s.filas.length === 0) && (
                <Text dimColor>{' · sin respuestas anotadas'}</Text>
              )}
            </Box>
            {cabecera === null && s !== null && s.total > 0 && <Text>{conSalida}</Text>}
          </Box>
          {s === null || s.filas.length === 0 ? (
            prefijo === 'n' ? null : <Text dimColor>sin respuestas anotadas todavía</Text>
          ) : (
            <Box flexDirection="column">
              <Box>
                <Box flexGrow={1}>
                  <Text dimColor>modelo · esfuerzo</Text>
                </Box>
                <Text dimColor>{'total'.padStart(7)}</Text>
                <Text dimColor>{'salida'.padStart(7)}</Text>
              </Box>
              {s.filas.map((f, indice) => {
                const parte = s.total > 0 ? (f.total / s.total) * 100 : 0

                return (
                  <Box
                    key={`${prefijo}-${f.modelo}-${f.esfuerzo}-${f.origen}`}
                    flexDirection="column"
                    marginTop={prefijo === 'n' && indice > 0 ? 1 : 0}
                  >
                    <Box>
                      <Box flexGrow={1}>
                        <Text wrap="truncate-end">{etiquetas[indice] ?? ''}</Text>
                        {conActividad && (
                          <Text color={COLOR_ACTIVIDAD[estadoFila(clavesOpencode, f)]}>{` ${GLIFO_ACTIVIDAD[estadoFila(clavesOpencode, f)]}`}</Text>
                        )}
                        {conActividad && <Text dimColor>{` x${enCurso(clavesOpencode, f)}`}</Text>}
                      </Box>
                      <Text>{tokens(f.total).padStart(7)}</Text>
                      <Text dimColor>{tokens(f.salida).padStart(7)}</Text>
                    </Box>
                    <Box>
                      {barraConTramos(
                        parte,
                        ((f.sub ?? 0) / s.total) * 100,
                        Math.max(1, ancho - 7),
                        conActividad && estadoFila(clavesOpencode, f) === 'activo',
                      )}
                      <Text dimColor>{pct(parte).padStart(7)}</Text>
                    </Box>
                    {conDesglose && desgloseTramos(f, ancho) !== '' && (
                      <Text dimColor wrap="truncate-end">
                        {desgloseTramos(f, ancho)}
                      </Text>
                    )}
                  </Box>
                )
              })}
            </Box>
          )}
          {subtotales !== null && subtotales.opencode > 0 && (
            <Text key={`subtotales-${prefijo}`} dimColor wrap="truncate-end">
              {lineaSubtotales(subtotales.claude, subtotales.opencode, Math.min(interior, COLUMNAS))}
            </Text>
          )}
          {s !== null && (desde !== null || s.total > 0) && (
            <Box key={`nota-${prefijo}`} marginTop={prefijo === 'n' ? 1 : 0}>
              <Text dimColor wrap="truncate-end">
                {[cabecera !== null && s.total > 0 ? conSalida : null, desde, s.total > 0 ? 'total incluye caché' : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </Box>
          )}
        </Box>
      )
    }

    const limites = m?.limites ?? []
    const nivel = esf === null ? '—' : esf.nivel

    if (e.props.placement === 'inline') {
      const r = d === null ? null : resumenContexto(d)
      const compacta = r !== null && r.compacta
      const pctCtx = compacta ? r.porcentaje : m?.porcentaje

      return (
        <Text wrap="truncate-end">
          {'ctx '}
          <Text key="linea-ctx" color={pctCtx === undefined ? 'subtle' : compacta ? tonoCompactacion(pctCtx) : tono(pctCtx)}>
            {pctCtx === undefined ? '—' : `${pctCtx}%`}
          </Text>
          {limites.flatMap(l => {
            const hasta = l.resetsAt === undefined ? NaN : Date.parse(l.resetsAt)
            const vencido = yaReinicio(hasta, t)
            const reinicio = Number.isNaN(hasta) ? '' : ` (${falta(t, hasta)})`

            return [
              ` · ${nombreCorto(l.kind)} `,
              <Text key={`linea-${l.kind}`} color={vencido ? 'subtle' : tono(l.percentUsed)}>
                {vencido ? '—' : `${l.percentUsed}%`}
              </Text>,
              reinicio,
            ]
          })}
          {` · esfuerzo ${nivel}`}
        </Text>
      )
    }

    /**
     * Los botones de las pestañas, arriba de todo en todas las vistas, repartidos en filas según el ancho (cada uno mide `[ label ]`;
     * las etiquetas son cortas para que las pestañas fijas quepan en una fila de 32 columnas).
     */
    const botones = [
      { clave: 'pestana-inicio', pestana: 'inicio', hotkey: 'i', label: 'Inicio', alPulsar: () => elegirPestana($, 'inicio') },
      { clave: 'pestana-consumo', pestana: 'consumo', hotkey: 'c', label: 'Consumo', alPulsar: () => elegirPestana($, 'consumo') },
      { clave: 'pestana-flujos', pestana: 'flujos', hotkey: 'f', label: 'Flujos', alPulsar: () => elegirPestana($, 'flujos') },
      ...(hayAgentes ? [{ clave: 'pestana-agentes', pestana: 'agentes', hotkey: 'a', label: 'Agentes', alPulsar: () => elegirPestana($, 'agentes') }] : []),
    ]
    const filasPestanas = repartir(
      botones.map(b => `[ ${b.label} ]`.length),
      e.props.bodyColumns,
    )
    const filaPestanas = (
      <Box key="pestanas" flexDirection="column">
        {filasPestanas.map(fila => (
          <Box key={`pestanas-${fila[0]}`}>
            {fila.flatMap(i => {
              const b = botones[i]

              // La pestaña abierta va en el color de acento; las demás, tenues.
              return b === undefined
                ? []
                : [
                    b.pestana === pest ? (
                      <Button key={b.clave} hotkey={b.hotkey} label={b.label} variant="primary" onPress={b.alPulsar} />
                    ) : (
                      <Button key={b.clave} hotkey={b.hotkey} label={b.label} dimColor onPress={b.alPulsar} />
                    ),
                  ]
            })}
          </Box>
        ))}
      </Box>
    )

    /** Una tarjeta: borde redondeado del color de su sección y un hueco de 1 a cada lado (`MARCO`). */
    const tarjeta = (clave: string, color: Color, contenido: JSX.Element) => (
      <Box key={clave} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1}>
        {contenido}
      </Box>
    )

    /** El título de una tarjeta, en negrita y con el color de su borde; `derecha` va tenue al otro extremo. */
    const tituloTarjeta = (texto: string, color: Color, derecha = '') => (
      <Box key={`titulo-${texto}`}>
        <Box flexGrow={1}>
          <Text bold color={color}>
            {texto}
          </Text>
        </Box>
        {derecha !== '' && <Text dimColor>{derecha}</Text>}
      </Box>
    )

    const periodos: { clave: string; periodo: Periodo; hotkey: string; label: string }[] = [
      { clave: 'periodo-hoy', periodo: 'hoy', hotkey: 'h', label: 'Hoy' },
      { clave: 'periodo-semana', periodo: 'semana', hotkey: 's', label: 'Semana' },
      { clave: 'periodo-mes', periodo: 'mes', hotkey: 'm', label: 'Mes' },
      { clave: 'periodo-anio', periodo: 'anio', hotkey: 'y', label: 'Año' },
      { clave: 'periodo-todo', periodo: 'todo', hotkey: 't', label: 'Todo' },
    ]
    /** Los botones de periodo, los mismos en «Consumo» y «Flujos»; el abierto va en el color de acento. */
    const filaPeriodos = (anchoInterior: number) => (
      <Box key="periodos" flexDirection="column">
        {repartir(periodos.map(p => `[ ${p.label} ]`.length), Math.min(anchoInterior, COLUMNAS)).map(fila => (
          <Box key={`periodos-${fila[0]}`}>
            {fila.flatMap(i => {
              const p = periodos[i]

              return p === undefined
                ? []
                : [
                    p.periodo === per ? (
                      <Button key={p.clave} hotkey={p.hotkey} label={p.label} variant="primary" onPress={() => elegirPeriodo($, p.periodo)} />
                    ) : (
                      <Button key={p.clave} hotkey={p.hotkey} label={p.label} dimColor onPress={() => elegirPeriodo($, p.periodo)} />
                    ),
                  ]
            })}
          </Box>
        ))}
      </Box>
    )

    const estadoSesion = corriendoOpencode > 0 ? 'activo' : estadoDeFila(act ?? {}, Object.keys(act ?? {}), t)

    /** La cabecera del panel, en todas las vistas: el nombre y el estado de la sesión (el de su petición más activa, tenga o no fila). */
    const cabeceraPanel = (
      <Box key="cabecera-panel">
        <Box flexGrow={1}>
          <Text bold color="claude">
            {'◆ QCC'}
          </Text>
          <Text dimColor>{' · panel'}</Text>
        </Box>
        <Text color={COLOR_ACTIVIDAD[estadoSesion]}>{TEXTO_ACTIVIDAD[estadoSesion]}</Text>
      </Box>
    )

    /**
     * Los límites, bajo la fila de pestañas y en todas las vistas: una línea por límite
     * (etiqueta, mini barra, % y cuánto falta; barra y % con el tono del %). Sin límites, un aviso dim.
     * El borde lleva el tono del límite vigente más gastado, o `subtle` si no hay ninguno; un límite
     * cuyo reinicio ya llegó va en `subtle`.
     */
    const vigentes = limites.filter(l => !yaReinicio(l.resetsAt === undefined ? undefined : Date.parse(l.resetsAt), t))
    const colorLimites: Color = vigentes.length === 0 ? 'subtle' : tono(Math.max(...vigentes.map(l => l.percentUsed)))
    const bloqueLimites = tarjeta(
      'tarjeta-limites',
      colorLimites,
      <Box key="limites" flexDirection="column">
        {tituloTarjeta('LÍMITES', colorLimites)}
        {limites.length === 0 ? (
          <Text dimColor wrap="wrap">
            {m?.tokens !== undefined
              ? 'sin datos de límites: solo llegan con un plan de suscripción'
              : 'límites tras la 1.ª respuesta'}
          </Text>
        ) : (
          limites.map(l => {
            const reinicio = l.resetsAt === undefined ? undefined : Date.parse(l.resetsAt)
            const linea = lineaLimite(l.kind, l.percentUsed, reinicio, t, interior)
            const color = yaReinicio(reinicio, t) ? 'subtle' : tono(l.percentUsed)

            return (
              <Box key={`limite-${l.kind}`}>
                <Text>{`${linea.etiqueta} `}</Text>
                {pintarBarra('barra', linea.barra, color)}
                <Text bold color={color}>{linea.cifra}</Text>
                {linea.cola !== '' && <Text dimColor>{linea.cola}</Text>}
              </Box>
            )
          })
        )}
      </Box>,
    )

    /**
     * Leyenda de los tramos de las barras de las dos tablas; se dibuja en «Inicio» y en «Consumo».
     * Las entradas van en filas (`repartir`) de hasta `COLUMNAS`. Con `conTitulos`, los títulos `total`,
     * `sal` (con `conSal`) y `%` van a la derecha de la primera fila, hasta el interior de la tarjeta;
     * si ahí no caben van en una fila propia, y si tampoco caben en ella se omiten.
     */
    const entradasLeyenda = [
      { color: 'claude', nombre: 'directo' },
      { color: COLOR_SUB, nombre: 'subagentes' },
    ]
    const anchoTitulosModelos = (conSal: boolean) => 10 + (conSal ? 6 : 0)
    const leyenda = (separada: boolean, conTitulos = false, conSal = false) => {
      const filasLeyenda = repartir(
        entradasLeyenda.map(entrada => 2 + entrada.nombre.length),
        Math.min(interior, COLUMNAS),
        2,
      )
      const anchoFila = (fila: readonly number[]) =>
        fila.reduce((s, i) => {
          const entrada = entradasLeyenda[i]

          return s + (entrada === undefined ? 0 : 2 + entrada.nombre.length)
        }, 0) + Math.max(0, fila.length - 1) * 2
      // Un Box y no un fragmento: el panel apila en columna los hijos de un fragmento.
      const titulos = (
        <Box key="titulos" flexShrink={0}>
          <Text key="titulo-total" dimColor>{'total'.padStart(6)}</Text>
          {conSal && <Text key="titulo-sal" dimColor>{'sal'.padStart(6)}</Text>}
          <Text key="titulo-pct" dimColor>{'%'.padStart(4)}</Text>
        </Box>
      )
      const conTitulosEnFila =
        conTitulos &&
        (filasLeyenda[0] === undefined || anchoFila(filasLeyenda[0]) + anchoTitulosModelos(conSal) <= interior)
      const conTitulosSueltos = conTitulos && !conTitulosEnFila && anchoTitulosModelos(conSal) <= interior

      return (
        <Box key="leyenda" flexDirection="column" marginTop={separada ? 1 : 0}>
          {filasLeyenda.map((fila, indice) => (
            <Box key={`leyenda-${fila[0]}`}>
              {fila.flatMap((indiceEntrada, i) => {
                const entrada = entradasLeyenda[indiceEntrada]

                return entrada === undefined
                  ? []
                  : [
                      ...(i === 0 ? [] : [<Text key={`separador-${entrada.nombre}`}>{'  '}</Text>]),
                      <Text key={`color-${entrada.nombre}`} color={entrada.color}>
                        ■
                      </Text>,
                      <Text key={`nombre-${entrada.nombre}`} dimColor wrap="truncate-end">
                        {' ' + entrada.nombre}
                      </Text>,
                    ]
              })}
              {conTitulosEnFila && indice === 0 && <Box key="hueco" flexGrow={1} />}
              {conTitulosEnFila && indice === 0 && titulos}
            </Box>
          ))}
          {conTitulosSueltos && (
            <Box key="leyenda-titulos">
              <Box flexGrow={1} />
              {titulos}
            </Box>
          )}
        </Box>
      )
    }

    // Cada pestaña dibuja la fila de pestañas y solo su contenido; `pestana-inicio` vuelve a «Inicio».
    if (pest === 'agentes') {
      let raiz = ''
      try {
        raiz = (await $.session.root()) ?? ''
      } catch {
        // Sin raíz, las rutas salen enteras.
      }

      /**
       * La pestaña «Agentes»: el resumen, por subagente una línea con el glifo de su estado, el rol, el tiempo y las herramientas y debajo su
       * descripción (primero los que están en curso o esperando y después los terminados, y dentro de cada grupo el más reciente primero), y los
       * archivos tocados, de lo más reciente a lo más viejo.
       */
      const lineasAgentes = resumenAgentes(ags, arcs, t, Math.min(interior, COLUMNAS), datos?.agentes ?? [], raiz)
      const totalArchivos = arcs?.length ?? 0
      const tituloArchivos = totalArchivos > TOPE_ARCHIVOS ? `Archivos tocados · ${TOPE_ARCHIVOS} de ${totalArchivos}` : 'Archivos tocados'
      const bloqueAgentes = (
        <Box key="agentes-bloque" flexDirection="column">
          {tarjeta(
            'tarjeta-agentes',
            'permission',
            <Box key="agentes" flexDirection="column">
              {/* El resumen hace de título de la tarjeta. */}
              <Text key="agentes-resumen" bold color="permission" wrap="wrap">
                {lineasAgentes.resumen}
              </Text>
              {lineasAgentes.agentes.map((a, i) => (
                <Box key={`agente-${i}`} flexDirection="column">
                  <Box>
                    <Text color={a.color}>{`${a.glifo} `}</Text>
                    <Box flexGrow={1}>
                      <Text bold wrap="truncate-end">{a.rol}</Text>
                    </Box>
                    <Box flexShrink={0}>
                      <Text dimColor>{a.cola}</Text>
                    </Box>
                  </Box>
                  {a.descripcion !== '' && (
                    <Text dimColor wrap="truncate-end">
                      {`  ${a.descripcion}`}
                    </Text>
                  )}
                  {a.detalle !== '' && (
                    <Text dimColor wrap="truncate-end">
                      {a.detalle}
                    </Text>
                  )}
                </Box>
              ))}
            </Box>,
          )}
          {lineasAgentes.archivos.length > 0 &&
            tarjeta(
              'tarjeta-archivos',
              'success',
              <Box key="agentes-archivos" flexDirection="column">
                <Text bold color="success" wrap="truncate-end">
                  {tituloArchivos}
                </Text>
                {lineasAgentes.archivos.map((a, i) => (
                  <Box key={`archivo-${i}`}>
                    <Text wrap="truncate-end">{a.ruta}</Text>
                    <Box flexShrink={0}>
                      <Text dimColor>{a.cola}</Text>
                    </Box>
                  </Box>
                ))}
              </Box>,
            )}
        </Box>
      )

      return (
        <Box flexDirection="column">
          {cabeceraPanel}
          {filaPestanas}
          {bloqueLimites}
          {bloqueAgentes}
        </Box>
      )
    }

    if (pest === 'flujos') {
      const desde = per === 'todo' ? 0 : rangoPeriodo(per, limites, t, null).desde
      const lista = Array.isArray(corridasFlujos) ? resumenFlujos(corridasFlujos, desde) : []
      const cabeceraF = Array.isArray(corridasFlujos) ? cabeceraFlujos(corridasFlujos, per, desde, ancho) : []

      return (
        <Box flexDirection="column">
          {cabeceraPanel}
          {filaPestanas}
          {bloqueLimites}
          {tarjeta(
            'tarjeta-flujos',
            'claude',
            <Box key="flujos" flexDirection="column">
              {filaPeriodos(interior)}
              {cabeceraF.length > 0 && (
                <Box key="flujos-cabecera" flexDirection="column" marginTop={1}>
                  <Text key="flujos-cabecera-0" bold color="claude" wrap="truncate-end">
                    {cabeceraF[0] ?? ''}
                  </Text>
                  <Text key="flujos-cabecera-1" dimColor wrap="truncate-end">
                    {cabeceraF[1] ?? ''}
                  </Text>
                </Box>
              )}
              {corridasFlujos === null ? (
                <Box key="flujos-vacio" marginTop={1}>
                  <Text dimColor>leyendo registros…</Text>
                </Box>
              ) : corridasFlujos === 'error' ? (
                <Box key="flujos-vacio" flexDirection="column" marginTop={1}>
                  <Text dimColor>no se pudieron leer los registros</Text>
                  {fallaLeida !== null && (
                    <Text key="flujos-motivo" dimColor wrap="wrap">
                      {fallaLeida}
                    </Text>
                  )}
                </Box>
              ) : lista.length === 0 ? (
                <Box key="flujos-vacio" flexDirection="column" marginTop={1}>
                  {fallaLeida !== null && (
                    <Text key="flujos-sin-actualizar" color="warning" wrap="wrap">
                      {`sin actualizar: ${fallaLeida}`}
                    </Text>
                  )}
                  <Text dimColor>sin corridas en este periodo</Text>
                </Box>
              ) : (
                <Box key="flujos-lista" flexDirection="column" marginTop={1}>
                  {fallaLeida !== null && (
                    <Text key="flujos-sin-actualizar" color="warning" wrap="wrap">
                      {`sin actualizar: ${fallaLeida}`}
                    </Text>
                  )}
                  {lista.map((f, i) => {
                    const [primera, segunda] = lineasFlujo(f, ancho)
                    const [resto, fallo] = partirFallo(segunda, f.errores)
                    const cuando = haceCuanto(f.ultima, t)
                    const cabe = primera.length + 1 + cuando.length <= ancho

                    return (
                      <Box key={`flujo-${f.flujo}`} flexDirection="column" marginTop={i === 0 && fallaLeida === null ? 0 : 1}>
                        <Box key={`flujo-${f.flujo}-primera`}>
                          <Box flexGrow={1}>
                            <Text key={`flujo-${f.flujo}-1`} bold wrap="truncate-end">
                              {primera}
                            </Text>
                          </Box>
                          {cabe && (
                            <Text key={`flujo-${f.flujo}-cuando`} dimColor>{` ${cuando}`}</Text>
                          )}
                        </Box>
                        {fallo === '' ? (
                          <Text key={`flujo-${f.flujo}-2`} dimColor wrap="truncate-end">
                            {segunda}
                          </Text>
                        ) : (
                          <Box key={`flujo-${f.flujo}-2`}>
                            <Text dimColor>{resto}</Text>
                            <Text key={`flujo-${f.flujo}-fallo`} color={f.flujo === 'commit' ? 'error' : 'warning'}>
                              {fallo}
                            </Text>
                          </Box>
                        )}
                      </Box>
                    )
                  })}
                </Box>
              )}
            </Box>,
          )}
        </Box>
      )
    }

    if (pest === 'consumo') {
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
      const claudeSolo = semUnida
      const sinHistorialOpencode =
        (per === 'mes' || per === 'anio' || per === 'todo') && datos !== null && datos.porDia === undefined
      const resumenLineas = vista === null ? [] : resumenPeriodo(vista, per, t, ancho)
      const filasPestanasExtra = Math.max(0, filasPestanas.length - 1)
      const primeraFilaLeyenda = repartir(
        entradasLeyenda.map(entrada => 2 + entrada.nombre.length),
        Math.min(interior, COLUMNAS),
        2,
      )[0] ?? []
      const anchoPrimeraLeyenda =
        primeraFilaLeyenda.reduce((s, i) => {
          const entrada = entradasLeyenda[i]

          return s + (entrada === undefined ? 0 : 2 + entrada.nombre.length)
        }, 0) + Math.max(0, primeraFilaLeyenda.length - 1) * 2
      const lineasTitulos = interior >= 10 && interior < 40 && anchoPrimeraLeyenda + 10 > interior ? 1 : 0
      const conDatos = vista !== null && vista.filas.length > 0
      const claudeParaOrigen: Consumo = claudeSolo ?? {
        desde: vista?.desde ?? rango.desde,
        filas: [],
        total: 0,
        salida: 0,
        cuentas: [0, 0, 0, 0],
        registroDesde: null,
        unidad: vista?.unidad ?? rango.unidad,
        tramos: [],
      }
      const origen = conDatos && vista !== null ? origenes(claudeParaOrigen, vista) : null
      const filasComposicion = origen !== null && vista !== null ? composicion(origen, vista.cuentas, ancho) : []
      const partes = origen === null ? [] : partesDeOrigen(origen)
      const filasBase =
        typeof e.props.scroll?.bodyRows === 'number' ? e.props.scroll.bodyRows - LINEAS_ARRIBA - LINEAS_FIJAS : 6
      const clavesPeriodo = clavesDeOpencode(registroOp)
      const cabecera = vista === null ? null : cabeceraConsumo(vista, per, ancho)
      const filasColores = repartir(
        COLORES_TOKENS.map(([nombre]) => 2 + nombre.length),
        Math.min(interior, COLUMNAS),
        2,
      )
      const filasOrigen = repartir(
        partes.map(p => 2 + p.length),
        Math.min(interior, COLUMNAS),
        2,
      )
      const filasLibres =
        filasBase -
        (resumenLineas.length > 0 ? resumenLineas.length + 1 : 0) -
        filasPestanasExtra -
        lineasTitulos -
        (conDatos ? filasColores.length + filasOrigen.length : 0) -
        (aviso !== null ? 1 + Math.ceil(aviso.length / Math.max(1, interior)) : 0) -
        (fallaConsumoLeida && sem !== null
          ? 1 + Math.ceil(SIN_ACTUALIZAR_CONSUMO.length / Math.max(1, interior))
          : 0) -
        (sinHistorialOpencode && conDatos
          ? 1 + Math.ceil(NOTA_SIN_HISTORIAL.length / Math.max(1, interior))
          : 0)
      const N = Math.min(10, Math.max(3, filasLibres))
      const ev = conDatos && vista !== null && vista.tramos.length > 0
        ? evolucion(vista.tramos, vista.unidad, Math.max(1, ancho - ANCHO_MAXIMO), 4, t)
        : null
      const modelos = conDatos && vista !== null ? juntarOtros(vista, 0.005, N) ?? vista : null
      const filasModelos = modelos?.filas ?? []
      const maxFila = Math.max(0, ...filasModelos.map(f => f.total))
      const enMarcha = filasModelos.map(f =>
        (per === 'hoy' || per === 'semana') && esDeOpencode(clavesPeriodo, f) ? enCurso(clavesPeriodo, f) : 0,
      )
      const sufijo = Math.max(0, ...enMarcha.map(n => (n > 0 ? 4 + String(n).length : 0)))
      const etiquetasCompletas = etiquetasAlineadas(filasModelos, 999)
      const largoEtiqueta = Math.max(0, ...etiquetasCompletas.map(e => e.length))
      const topeConSal = Math.max(8, interior - 4 - 1 - 6 - 6 - 4 - sufijo)
      const conSal = interior >= 40 && largoEtiqueta <= topeConSal
      const topeEtiqueta = Math.max(8, interior - 4 - 1 - 6 - (conSal ? 6 : 0) - 4 - sufijo)
      const etiquetasModelos = etiquetasAlineadas(filasModelos, topeEtiqueta)
      const anchoEtiqueta = Math.max(0, ...etiquetasModelos.map(e => e.length))
      const anchoBarraModelos = Math.max(4, ancho - anchoEtiqueta - sufijo - 1 - 6 - (conSal ? 6 : 0) - 4)

      return (
        <Box flexDirection="column">
          {cabeceraPanel}
          {filaPestanas}
          {bloqueLimites}
          {tarjeta(
            'tarjeta-consumo',
            'claude',
            <Box key="consumo" flexDirection="column">
              {filaPeriodos(interior)}
              {cabecera !== null && (
                <Box key="consumo-cabecera" flexDirection="column" marginTop={1}>
                  <Text key="cabecera-0" bold color="claude" wrap="truncate-end">
                    {cabecera[0] ?? ''}
                  </Text>
                  <Text key="cabecera-1" dimColor wrap="truncate-end">
                    {cabecera[1] ?? ''}
                  </Text>
                </Box>
              )}
              {resumenLineas.length > 0 && (
                <Box key="consumo-resumen" flexDirection="column" marginTop={1}>
                  {resumenLineas.map((linea, i) => (
                    <Text key={`resumen-${i}`} dimColor wrap="truncate-end">
                      {linea}
                    </Text>
                  ))}
                </Box>
              )}
              {!conDatos ? (
                <Box key="consumo-vacio" flexDirection="column" marginTop={1}>
                  {sem === null ? (
                    fallaConsumoLeida ? (
                      <Text dimColor wrap="wrap">
                        no se pudo leer el consumo; se reintenta solo
                      </Text>
                    ) : (
                      <Text dimColor>leyendo consumo…</Text>
                    )
                  ) : (
                    <>
                      {fallaConsumoLeida && (
                        <Text key="consumo-sin-actualizar" color="warning" wrap="wrap">
                          {SIN_ACTUALIZAR_CONSUMO}
                        </Text>
                      )}
                      <Text dimColor>
                        {per === 'todo' ? 'sin respuestas anotadas todavía' : 'sin consumo en este periodo'}
                      </Text>
                    </>
                  )}
                </Box>
              ) : (
                <Box key="consumo-datos" flexDirection="column">
                  {fallaConsumoLeida && (
                    <Box key="consumo-sin-actualizar" marginTop={1}>
                      <Text color="warning" wrap="wrap">
                        {SIN_ACTUALIZAR_CONSUMO}
                      </Text>
                    </Box>
                  )}
                  {ev !== null && (
                    <Box key="consumo-evolucion" flexDirection="column" marginTop={1}>
                      {ev.filas.map((linea, i) => {
                        const actual = ev.actual

                        return (
                          <Text key={`evolucion-fila-${i}`} wrap="truncate-end">
                            {actual === null && (
                              <Text color="claude" dimColor>
                                {linea}
                              </Text>
                            )}
                            {actual !== null && (
                              <Text color="claude" dimColor>
                                {linea.slice(0, actual.ini)}
                              </Text>
                            )}
                            {actual !== null && <Text color="claude">{linea.slice(actual.ini, actual.fin)}</Text>}
                            {actual !== null && (
                              <Text color="claude" dimColor>
                                {linea.slice(actual.fin)}
                              </Text>
                            )}
                            {i === 0 && <Text dimColor>{` máx ${tokens(ev.maximo)}`}</Text>}
                          </Text>
                        )
                      })}
                      <Text dimColor>{ev.eje}</Text>
                    </Box>
                  )}
                  <Box key="consumo-modelos" flexDirection="column" marginTop={1}>
                    {leyenda(false, true, conSal)}
                    <Box key="tabla-s" flexDirection="column">
                      {filasModelos.map((f, i) => {
                        const parte = maxFila > 0 ? (f.total / maxFila) * 100 : 0
                        const sub = maxFila > 0 ? ((f.sub ?? 0) / maxFila) * 100 : 0
                        const redondo = vista !== null && vista.total > 0 ? Math.round((f.total / vista.total) * 100) : 0
                        const porcentaje = redondo === 0 && f.total > 0 ? '<1%' : `${redondo}%`

                        return (
                          <Box key={`s-${f.modelo}-${f.esfuerzo}-${f.origen}`}>
                            <Box flexGrow={1}>
                              <Text wrap="truncate-end">{etiquetasModelos[i]?.padEnd(anchoEtiqueta) ?? ''}</Text>
                              {enMarcha[i] > 0 && (
                                <Text color={COLOR_ACTIVIDAD[estadoFila(clavesPeriodo, f)]}>{` ${GLIFO_ACTIVIDAD[estadoFila(clavesPeriodo, f)]}`}</Text>
                              )}
                              {enMarcha[i] > 0 && <Text dimColor>{` x${enMarcha[i]}`}</Text>}
                            </Box>
                            {barraConTramos(parte, sub, anchoBarraModelos, false)}
                            <Text>{tokens(f.total).padStart(6)}</Text>
                            {conSal && <Text dimColor>{tokens(f.salida).padStart(6)}</Text>}
                            <Text>{porcentaje.padStart(4)}</Text>
                          </Box>
                        )
                      })}
                    </Box>
                  </Box>
                  <Box key="consumo-composicion" flexDirection="column" marginTop={1}>
                    {filasComposicion.flatMap(fila => {
                      const colores =
                        fila.etiqueta === 'origen'
                          ? ['claude', COLOR_SUB, 'permission']
                          : COLORES_TOKENS.map(([, color]) => color)
                      const lineas = [
                        <Box key={`composicion-${fila.etiqueta}`}>
                          <Text dimColor>{fila.etiqueta}</Text>
                          <Text>{'  '}</Text>
                          {fila.barra.flatMap((parte, i) => pintarBarra(`parte-${i}`, parte, colores[i]))}
                          {fila.leyenda === ''
                            ? null
                            : [
                                <Text key="espacio-leyenda">{' '}</Text>,
                                <Text key="leyenda" dimColor>
                                  {fila.leyenda}
                                </Text>,
                              ]}
                        </Box>,
                      ]
                      if (fila.etiqueta === 'origen') {
                        lineas.push(
                          ...filasOrigen.map((filaOrigen, indice) => (
                            <Box key={`colores-origen-${indice}`}>
                              {filaOrigen.flatMap((indiceParte, i) => {
                                const parte = partes[indiceParte]
                                const color = ['claude', COLOR_SUB, 'permission'][indiceParte]
                                if (parte === undefined || color === undefined) return []

                                return [
                                  ...(i === 0 ? [] : [<Text key={`separador-${indiceParte}`}>{'  '}</Text>]),
                                  <Text key={`color-${indiceParte}`} color={color}>
                                    ■
                                  </Text>,
                                  <Text key={`nombre-${indiceParte}`} dimColor wrap="truncate-end">
                                    {' ' + parte}
                                  </Text>,
                                ]
                              })}
                            </Box>
                          )),
                        )
                      }
                      if (fila.etiqueta === 'tokens') {
                        lineas.push(
                          ...filasColores.map((filaColores, indice) => (
                            <Box key={`colores-tokens-${indice}`}>
                              {filaColores.flatMap((indiceColor, i) => {
                                const entrada = COLORES_TOKENS[indiceColor]
                                if (entrada === undefined) return []
                                const [nombre, color] = entrada

                                return [
                                  ...(i === 0 ? [] : [<Text key={`separador-${nombre}`}>{'  '}</Text>]),
                                  <Text key={`color-${nombre}`} color={color}>
                                    ■
                                  </Text>,
                                  <Text key={`nombre-${nombre}`} dimColor wrap="truncate-end">
                                    {' ' + nombre}
                                  </Text>,
                                ]
                              })}
                            </Box>
                          )),
                        )
                      }

                      return lineas
                    })}
                  </Box>
                  {sinHistorialOpencode && (
                    <Box key="nota-s" marginTop={1}>
                      <Text dimColor wrap="wrap">
                        {NOTA_SIN_HISTORIAL}
                      </Text>
                    </Box>
                  )}
                </Box>
              )}
              {aviso !== null && (
                <Box key="nota-opencode" marginTop={1}>
                  <Text dimColor wrap="wrap">
                    {aviso}
                  </Text>
                </Box>
              )}
            </Box>,
          )}
        </Box>
      )
    }

    // La sesión unida por modelo·esfuerzo: la tabla de Inicio.
    const sesionUnida = ses === null ? null : unirOrigenes(ses)
    const sesionCon = conOpencode(sesionUnida, datos?.sesion, 'sub', 0, t)
    const sesionVista = sesionCon.semana
    const clavesSesion = clavesDeOpencode(datos?.sesion)

    /**
     * La cabecera de «Esta sesión»: «SESIÓN  Opus 5.5 · high», el modelo con el esfuerzo. El total de la sesión va en
     * la nota de abajo, no en esta fila.
     */
    const cabeceraSesion = (
      <Box key="sesion-cabecera">
        <Box flexShrink={0}>
          <Text bold color="claude">
            {'SESIÓN  '}
          </Text>
        </Box>
        <Box>
          <Text dimColor wrap="truncate-end">
            {esf === null ? '—' : `${familia(esf.modelo)} · ${nivel}`}
          </Text>
        </Box>
      </Box>
    )
    // Una sola fila como las de los límites: etiqueta, barra, cifra y cola. Con desglose y medición, solo etiqueta y
    // barra a todo el ancho: la cifra y los tokens ya van en la cabecera, pegada bajo la barra, y no se repiten.
    const lineaCtx = lineaContexto(m, interior)
    const resumen = d === null ? null : resumenContexto(d)
    // El caché del prompt: cuenta regresiva a su vencimiento (el TTL de la última respuesta, 5 min o 1 h) y tasa de aciertos.
    const quedaCache = restante(cac, t)
    const aciertos = tasaAciertos(cac)
    const lineaDeCache =
      cac === null || quedaCache === null
        ? 'caché: tras la 1.ª respuesta'
        : textoCache(quedaCache === 0 ? null : falta(t, cac.t + (cac.ttl ?? TTL_CACHE_MS)), aciertos, interior)
    const colorCache = quedaCache === null ? undefined : quedaCache === 0 ? 'error' : quedaCache <= 60_000 ? 'warning' : 'success'
    const barraAncha = d !== null && lineaCtx.medido
    const anchoBarra = barraAncha ? Math.max(3, interior - lineaCtx.etiqueta.length - 1) : lineaCtx.barra.length
    const enElPunto = resumen !== null && resumen.compacta && resumen.usados >= resumen.punto
    const faltanTexto =
      resumen !== null && resumen.compacta
        ? enElPunto
          ? 'a punto de compactar'
          : `faltan ${tokens(resumen.punto - resumen.usados)}`
        : ''
    // «a los N» evita leer «en N» como «dentro de N»; si no cabe junto a la otra cifra, «a N».
    const compactaLargo = resumen !== null && resumen.compacta ? `╰ compacta a los ${tokens(resumen.punto)}` : ''
    const compactaTexto = compactaLargo.length + faltanTexto.length + 1 > interior ? compactaLargo.replace('a los ', 'a ') : compactaLargo
    const compactacionEnColumna = compactaTexto.length + faltanTexto.length + 1 > interior
    // El borde del contexto lleva el tono de la compactación (o el de la medición sin desglose).
    const colorContexto: Color =
      resumen !== null ? tonoCompactacion(resumen.porcentaje) : lineaCtx.medido && m?.porcentaje !== undefined ? tono(m.porcentaje) : 'subtle'

    return (
      <Box flexDirection="column">
        {cabeceraPanel}
        {filaPestanas}
        {bloqueLimites}
        {tarjeta(
          'tarjeta-contexto',
          colorContexto,
          <Box key="contexto" flexDirection="column">
            {tituloTarjeta('CONTEXTO', colorContexto)}
            <Box key="contexto-fila">
              <Text>{`${lineaCtx.etiqueta} `}</Text>
              {d !== null ? (
                <Box>
                  {tramos(d.partes, anchoBarra).map((tr, i) => (
                    <Text key={`t${i}`} color={tr.color}>
                      {relleno(tr.tipo).repeat(tr.celdas)}
                    </Text>
                  ))}
                </Box>
              ) : (
                pintarBarra('barra', lineaCtx.barra, m?.porcentaje === undefined ? undefined : tono(m.porcentaje))
              )}
              {!barraAncha && (lineaCtx.medido && m?.porcentaje !== undefined ? (
                <Text color={tono(m.porcentaje)}>{lineaCtx.cifra}</Text>
              ) : (
                <Text dimColor>{lineaCtx.cifra}</Text>
              ))}
              {!barraAncha && lineaCtx.cola !== '' && <Text dimColor>{lineaCtx.cola}</Text>}
            </Box>

            {resumen !== null && (
              <Box key="resumen-ctx" justifyContent="space-between">
                <Box>
                  <Text bold color={tonoCompactacion(resumen.porcentaje)}>{`${resumen.porcentaje}%`}</Text>
                  {resumen.compacta && resumen.punto > 0 && <Text dimColor>{` de ${tokens(resumen.punto)}`}</Text>}
                </Box>
                <Text wrap="truncate-end">
                  <Text>{tokens(resumen.usados)}</Text>
                  <Text dimColor>{` / ${tokens(resumen.ventana)}`}</Text>
                </Text>
              </Box>
            )}
            {resumen !== null && resumen.compacta && (
              <Box
                key="compactacion-ctx"
                flexDirection={compactacionEnColumna ? 'column' : 'row'}
                justifyContent={compactacionEnColumna ? 'flex-start' : 'space-between'}
              >
                <Text dimColor>{compactaTexto}</Text>
                {enElPunto ? <Text color="error">{faltanTexto}</Text> : <Text dimColor>{faltanTexto}</Text>}
              </Box>
            )}
            <Box key="cache-ctx">
              {colorCache === undefined ? (
                <Text dimColor wrap="truncate-end">{lineaDeCache}</Text>
              ) : (
                <Text color={colorCache} wrap="truncate-end">{lineaDeCache}</Text>
              )}
            </Box>

            {d !== null && (
              <Box key="desglose" flexDirection="column" marginTop={1}>
                {ordenLeyenda(d.partes).map((p, i) => (
                  <Box key={`p-${p.nombre}`}>
                    <Text color={p.color}>{marcador(p.tipo)} </Text>
                    <Box flexGrow={1}>
                      <Text wrap="truncate-end">{p.nombre}</Text>
                      {i === 0 && p.tipo === 'usado' && resumen !== null && (
                        <Box marginLeft={1} flexShrink={0}>
                          <Text dimColor>{cuotaUsado(p.tokens, resumen.usados)}</Text>
                        </Box>
                      )}
                    </Box>
                    <Text>{tokens(p.tokens).padStart(6)}</Text>
                    <Text dimColor>{pctParte(p).padStart(7)}</Text>
                  </Box>
                ))}
                {m !== null && d.ventana !== m.ventana && (
                  <Text dimColor>% sobre la ventana de compactación ({tokens(d.ventana)})</Text>
                )}
              </Box>
            )}

            {d !== null && d.pesados.length > 0 && (
              <Box key="pesados" flexDirection="column" marginTop={1}>
                <Text dimColor>Lo más pesado</Text>
                {d.pesados.map((p, i) => (
                  <Box key={`h-${i}-${p.nombre}`}>
                    <Box flexGrow={1}>
                      <Text wrap="truncate-end">  {p.nombre}</Text>
                    </Box>
                    <Text>{tokens(p.tokens).padStart(6)}</Text>
                  </Box>
                ))}
              </Box>
            )}

            {d !== null && (
              <Box key="precisar-fila" marginTop={1}>
                <Button
                  key="precisar"
                  hotkey="p"
                  label={ocupado ? 'Precisando…' : 'Precisar'}
                  onPress={() => precisar($)}
                />
                <Text dimColor> {ocupado ? 'contando' : d.exacto ? 'exacto' : 'estimado'}</Text>
              </Box>
            )}
          </Box>,
        )}

        {tarjeta(
          'sesion-bloque',
          'claude',
          <Box key="sesion" flexDirection="column">
            {/* La hora anotada se redondea a la hora entera: «desde» mentiría en la sesión. */}
            <Box key="sesion-tabla" flexDirection="column">
              {tabla(
                'Esta sesión',
                'n',
                sesionVista,
                null,
                true,
                true,
                cabeceraSesion,
                { claude: sesionCon.claude, opencode: sesionCon.opencode },
                clavesSesion,
              )}
            </Box>

            {sesionVista !== null && sesionVista.filas.length > 0 && leyenda(true)}
          </Box>,
        )}
      </Box>
    )
  })
}
