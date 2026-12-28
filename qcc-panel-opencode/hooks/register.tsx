// Motor de panel-opencode: lee la base local de opencode en segundo plano y deja los datos en su $.state. No dibuja nada.

import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DatosOpencode, RegistroOpencode } from '../types'
import { avisoDeVinculos, causaDeFallo, comando, FALLO_LECTURA, FALLO_PROCESO, HORAS_REGISTRO, leerDatos, rutaBase, rutaVinculos } from './opencode'

/** Cada cuánto se relee la base de opencode. */
const REFRESCO_MS = 60_000
/** Cada cuánto se relee mientras hay agentes de opencode corriendo */
const REFRESCO_ACTIVO_MS = 15_000
/** Cada cuánto se pide el historial completo por día de opencode; ayer y hoy se releen cada minuto. */
const REFRESCO_DIAS_MS = 600_000
/** Tras `/clear` o `/resume` corre ya la lectura de la sesión nueva, como en qcc-panel. */
const ESPERA_CLEAR_MS = 1_000
/** Tope del proceso que lee la base de opencode. */
const TIMEOUT_MS = 20_000
/** Aviso cuando no se puede encontrar la carpeta personal para ubicar la base. */
const SIN_CARPETA = 'opencode: no se encontró la carpeta personal (USERPROFILE o HOME)'

const datos = atom({ plugin: 'panel-opencode', key: 'datos' } as const, null)
const aviso = atom({ plugin: 'panel-opencode', key: 'aviso' } as const, null)

/** Sube con cada `/clear` o `/resume`: una lectura que empezó antes no escribe lo que leyó. */
let epoca = 0
/** Lecturas de la base de opencode en curso. */
let enVuelo = 0
/** Hay un `/clear` o `/resume` esperando su lectura. */
let limpiando = false
/** Último historial completo por día, con los días recientes puestos encima; es de toda la base, así que `/clear` o `/resume` no lo borra. */
let dias: RegistroOpencode | null = null
/** Hora del último intento de historial que cuenta; `/clear` o `/resume` no la borra. */
let diasEn: number | null = null
/** La última lectura buena trajo algún agente corriendo */
let activos = false

/** Copia de los datos sin `porDia`, para no publicar como completo un historial ausente o de solo dos días. */
function sinPorDia(datos: DatosOpencode): DatosOpencode {
  const copia = { ...datos }
  delete copia.porDia

  return copia
}

/**
 * Lee la base local de opencode y devuelve los datos validados o el aviso de por qué no se pudo
 * leer. Si no se pueden leer los vínculos, devuelve los datos y el aviso a la vez.
 */
async function pedir($: EngineInterface, claude: string, conDias: boolean): Promise<{ datos: DatosOpencode | null; aviso: string | null }> {
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
  const flujos = await $.env.get('FLUJOS_REGISTROS')
  const xdg = await $.env.get('XDG_DATA_HOME')
  const base = rutaBase(home, xdg)
  const vinculos = rutaVinculos(home, flujos)
  if (base === null || vinculos === null) return { datos: null, aviso: SIN_CARPETA }

  let r
  try {
    r = await $.process.run(comando(base, vinculos, claude, HORAS_REGISTRO, conDias), { timeoutMs: TIMEOUT_MS })
  } catch {
    return { datos: null, aviso: FALLO_PROCESO }
  }
  if (r.exitCode !== 0) {
    return { datos: null, aviso: base === rutaBase(home) ? causaDeFallo(r.stderr ?? '') : causaDeFallo(r.stderr ?? '', base) }
  }

  const leidos = leerDatos(r.stdout)
  if (leidos === null) return { datos: null, aviso: FALLO_LECTURA }

  return { datos: leidos, aviso: avisoDeVinculos(r.stderr ?? '') }
}

/**
 * Una sola lectura a la vez (la de `/clear` o `/resume` no espera a otra: la sesión nueva no puede quedar
 * con datos de la anterior). El historial completo por día se pide cada 10 min; las lecturas
 * rápidas releen solo ayer y hoy y los ponen encima del último completo. Si la lectura con
 * historial falla, se repite sin él y se conserva el último completo. Nunca rechaza ni muestra
 * toasts: si fallan las dos, deja los datos en null y el aviso correspondiente.
 */
async function leer($: EngineInterface, trasLimpiar = false) {
  if (!trasLimpiar && (enVuelo > 0 || limpiando)) return
  if (trasLimpiar) limpiando = false
  const mia = epoca
  enVuelo++
  try {
    const t = await $.clock.now()
    const conDias = diasEn === null || t - diasEn >= REFRESCO_DIAS_MS
    const claude = await $.session.id()
    let conHistorial = conDias
    let nuevos: { datos: DatosOpencode | null; aviso: string | null } | null = null
    try {
      nuevos = await pedir($, claude, conDias)
    } catch {
      nuevos = null
    }
    if ((nuevos === null || nuevos.datos === null) && conDias && mia === epoca) {
      conHistorial = false
      try {
        nuevos = await pedir($, claude, false)
      } catch {
        nuevos = null
      }
    }
    if (nuevos === null || nuevos.datos === null) {
      if (mia === epoca) {
        activos = false
        try {
          await update($, datos, () => null)
        } catch {
          // Sin estado no hay nada que corregir.
        }
        try {
          await update($, aviso, () => nuevos?.aviso ?? FALLO_LECTURA)
        } catch {
          // Sin estado no hay nada que corregir.
        }
      }
      return
    }
    if (mia === epoca) {
      if (conHistorial) {
        dias = nuevos.datos.porDia ?? {}
        diasEn = t
      } else if (conDias) {
        diasEn = t
      }
      let valor: DatosOpencode
      if (conHistorial) valor = nuevos.datos
      else if (dias === null) valor = sinPorDia(nuevos.datos)
      else {
        dias = { ...dias, ...(nuevos.datos.porDia ?? {}) }
        valor = { ...nuevos.datos, porDia: dias }
      }
      await update($, datos, () => valor)
      if (mia === epoca) activos = valor.agentes.some(a => a.estado === 'corriendo')
      try {
        await update($, aviso, () => nuevos.aviso)
      } catch {
        // Sin estado no hay nada que corregir.
      }
    }
  } catch {
    if (mia === epoca) {
      activos = false
      try {
        await update($, datos, () => null)
      } catch {
        // Sin estado no hay nada que corregir.
      }
    }
    if (mia === epoca) {
      try {
        await update($, aviso, () => FALLO_LECTURA)
      } catch {
        // Sin estado no hay nada que corregir.
      }
    }
  } finally {
    enVuelo--
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // En segundo plano: no demora el inicio.
    void leer($)
    try {
      let pasos = 0
      $.clock.every(REFRESCO_ACTIVO_MS, () => {
        pasos++
        if (activos || pasos % (REFRESCO_MS / REFRESCO_ACTIVO_MS) === 0) void leer($)
      })
    } catch {
      // Sin reloj, solo se lee al abrir.
    }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      epoca++
      activos = false
      limpiando = true
      try {
        await update($, datos, () => null)
      } catch {
        // No puede frenar el /clear o /resume.
      }
      try {
        await update($, aviso, () => null)
      } catch {
        // No puede frenar el /clear o /resume.
      }
      try {
        $.clock.after(ESPERA_CLEAR_MS, () => {
          void leer($, true)
        })
      } catch {
        // Sin reloj, la próxima lectura de 60 s trae la sesión nueva.
        limpiando = false
      }
    }

    return next(e)
  })
}
