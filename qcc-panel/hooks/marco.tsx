// El marco común del panel: la vista inline y la cabecera, las pestañas, los límites y los periodos. Sin `$`, sin atoms y sin estado.

import type { Color, EngineInterface } from 'claude-code'

import type { Actividad, Desglose, Medida, Periodo, Pestana, Ventana } from '../types'
import { estadoDeFila } from './consumo'
import { falta, lineaLimite, nombreCorto, repartir, resumenContexto, tono, tonoCompactacion, yaReinicio } from './formato'
import type { Ui } from './pestanas'

/** El estado de toda la sesión en la cabecera del panel y, solo su glifo, en la vista en línea: el de la petición más activa de la sesión, tenga o no fila. */
const TEXTO_ACTIVIDAD = { activo: '● trabajando', espera: '◐ esperando', inactivo: '○ en reposo' } as const

/** El estado de toda la sesión: activo con algún agente de opencode en curso; si no, el de su petición más activa. */
function estadoDeSesion(act: Actividad, corriendoOpencode: number, t: number) {
  return corriendoOpencode > 0 ? 'activo' : estadoDeFila(act ?? {}, Object.keys(act ?? {}), t)
}

type UiLinea = Pick<Ui, 'Text'>
type UiMarco = Ui & Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Button'>

/** Lo que dibuja la vista inline: el estado de la sesión, el contexto, los límites y el esfuerzo. */
export type DatosEnLinea = {
  d: Desglose | null
  m: Medida | null
  limites: Ventana[]
  nivel: string
  t: number
  act: Actividad
  corriendoOpencode: number
  COLOR_ACTIVIDAD: { activo: 'success'; espera: 'warning'; inactivo: 'subtle' }
}

/** Lo que dibuja el marco del panel: los datos leídos y las piezas ya armadas. */
export type DatosMarco = {
  m: Medida | null
  act: Actividad
  limites: Ventana[]
  t: number
  interior: number
  bodyColumns: number
  hayAgentes: boolean
  corriendoOpencode: number
  pest: Pestana
  per: Periodo
  tarjeta: (clave: string, color: Color, contenido: JSX.Element) => JSX.Element
  tituloTarjeta: (texto: string, color: Color, derecha?: string) => JSX.Element
  pintarBarra: (clave: string, texto: string, color: Color | undefined) => JSX.Element[]
  COLUMNAS: number
  COLOR_ACTIVIDAD: { activo: 'success'; espera: 'warning'; inactivo: 'subtle' }
  alElegirPestana: (p: Pestana) => Promise<void>
  alElegirPeriodo: (p: Periodo) => Promise<void>
}

