// El dibujo de la pestaña «Consumo»: solo recibe los datos ya leídos y arma su JSX. Sin `$`, sin atoms y sin estado.

import type { Color } from 'claude-code'

import type { Consumo, DatosOpencode, FilaConsumo, Periodo, Ventana } from '../types'
import { clavesDeOpencode, juntarOtros, vistaConsumo } from './consumo'
import { evolucion } from './evolucion'
import { etiquetasAlineadas, repartir, tokens } from './formato'
import { cabeceraConsumo, composicion, origenes, partesDeOrigen, resumenPeriodo } from './graficos'
import type { Ui } from './pestanas'

/** Nombre y color de cada tramo de la barra de tokens, en su orden. */
const COLORES_TOKENS = [['entrada', 'claude'], ['salida', 'success'], ['leída', 'subtle'], ['escrita', 'warning']] as const

/** Aviso de Consumo cuando falla la relectura y conserva las cifras anteriores. */
const SIN_ACTUALIZAR_CONSUMO = 'sin actualizar: no se pudo leer el consumo'

/** Nota de Consumo cuando opencode no tiene historial por día en la extensión. */
const NOTA_SIN_HISTORIAL = 'opencode sin historial: solo Claude'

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

/** Lo que dibuja la pestaña «Consumo»: el consumo del periodo, sus límites y las ayudas ya armadas. */
export type DatosConsumo = {
  sem: Consumo | null
  datosOpencode: DatosOpencode | null
  per: Periodo
  limites: Ventana[]
  t: number
  ancho: number
  interior: number
  aviso: string | null
  fallaConsumoLeida: boolean
  cantidadFilasPestanas: number
  bodyRows: number | undefined
  cabeceraPanel: JSX.Element
  filaPestanas: JSX.Element
  bloqueLimites: JSX.Element
  tarjeta: (clave: string, color: Color, contenido: JSX.Element) => JSX.Element
  filaPeriodos: (anchoInterior: number) => JSX.Element
  leyenda: (separada: boolean, conTitulos?: boolean, conSal?: boolean) => JSX.Element
  barraConTramos: (parte: number, sub: number, anchoBarra: number, activa: boolean) => JSX.Element[]
  pintarBarra: (clave: string, texto: string, color: Color | undefined) => JSX.Element[]
  estadoFila: (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) => 'activo' | 'espera' | 'inactivo'
  enCurso: (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) => number
  esDeOpencode: (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) => boolean
  entradasLeyenda: { color: string; nombre: string }[]
  COLOR_SUB: 'purple_FOR_SUBAGENTS_ONLY'
  COLUMNAS: number
  COLOR_ACTIVIDAD: { activo: 'success'; espera: 'warning'; inactivo: 'subtle' }
  GLIFO_ACTIVIDAD: { activo: '●'; espera: '◐'; inactivo: '○' }
}

/**
 * La pestaña «Consumo»: los botones de periodo y el consumo del periodo con su evolución,
 * sus modelos, su composición y sus avisos.
 */
export function dibujarConsumo({ Box, Text }: Ui, datos: DatosConsumo) {
  const {
    sem,
    datosOpencode,
    per,
    limites,
    t,
    ancho,
    interior,
    aviso,
    fallaConsumoLeida,
    cantidadFilasPestanas,
    bodyRows,
    cabeceraPanel,
    filaPestanas,
    bloqueLimites,
    tarjeta,
    filaPeriodos,
    leyenda,
    barraConTramos,
    pintarBarra,
    estadoFila,
    enCurso,
    esDeOpencode,
    entradasLeyenda,
    COLOR_SUB,
    COLUMNAS,
    COLOR_ACTIVIDAD,
    GLIFO_ACTIVIDAD,
  } = datos
  const { vista, semUnida, registroOp, rango } = vistaConsumo(sem, datosOpencode, per, limites, t)
  const claudeSolo = semUnida
  const sinHistorialOpencode =
    (per === 'mes' || per === 'anio' || per === 'todo') && datosOpencode !== null && datosOpencode.porDia === undefined
  const resumenLineas = vista === null ? [] : resumenPeriodo(vista, per, t, ancho)
  const filasPestanasExtra = Math.max(0, cantidadFilasPestanas - 1)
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
    typeof bodyRows === 'number' ? bodyRows - LINEAS_ARRIBA - LINEAS_FIJAS : 6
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
                  {ev.ejeActual === null ? (
                    <Text dimColor>{ev.eje}</Text>
                  ) : (
                    <Text key="evolucion-eje">
                      <Text dimColor>{ev.eje.slice(0, ev.ejeActual.ini)}</Text>
                      <Text color="claude">{ev.eje.slice(ev.ejeActual.ini, ev.ejeActual.fin)}</Text>
                      <Text dimColor>{ev.eje.slice(ev.ejeActual.fin)}</Text>
                    </Text>
                  )}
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
