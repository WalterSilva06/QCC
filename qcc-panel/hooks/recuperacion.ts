/**
 * Corre `/panel recuperar`: recupera el consumo de los transcripts que aún no están en el store.
 * Usa `$` y no declara atoms.
 */
import type { EngineInterface } from 'claude-code'

import { unirRuta } from './carpeta'
import {
  PREFIJO,
  PREFIJO_ARCHIVO,
  RETENCION_MS,
  archivar,
  comoArchivo,
  comoRegistro,
  horasAnteriores,
  inicioDeDia,
  mesDe,
} from './consumo'
import type { Registro } from './consumo'
import { tokens } from './formato'
import { comando as comandoRecuperar, leerRecuperado } from './recuperar'
import { enFila } from './store'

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
export async function recuperarConsumo($: EngineInterface, { carpetaPersonal, avisar, releer }: { carpetaPersonal: () => Promise<string>; avisar: (texto: string) => void; releer: () => Promise<void> }): Promise<string> {
  let aviso = ''
  try {
    const configEnv = ((await $.env.get('CLAUDE_CONFIG_DIR')) ?? '').trim()
    const home = (await carpetaPersonal()).trim()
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
    avisar('Recuperando el consumo de los transcripts: puede tardar hasta 2 min.')
    let r: { exitCode: number; stdout?: string; stderr?: string }
    try {
      r = await $.process.run(comandoRecuperar(carpetas, ruta), { timeoutMs: 120_000 })
    } catch {
      return 'No se pudo recuperar el consumo: node no arrancó o tardó más de 2 min. Prueba «node -v» en la terminal y repite /panel recuperar.'
    }
    if (r.exitCode !== 0) {
      const linea = /^\w*Error\b.*$/m.exec(r.stderr ?? '')?.[0].slice(0, 160) ?? `código ${r.exitCode}`

      return `No se pudo recuperar el consumo: node falló al leer los transcripts (${linea}). Repite /panel recuperar.`
    }
    const recuperado = leerRecuperado(r.stdout ?? '')
    if (recuperado === null) return 'No se pudo recuperar el consumo: la salida de node no es válida. Repite /panel recuperar.'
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
    await releer()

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