/** La vista inline del panel: el glifo del estado de la sesión, el contexto, los límites de uso y el esfuerzo en una línea. */
export function dibujarEnLinea(
  { Text }: UiLinea,
  { d, m, limites, nivel, t, act, corriendoOpencode, COLOR_ACTIVIDAD }: DatosEnLinea,
) {
  const estado = estadoDeSesion(act, corriendoOpencode, t)
  const r = d === null ? null : resumenContexto(d)
  const compacta = r !== null && r.compacta
  const pctCtx = compacta ? r.porcentaje : m?.porcentaje

  return (
    <Text wrap="truncate-end">
      <Text key="linea-estado" color={COLOR_ACTIVIDAD[estado]}>
        {TEXTO_ACTIVIDAD[estado].slice(0, 1)}
      </Text>
      {' ctx '}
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
 * El marco común del panel: los botones de las pestañas y los periodos, la cabecera con el estado de la sesión
 * y el bloque de límites.
 */
export function dibujarMarco(
  { Box, Button, Text }: UiMarco,
  {
    m,
    act,
    limites,
    t,
    interior,
    bodyColumns,
    hayAgentes,
    corriendoOpencode,
    pest,
    per,
    tarjeta,
    tituloTarjeta,
    pintarBarra,
    COLUMNAS,
    COLOR_ACTIVIDAD,
    alElegirPestana,
    alElegirPeriodo,
  }: DatosMarco,
) {
  /**
   * Los botones de las pestañas, arriba de todo en todas las vistas, repartidos en filas según el ancho (cada uno mide `[ label ]`;
   * las etiquetas son cortas para que las pestañas fijas quepan en una fila de 32 columnas).
   */
  const botones = [
    { clave: 'pestana-inicio', pestana: 'inicio', hotkey: 'i', label: 'Inicio', alPulsar: () => alElegirPestana('inicio') },
    { clave: 'pestana-consumo', pestana: 'consumo', hotkey: 'c', label: 'Consumo', alPulsar: () => alElegirPestana('consumo') },
    { clave: 'pestana-flujos', pestana: 'flujos', hotkey: 'f', label: 'Flujos', alPulsar: () => alElegirPestana('flujos') },
    ...(hayAgentes ? [{ clave: 'pestana-agentes', pestana: 'agentes', hotkey: 'a', label: 'Agentes', alPulsar: () => alElegirPestana('agentes') }] : []),
  ]
  const filasPestanas = repartir(
    botones.map(b => `[ ${b.label} ]`.length),
    bodyColumns,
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
                    <Button key={p.clave} hotkey={p.hotkey} label={p.label} variant="primary" onPress={() => alElegirPeriodo(p.periodo)} />
                  ) : (
                    <Button key={p.clave} hotkey={p.hotkey} label={p.label} dimColor onPress={() => alElegirPeriodo(p.periodo)} />
                  ),
                ]
          })}
        </Box>
      ))}
    </Box>
  )

  const estadoSesion = estadoDeSesion(act, corriendoOpencode, t)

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
   * cuyo reinicio ya llegó va en `subtle`. El título lleva «reinicia en», tenue, encima de los tiempos;
   * se omite si ningún límite vigente muestra el suyo o si no cabe junto a «LÍMITES».
   */
  const vigentes = limites.filter(l => !yaReinicio(l.resetsAt === undefined ? undefined : Date.parse(l.resetsAt), t))
  const colorLimites: Color = vigentes.length === 0 ? 'subtle' : tono(Math.max(...vigentes.map(l => l.percentUsed)))
  const lineasLimites = limites.map(l => {
    const reinicio = l.resetsAt === undefined ? undefined : Date.parse(l.resetsAt)

    return { l, vencido: yaReinicio(reinicio, t), linea: lineaLimite(l.kind, l.percentUsed, reinicio, t, interior) }
  })
  const anchoFilas = Math.max(
    0,
    ...lineasLimites.map(({ linea }) => linea.etiqueta.length + 1 + linea.barra.length + linea.cifra.length + linea.cola.length),
  )
  // 19 = «LÍMITES», un espacio y «reinicia en».
  const anchoTitulo = Math.min(interior, Math.max(19, anchoFilas))
  const conRotulo = interior >= 19 && lineasLimites.some(x => !x.vencido && x.linea.cola !== '')
  const bloqueLimites = tarjeta(
    'tarjeta-limites',
    colorLimites,
    <Box key="limites" flexDirection="column">
      {conRotulo ? (
        <Box key="limites-titulo" flexDirection="column" width={anchoTitulo}>
          {tituloTarjeta('LÍMITES', colorLimites, 'reinicia en')}
        </Box>
      ) : (
        tituloTarjeta('LÍMITES', colorLimites)
      )}
      {limites.length === 0 ? (
        <Text dimColor wrap="wrap">
          {m?.tokens !== undefined
            ? 'sin datos de límites: solo llegan con un plan de suscripción'
            : 'límites tras la 1.ª respuesta'}
        </Text>
      ) : (
        lineasLimites.map(({ l, vencido, linea }) => {
          const color = vencido ? 'subtle' : tono(l.percentUsed)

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

  return { filaPestanas, cantidadFilasPestanas: filasPestanas.length, filaPeriodos, cabeceraPanel, bloqueLimites }
}
