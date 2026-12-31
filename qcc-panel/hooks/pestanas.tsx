// El dibujo de las pestañas «Agentes» y «Flujos»: solo recibe los datos ya leídos y arma su JSX. Sin `$`, sin atoms y sin estado.

import type { Color, EngineInterface } from 'claude-code'

import type { CorridaFlujo } from '../types'
import { TOPE_ARCHIVOS, partesResumen, resumenAgentes } from './agentes'
import { barraFlujo, haceCuanto, lineasFlujo, partirFallo } from './flujos'
import type { ResumenFlujo } from './flujos'

export type Ui = Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Text'>

/** La tarjeta del render: borde redondeado del color de su sección y un hueco de 1 a cada lado. */
type Tarjeta = (clave: string, color: Color, contenido: JSX.Element) => JSX.Element

/** Lo que dibuja la pestaña «Agentes»: el resumen de `resumenAgentes` y el total de archivos tocados. */
export type DatosAgentes = ReturnType<typeof resumenAgentes> & { totalArchivos: number }

/** Lo que dibuja la pestaña «Flujos»: la fila de periodos, las corridas leídas, su resumen y la pieza que pinta las barras. */
export type DatosFlujos = {
  periodos: JSX.Element
  corridasFlujos: CorridaFlujo[] | 'error' | null
  fallaLeida: string | null
  lista: ResumenFlujo[]
  cabeceraF: string[]
  ancho: number
  t: number
  pintarBarra: (clave: string, texto: string, color: Color | undefined) => JSX.Element[]
}

/**
 * La pestaña «Agentes»: el resumen, por subagente una línea con el glifo de su estado, el rol, el tiempo y las herramientas y debajo su
 * descripción (primero los que están en curso o esperando y después los terminados, y dentro de cada grupo el más reciente primero), y los
 * archivos tocados, de lo más reciente a lo más viejo.
 */
export function dibujarAgentes(ui: Ui, tarjeta: Tarjeta, datos: DatosAgentes) {
  const { Box, Text } = ui
  const { totalArchivos } = datos
  const tituloArchivos = totalArchivos > TOPE_ARCHIVOS ? `Archivos tocados · ${TOPE_ARCHIVOS} de ${totalArchivos}` : 'Archivos tocados'
  const partes = partesResumen(datos.resumen)

  return (
    <Box key="agentes-bloque" flexDirection="column">
      {tarjeta(
        'tarjeta-agentes',
        'permission',
        <Box key="agentes" flexDirection="column">
          {/* El resumen hace de título de la tarjeta. */}
          <Text key="agentes-resumen" bold color="permission" wrap="wrap">
            {partes.some(p =>p.color !== null)
              ? partes.map((p, i) =>
                  p.color === null ? (
                    p.texto
                  ) : (
                    <Text key={`agentes-resumen-${i}`} color={p.color}>
                      {p.texto}
                    </Text>
                  ),
                )
              : datos.resumen}
          </Text>
          {datos.agentes.map((a, i) => (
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
      {datos.archivos.length > 0 &&
        tarjeta(
          'tarjeta-archivos',
          'success',
          <Box key="agentes-archivos" flexDirection="column">
            <Text bold color="success" wrap="truncate-end">
              {tituloArchivos}
            </Text>
            {datos.archivos.map((a, i) => (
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
}

/**
 * La pestaña «Flujos»: los botones de periodo, la cabecera del periodo y las corridas por flujo, o su aviso si no hay.
 * Con dos o más flujos con tokens, cada uno de ellos lleva entre sus dos líneas una barra con su parte de los tokens del periodo.
 */
export function dibujarFlujos(ui: Ui, datos: DatosFlujos) {
  const { Box, Text } = ui
  const { periodos, corridasFlujos, fallaLeida, lista, cabeceraF, ancho, t, pintarBarra } = datos
  const total = lista.reduce((s, f) => s + f.tokens, 0)
  const comparar = lista.filter(f => f.tokens > 0).length > 1

  return (
    <Box key="flujos" flexDirection="column">
      {periodos}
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
            const b = barraFlujo(f.tokens, total, ancho)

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
                {comparar && f.tokens > 0 && (
                  <Box key={`flujo-${f.flujo}-barra`}>
                    {pintarBarra('barra', b.barra, 'claude')}
                    <Text key={`flujo-${f.flujo}-pct`} dimColor>{b.cifra}</Text>
                  </Box>
                )}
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
    </Box>
  )
}
