// Anota y archiva el store con `$`, sin atoms.
import type { EngineInterface, SessionRateLimit } from 'claude-code'

import {
  PREFIJO,
  PREFIJO_ARCHIVO,
  RETENCION_MS,
  anotar,
  archivar,
  clave,
  comoArchivo,
  comoRegistro,
  inicioDeDia,
  mesDe,
} from './consumo'
import type { NivelEsfuerzo, Registro, Uso } from './consumo'
import {
  PREFIJO_META,
  anotarLimites,
  anotarRespuesta,
  comoMeta,
  cuentaDe,
  proyectoDe,
} from './historial'

// Las escrituras al store van en fila: el hilo principal y los subagentes responden a la vez.
let cola: Promise<unknown> = Promise.resolve()

export function enFila<T>(trabajo: () => Promise<T>): Promise<T> {
  const hecho = cola.then(trabajo)
  cola = hecho.catch(() => undefined)

  return hecho
}

/** La cuenta de este proceso (`CLAUDE_CONFIG_DIR`); `.claude` si falla. */
export async function cuentaActual($: EngineInterface): Promise<string> {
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
export async function anotarUso(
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
}

/** Anota los límites medidos en los metadatos de la sesión cuando cambian. Nunca rechaza. */
export async function anotarMetadatosLimites($: EngineInterface, limites: readonly SessionRateLimit[]) {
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
 * Lo de hace más de 15 días se archiva por día en `archivo:AAAA-MM:<sesión>`: la semana del límite nunca
 * mira tan atrás. La clave lleva la sesión para que dos terminales no se pisen: `enFila` solo ordena este proceso.
 */
export async function archivarStore($: EngineInterface) {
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
