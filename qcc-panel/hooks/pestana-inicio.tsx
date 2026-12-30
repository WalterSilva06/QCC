// El dibujo de la pestaña «Inicio»: solo recibe los datos ya leídos y arma su JSX. Sin `$`, sin atoms y sin estado.

import type { Color, EngineInterface } from 'claude-code'

import type { Cache, Consumo, DatosOpencode, Desglose, Esfuerzo, FilaConsumo, Medida } from '../types'
import { TTL_CACHE_MS, restante, tasaAciertos } from './cache'
import { clavesDeOpencode, conOpencode, familia, unirOrigenes } from './consumo'
import {
  cuotaUsado,
  desgloseTramos,
  etiquetasAlineadas,
  falta,
  lineaContexto,
  lineaSubtotales,
  marcador,
  ordenLeyenda,
  pct,
  pctParte,
  relleno,
  resumenContexto,
  textoCache,
  tokens,
  tono,
  tonoCompactacion,
  totalConSalida,
  tramos,
} from './formato'
import type { Ui } from './pestanas'

/** Columnas de las cifras de cada fila: total (7) + salida (7). */
const COLUMNAS_CIFRAS = 14

type UiInicio = Ui & Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Button'>

/** Lo que dibuja la pestaña «Inicio»: contexto, caché y sesión, y las ayudas ya armadas. */
export type DatosInicio = {
  m: Medida | null
  d: Desglose | null
  esf: Esfuerzo | null
  nivel: string
  ocupado: boolean
  cac: Cache | null
  ses: Consumo | null
  datosOpencode: DatosOpencode | null
  t: number
  ancho: number
  interior: number
  cabeceraPanel: JSX.Element
  filaPestanas: JSX.Element
  bloqueLimites: JSX.Element
  tarjeta: (clave: string, color: Color, contenido: JSX.Element) => JSX.Element
  tituloTarjeta: (texto: string, color: Color, derecha?: string) => JSX.Element
  leyenda: (separada: boolean, conTitulos?: boolean, conSal?: boolean) => JSX.Element
  pintarBarra: (clave: string, texto: string, color: Color | undefined) => JSX.Element[]
  barraConTramos: (parte: number, sub: number, anchoBarra: number, activa: boolean) => JSX.Element[]
  estadoFila: (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) => 'activo' | 'espera' | 'inactivo'
  enCurso: (clavesOpencode: ReadonlySet<string>, f: FilaConsumo) => number
  COLUMNAS: number
  COLOR_ACTIVIDAD: { activo: 'success'; espera: 'warning'; inactivo: 'subtle' }
  GLIFO_ACTIVIDAD: { activo: '●'; espera: '◐'; inactivo: '○' }
  alPrecisar: () => void
}

/**
 * La pestaña «Inicio»: el contexto con su desglose, el caché del prompt y la sesión unida por modelo·esfuerzo.
 */
export function dibujarInicio({ Box, Button, Text }: UiInicio, datos: DatosInicio) {
  const {
    m,
    d,
    esf,
    nivel,
    ocupado,
    cac,
    ses,
    datosOpencode,
    t,
    ancho,
    interior,
    cabeceraPanel,
    filaPestanas,
    bloqueLimites,
    tarjeta,
    tituloTarjeta,
    leyenda,
    pintarBarra,
    barraConTramos,
    estadoFila,
    enCurso,
    COLUMNAS,
    COLOR_ACTIVIDAD,
    GLIFO_ACTIVIDAD,
    alPrecisar,
  } = datos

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

  // La sesión unida por modelo·esfuerzo: la tabla de Inicio.
  const sesionUnida = ses === null ? null : unirOrigenes(ses)
  const sesionCon = conOpencode(sesionUnida, datosOpencode?.sesion, 'sub', 0, t)
  const sesionVista = sesionCon.semana
  const clavesSesion = clavesDeOpencode(datosOpencode?.sesion)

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
                onPress={alPrecisar}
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
}
