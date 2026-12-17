// Motor de panel-opencode: lee la base local de opencode en segundo plano y deja los datos en su $.state. No dibuja nada.

import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DatosOpencode } from '../types'
import { comando, HORAS_REGISTRO, leerDatos, rutaBase, rutaVinculos } from './opencode'

/** Cada cuánto se relee la base de opencode. */
const REFRESCO_MS = 60_000
/** Tras `/clear` corre ya la lectura de la sesión nueva, como en qcc-panel. */
const ESPERA_CLEAR_MS = 1_000
/** Tope del proceso que lee la base de opencode. */
const TIMEOUT_MS = 20_000

const datos = atom({ plugin: 'panel-opencode', key: 'datos' } as const, null)

/** Sube con cada `/clear`: una lectura que empezó antes no escribe lo que leyó. */
let epoca = 0
/** Lecturas de la base de opencode en curso. */
let enVuelo = 0
/** Hay un `/clear` esperando su lectura. */
let limpiando = false

/** Lee la base local de opencode y devuelve los datos validados; `null` si no se pudo. */
async function pedir($: EngineInterface, claude: string): Promise<DatosOpencode | null> {
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
  const flujos = await $.env.get('FLUJOS_REGISTROS')
  const base = rutaBase(home)
  const vinculos = rutaVinculos(home, flujos)
  if (base === null || vinculos === null) return null

  const r = await $.process.run(comando(base, vinculos, claude, HORAS_REGISTRO), { timeoutMs: TIMEOUT_MS })

  return r.exitCode === 0 ? leerDatos(r.stdout) : null
}

/**
 * Una sola lectura a la vez (la de `/clear` no espera a otra: la sesión nueva no puede quedar
 * con datos de la anterior); nunca rechaza ni avisa: ante cualquier error los datos quedan en null.
 */
async function leer($: EngineInterface, trasLimpiar = false) {
  if (!trasLimpiar && (enVuelo > 0 || limpiando)) return
  if (trasLimpiar) limpiando = false
  const mia = epoca
  enVuelo++
  try {
    const nuevos = await pedir($, await $.session.id())
    if (mia === epoca) await update($, datos, () => nuevos)
  } catch {
    if (mia === epoca) {
      try {
        await update($, datos, () => null)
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
      $.clock.every(REFRESCO_MS, () => {
        void leer($)
      })
    } catch {
      // Sin reloj, solo se lee al abrir.
    }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      epoca++
      limpiando = true
      try {
        await update($, datos, () => null)
      } catch {
        // No puede frenar el /clear.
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
