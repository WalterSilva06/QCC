// Las piezas de dibujo que comparten las pestañas: barras, tarjetas y leyenda. Sin `$`, sin atoms y sin estado.

import type { Color } from 'claude-code'

import { barraPartida, conPulso, repartir, unirPorColor } from './formato'
import type { TrozoBarra } from './formato'
import type { Ui } from './pestanas'

/** Fondo de lo vacío de las barras: un relleno liso, porque cada terminal dibuja `░` a su manera. */
const FONDO_VACIO = 'userMessageBackground'

/** Color del destello de las barras de «Esta sesión» con una petición en curso: un blanco apagado y cálido, para no encandilar. */
const DESTELLO = '#d8cfc6'

/** Lo que las piezas toman del render: el interior de las tarjetas, el paso del pulso y las constantes compartidas. */
export type DatosPiezas = {
  interior: number
  paso: number
  COLUMNAS: number
  COLOR_SUB: 'purple_FOR_SUBAGENTS_ONLY'
}

/** Arma las piezas de dibujo compartidas entre las pestañas con los componentes de UI y los datos del render. */
export function piezas({ Box, Text }: Ui, { interior, paso, COLUMNAS, COLOR_SUB }: DatosPiezas) {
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

  return { pintarBarra, barraConTramos, tarjeta, tituloTarjeta, entradasLeyenda, leyenda }
}
