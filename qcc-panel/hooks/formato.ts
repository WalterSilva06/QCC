// Formato puro del panel: barras, cifras y tiempos. Sin `$`, para poder probarlo solo.

import type { SessionContextBreakdown, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { Desglose, FilaConsumo, Medida, Parte, Periodo, Pesado, Pestana } from '../types'

const MINUTO = 60_000
const HORA = 60 * MINUTO
const DIA = 24 * HORA

/** Celdas llenas de una barra: lo mayor que 0 lleva al menos una y solo el 100 % la llena entera, salvo con ancho 1. */
function celdasLlenas(porcentaje: number, ancho: number): number {
  if (porcentaje <= 0 || ancho <= 0) return 0
  if (porcentaje >= 100) return ancho
  if (ancho === 1) return 1

  return Math.min(Math.max(Math.round((porcentaje / 100) * ancho), 1), ancho - 1)
}

/** Una barra de `ancho` celdas: `█` en lo lleno y espacios en lo vacío, que el dibujo pinta con fondo. */
export function barra(porcentaje: number, ancho: number): string {
  const lleno = celdasLlenas(porcentaje, ancho)

  return '█'.repeat(lleno) + ' '.repeat(ancho - lleno)
}

/**
 * Una barra como `barra`, con las celdas llenas repartidas entre la parte principal y la de
 * subagente. `parte` y `sub` son porcentajes de la sección (0-100); `sub` nunca pasa de lo lleno.
 */
export function barraPartida(parte: number, sub: number, ancho: number): { principal: string, sub: string, vacio: string } {
  const llenas = celdasLlenas(parte, ancho)
  let celdasSub: number
  if (sub <= 0 || llenas === 0) celdasSub = 0
  else if (sub >= parte) celdasSub = llenas
  else {
    const redondeadas = Math.round((sub / 100) * ancho)
    celdasSub = llenas >= 2 ? Math.min(Math.max(redondeadas, 1), llenas - 1) : Math.min(Math.max(redondeadas, 0), llenas)
  }

  return { principal: '█'.repeat(llenas - celdasSub), sub: '█'.repeat(celdasSub), vacio: ' '.repeat(ancho - llenas) }
}

/** Un trozo de barra ya dibujado: su texto y su color. */
export type TrozoBarra = { texto: string; color: string }

/**
 * El pulso de una barra mientras su fila consume tokens: un paso de cada tres (un paso son dos `fase`) toda la
 * barra pasa a `destello`; los otros dos, cada trozo conserva su color. Devuelve los trozos unidos por color (`unirPorColor`).
 */
export function conPulso(trozos: readonly TrozoBarra[], fase: number, destello: string): TrozoBarra[] {
  const enDestello = Math.floor(Math.max(0, fase) / 2) % 3 === 2

  return unirPorColor(enDestello ? trozos.map(t => ({ ...t, color: destello })) : trozos)
}

/** Une los trozos seguidos del mismo color y quita los vacíos. */
export function unirPorColor(trozos: readonly TrozoBarra[]): TrozoBarra[] {
  const unidos: TrozoBarra[] = []
  for (const c of trozos.filter(x => x.texto !== '')) {
    const ultimo = unidos[unidos.length - 1]
    if (ultimo?.color === c.color) ultimo.texto += c.texto
    else unidos.push({ ...c })
  }

  return unidos
}

/**
 * El desglose de una fila por tramos: «directo 6,4M · sub 3M», sin los tramos en 0.
 * Sin sub, vacío. Si no cabe en `ancho` (mínimo 1) quita los espacios y, si aún no cabe, recorta con «…».
 */
export function desgloseTramos(f: Pick<FilaConsumo, 'total' | 'sub'>, ancho: number): string {
  const sub = f.sub ?? 0
  if (sub <= 0) return ''

  const partes = [
    { nombre: 'directo', n: Math.max(0, f.total - sub) },
    { nombre: 'sub', n: sub },
  ]
    .filter(p => p.n > 0)
    .map(p => `${p.nombre} ${tokens(p.n)}`)
  const limite = Math.max(1, ancho)
  const normal = partes.join(' · ')
  if (normal.length <= limite) return normal

  const compacta = partes.join('·')
  if (compacta.length <= limite) return compacta

  return `${compacta.slice(0, limite - 1).trimEnd()}…`
}

/**
 * Las etiquetas de las filas en columnas separadas por un espacio: familia, versión (si alguna la
 * tiene) y esfuerzo, cada una rellenada al más largo. Todas salen del mismo largo; si no caben en
 * `ancho` (mínimo 1), la columna de familia se recorta con «…» para que versión y esfuerzo no se
 * pierdan si le quedan 6 caracteres o más; con menos, la línea completa se recorta por el final
 * con «…».
 */
export function etiquetasAlineadas(filas: readonly Pick<FilaConsumo, 'modelo' | 'esfuerzo'>[], ancho: number): string[] {
  if (filas.length === 0) return []

  const partes = filas.map(f => {
    const corte = f.modelo.indexOf(' ')

    return corte < 0
      ? { familia: f.modelo, version: '', esfuerzo: f.esfuerzo }
      : { familia: f.modelo.slice(0, corte), version: f.modelo.slice(corte + 1), esfuerzo: f.esfuerzo }
  })
  const mayor = (campo: 'familia' | 'version' | 'esfuerzo') => Math.max(...partes.map(p => p[campo].length))
  let anchoFamilia = mayor('familia')
  const anchoVersion = mayor('version')
  const anchoEsfuerzo = mayor('esfuerzo')
  const limite = Math.max(1, ancho)
  const espacioVersion = anchoVersion > 0 ? anchoVersion + 1 : 0
  const disponibleFamilia = limite - espacioVersion - 1 - anchoEsfuerzo
  if (anchoFamilia + espacioVersion + 1 + anchoEsfuerzo > limite && disponibleFamilia >= 6) {
    anchoFamilia = disponibleFamilia
  }

  return partes.map(p => {
    const familia = p.familia.length > anchoFamilia
      ? `${p.familia.slice(0, anchoFamilia - 1)}…`
      : p.familia
    const columnas = [familia.padEnd(anchoFamilia)]
    if (anchoVersion > 0) columnas.push(p.version.padEnd(anchoVersion))
    columnas.push(p.esfuerzo.padEnd(anchoEsfuerzo))

    const completa = columnas.join(' ')
    if (completa.length <= limite) return completa

    const corta = completa.trimEnd()
    if (corta.length <= limite) return corta.padEnd(limite)

    return `${corta.slice(0, limite - 1).trimEnd()}…`.padEnd(limite)
  })
}

/**
 * La línea de subtotales por origen: «Claude 119M · opencode 220M». Si no cabe en `ancho` (mínimo 1),
 * se recorta por el final con «…».
 */
export function lineaSubtotales(claude: number, opencode: number, ancho: number): string {
  const completa = `Claude ${tokens(claude)} · opencode ${tokens(opencode)}`
  const limite = Math.max(0, ancho)
  if (limite === 0) return ''
  if (completa.length <= limite) return completa
  if (limite === 1) return '…'

  return `${completa.slice(0, limite - 1).trimEnd()}…`
}

/** Color de tema según cuánto se usó: verde, ámbar o rojo. */
export function tono(porcentaje: number): 'success' | 'warning' | 'error' {
  if (porcentaje >= 85) return 'error'
  if (porcentaje >= 60) return 'warning'

  return 'success'
}

/** 950 → «950», 96 200 → «96,2k», 200 000 → «200k», 1 000 000 → «1M» (desde 999 500, que en miles redondea a «1000k»). */
export function tokens(n: number): string {
  if (n >= 999_500) return `${decimal(n / 1_000_000)}M`
  if (n >= 1_000) return `${decimal(n / 1_000)}k`

  return String(Math.round(n))
}

/** El total con la salida al lado: «14,4M · sal 48k». Sin salida, solo el total. */
export function totalConSalida(total: number, salida: number): string {
  if (salida <= 0) return tokens(total)

  return `${tokens(total)} · sal ${tokens(salida)}`
}

function decimal(x: number): string {
  const redondo = x >= 100 ? Math.round(x) : Math.round(x * 10) / 10

  return String(redondo).replace('.', ',')
}

/** Un lapso de al menos 1 min en días, horas y minutos: «2 h 10 min», «1 d 3 h», «45 min». */
function armar(ms: number): string {
  const d = Math.floor(ms / DIA)
  const h = Math.floor((ms % DIA) / HORA)
  const m = Math.floor((ms % HORA) / MINUTO)

  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`

  return `${m} min`
}

/** Verdadero si `reinicio` ya llegó: es un número finito y no es posterior a `ahora`. */
export function yaReinicio(reinicio: number | undefined, ahora: number): boolean {
  return reinicio !== undefined && Number.isFinite(reinicio) && reinicio <= ahora
}

/** Cuánto falta para `hasta`: «en 2 h 10 min», «en 1 d 3 h», «en 45 min». */
export function falta(desde: number, hasta: number): string {
  const ms = hasta - desde
  if (ms <= 0) return 'ya reinició'
  if (ms < MINUTO) return 'en menos de 1 min'

  return `en ${armar(ms)}`
}

/** Cuánto duró algo: «0 s», «45 s», «3 min 20 s», «1 h 20 min». Lo negativo cuenta como 0. */
export function duracion(ms: number): string {
  const total = Math.max(ms, 0)

  if (total >= HORA) return armar(total)

  const min = Math.floor(total / MINUTO)
  const s = Math.floor((total % MINUTO) / 1000)

  if (min === 0) return `${s} s`

  return s > 0 ? `${min} min ${s} s` : `${min} min`
}

/**
 * La línea del caché del prompt ajustada a `ancho`: `cuenta` es lo que da `falta` (`en 54 min`, `en menos de 1 min`) o `null`
 * si venció, y `aciertos`, el % o `null` (se omite esa parte). Prueba variantes de más larga a más corta —quita `en `, acorta
 * `en menos de 1 min` a `<1 min` y `aciertos` a `ac.`— y devuelve la primera que cabe; si ninguna cabe, la última. Tras ⏱ van
 * dos espacios: la terminal lo dibuja ancho y con uno solo se pega al texto.
 */
export function textoCache(cuenta: string | null, aciertos: number | null, ancho: number): string {
  const parte = (rotulo: string) => (aciertos === null ? '' : ` · ${rotulo} ${aciertos} %`)
  const celdas = (t: string) => t.length + (t.includes('⏱') ? 1 : 0)
  const variantes =
    cuenta === null
      ? [`caché vencido${parte('aciertos')}`, `caché vencido${parte('ac.')}`]
      : (() => {
          const corta = cuenta === 'en menos de 1 min' ? '<1 min' : cuenta.replace(/^en /, '')

          return [
            `caché ⏱  ${cuenta}${parte('aciertos')}`,
            `caché ⏱  ${corta}${parte('aciertos')}`,
            `caché ⏱  ${corta}${parte('ac.')}`,
          ]
        })()

  return variantes.find(v => celdas(v) <= ancho) ?? variantes[variantes.length - 1]
}

export function nombreCorto(kind: string): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return 'sem'
  if (kind === 'spend_limit') return 'gasto'

  return kind
}

/**
 * Las partes de la línea de un límite: etiqueta (5 columnas), barra, cifra («  5%») y cola («2 h 10 min»
 * con un espacio delante, sin el «en»). Si el reinicio ya llegó, la cifra es «   —» y la barra va vacía.
 * La barra mide entre 3 y 12; si con 3 no cabe, la cola se suelta.
 */
export function lineaLimite(kind: string, porcentaje: number, reinicio: number | undefined, ahora: number, ancho: number): { etiqueta: string, barra: string, cifra: string, cola: string } {
  const etiqueta = nombreCorto(kind).padEnd(5)
  const vencido = yaReinicio(reinicio, ahora)
  const cifra = vencido ? '—'.padStart(4) : `${porcentaje}%`.padStart(4)
  let cola = reinicio === undefined || Number.isNaN(reinicio) ? '' : ` ${falta(ahora, reinicio).replace(/^en /, '')}`
  if (ancho - etiqueta.length - 1 - cifra.length - cola.length < 3) cola = ''

  const w = Math.min(12, Math.max(3, ancho - etiqueta.length - 1 - cifra.length - cola.length))

  return { etiqueta, barra: barra(vencido ? 0 : porcentaje, w), cifra, cola }
}

/**
 * Las partes de la fila del contexto: etiqueta (5 columnas), barra, cifra («  48%», «   —» sin medir) y cola
 * (« 96,2k/200k»; sin medir « 1M · tras 1.ª respuesta», o « tras 1.ª respuesta» sin ventana). La barra mide
 * entre 3 y 12; si con 3 no cabe, la cola sin medir se acorta (« 1M») y después se suelta. Sin medir la barra va vacía.
 */
export function lineaContexto(m: { tokens?: number, ventana: number, porcentaje?: number } | null, ancho: number): { etiqueta: string, barra: string, cifra: string, cola: string, medido: boolean } {
  const etiqueta = 'ctx'.padEnd(5)
  const medido = m !== null && m.porcentaje !== undefined
  const porcentaje = medido ? m.porcentaje as number : 0
  const cifra = (medido ? `${porcentaje}%` : '—').padStart(4)
  let candidatas: string[]

  if (medido) candidatas = [` ${tokens(m.tokens ?? 0)}/${tokens(m.ventana)}`]
  else if (m !== null && m.ventana > 0) candidatas = [` ${tokens(m.ventana)} · tras 1.ª respuesta`, ` ${tokens(m.ventana)}`]
  else candidatas = [' tras 1.ª respuesta']

  // La cola se degrada antes de soltarse: la primera que deje la barra en 3 celdas o más.
  const cola = candidatas.find(c => ancho - etiqueta.length - 1 - cifra.length - c.length >= 3) ?? ''

  const w = Math.min(12, Math.max(3, ancho - etiqueta.length - 1 - cifra.length - cola.length))

  return { etiqueta, barra: barra(porcentaje, w), cifra, cola, medido }
}

/**
 * Reparte índices en filas de forma voraz: cada fila suma las medidas más `separacion` entre elementos
 * y no pasa de `ancho`. Un elemento más ancho que `ancho` va solo en su fila.
 */
export function repartir(medidas: readonly number[], ancho: number, separacion = 0): number[][] {
  const filas: number[][] = []
  let uso = 0

  medidas.forEach((m, i) => {
    const fila = filas[filas.length - 1]
    if (fila !== undefined && uso + separacion + m <= ancho) {
      fila.push(i)
      uso += separacion + m
    } else {
      filas.push([i])
      uso = m
    }
  })

  return filas
}

/**
 * La pestaña guardada si es una de las cuatro; `'semana'` vale `'consumo'` y con cualquier otro
 * valor da `'inicio'`. Con `vista`, `agentes` en `false` oculta «Agentes» y también da `'inicio'`;
 * sin ella, todas valen.
 */
export function pestanaValida(x: unknown, vista?: { agentes?: boolean }): Pestana {
  if (x === 'agentes') return vista?.agentes === false ? 'inicio' : 'agentes'
  if (x === 'consumo' || x === 'semana') return 'consumo'
  if (x === 'flujos') return 'flujos'

  return 'inicio'
}

/** El periodo guardado si es uno de los cinco; con cualquier otro valor, `'semana'`. */
export function periodoValido(x: unknown): Periodo {
  if (x === 'hoy' || x === 'semana' || x === 'mes' || x === 'anio' || x === 'todo') return x

  return 'semana'
}

/** Columnas de texto por valor y espacios a la izquierda para centrar `n` columnas en `ancho`. */
export function disposicionColumnas(n: number, ancho: number): { grosor: number, izq: number } {
  const grosor = Math.max(1, Math.floor(ancho / Math.max(1, n)))
  const izq = n <= 0 ? 0 : Math.max(0, Math.floor((ancho - n * grosor) / 2))

  return { grosor, izq }
}

const BLOQUES = '▁▂▃▄▅▆▇█'

/**
 * Un gráfico de columnas verticales con bloques `▁▂▃▄▅▆▇█`: `alto` filas de exactamente `ancho`
 * columnas, la primera arriba. Cada valor ocupa `grosor` columnas tras `izq` espacios; si sobran
 * valores para el ancho, se usan los últimos. Sin valores, `alto` filas vacías.
 */
export function columnas(valores: readonly number[], ancho: number, alto: number): string[] {
  if (valores.length === 0) return Array.from({ length: Math.max(0, alto) }, () => ' '.repeat(Math.max(0, ancho)))
  const usados = valores.length > ancho ? valores.slice(valores.length - Math.max(0, ancho)) : valores
  const { grosor, izq } = disposicionColumnas(usados.length, ancho)
  const maximo = Math.max(...usados)
  const niveles = usados.map(v =>
    v === 0 || maximo === 0 ? 0 : Math.max(1, Math.round((v / maximo) * alto * 8))
  )

  return Array.from({ length: Math.max(0, alto) }, (_, r) => {
    const texto = niveles
      .map(nivel => {
        const lleno = Math.min(8, Math.max(0, nivel - (alto - 1 - r) * 8))
        const bloque = lleno === 0 ? ' ' : BLOQUES[lleno - 1]

        return bloque.repeat(grosor)
      })
      .join('')

    return `${' '.repeat(izq)}${texto}`.padEnd(ancho).slice(0, ancho)
  })
}

/**
 * Barras apiladas: una cadena por parte, con su tramo `█▒░▓` y largos que suman `ancho` cuando la
 * suma de partes es positiva (método del mayor resto; cada parte positiva recibe al menos 1 si
 * cabe). Una parte 0 da `''`; suma 0 da la primera barra en espacios (lo vacío de `barra`) y el resto `''`.
 */
export function barraApilada(partes: readonly number[], ancho: number): string[] {
  const total = partes.reduce((s, p) => s + Math.max(0, p), 0)
  const limite = Math.max(0, ancho)
  if (total <= 0) return partes.map((_, i) => (i === 0 ? ' '.repeat(limite) : ''))

  const exactos = partes.map(p => (Math.max(0, p) / total) * limite)
  const largos = exactos.map(x => Math.floor(x))
  let resto = limite - largos.reduce((s, x) => s + x, 0)
  const orden = partes
    .map((p, i) => ({ i, r: Math.max(0, p) > 0 ? exactos[i] - largos[i] : -1 }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
  for (const { i } of orden) {
    if (resto <= 0) break
    if ((partes[i] ?? 0) > 0) {
      largos[i] = (largos[i] ?? 0) + 1
      resto--
    }
  }
  for (let i = 0; i < partes.length; i++) {
    if ((partes[i] ?? 0) > 0 && (largos[i] ?? 0) === 0 && limite >= partes.filter(p => p > 0).length) {
      let mayor = -1
      for (let j = 0; j < largos.length; j++) {
        if ((partes[j] ?? 0) > 0 && (largos[j] ?? 0) > 1 && (mayor < 0 || (largos[j] ?? 0) > (largos[mayor] ?? 0))) mayor = j
      }
      if (mayor >= 0) {
        largos[mayor] = (largos[mayor] ?? 1) - 1
        largos[i] = 1
      }
    }
  }

  return partes.map((p, i) => (Math.max(0, p) > 0 ? '█▒░▓'[i % 4].repeat(largos[i] ?? 0) : ''))
}

/** Las ventanas conocidas primero (5 h, semana), el resto detrás en su orden. */
export function ordenar<T extends { kind: string }>(lista: readonly T[]): T[] {
  const peso = (k: string) => (k === 'five_hour' ? 0 : k === 'seven_day' ? 1 : 2)

  return [...lista].sort((a, b) => peso(a.kind) - peso(b.kind))
}

/** 10.74 → «10,7%». */
export function pct(x: number): string {
  return `${(Math.round(x * 10) / 10).toFixed(1).replace('.', ',')}%`
}

// ── Desglose del contexto ─────────────────────────────────────────────

const NOMBRES: Record<string, string> = {
  'System prompt': 'Prompt del sistema',
  'System tools': 'Herramientas',
  'MCP tools': 'MCP',
  'Custom agents': 'Agentes',
  'Memory files': 'Memoria',
  Skills: 'Skills',
  'Slash commands': 'Comandos',
  Messages: 'Mensajes',
  'Free space': 'Libre',
  'Autocompact buffer': 'Reserva compactación',
}

/** Lo que el motor no traduce sale tal cual: mejor en inglés que inventado. */
export function nombreParte(name: string): string {
  return NOMBRES[name] ?? name
}

const TIPO = { used: 'usado', free: 'libre', buffer: 'reserva' } as const

export function aDesglose(b: SessionContextBreakdown, exacto: boolean): Desglose {
  const ventana = b.rawMaxTokens > 0 ? b.rawMaxTokens : b.maxTokens
  // Las diferidas (esquemas MCP que se cargan a pedido) no están en la ventana.
  const enVentana = b.categories.filter(c => c.kind !== 'deferred')
  const orden = (k: string) => (k === 'used' ? 0 : k === 'free' ? 1 : 2)
  const partes = [...enVentana]
    .sort((a, c) => orden(a.kind) - orden(c.kind))
    .map(c => ({
      nombre: nombreParte(c.name),
      tokens: c.tokens,
      porcentaje: ventana > 0 ? (c.tokens / ventana) * 100 : 0,
      color: colorParte(c.name, c.kind, c.color),
      tipo: TIPO[c.kind as keyof typeof TIPO] ?? 'usado',
    }))

  return { partes, ventana, pesados: pesados(b, 3), exacto }
}

/** Mensajes en naranja del tema, libre y reserva en gris del tema; lo demás conserva el color del motor. */
function colorParte(nombre: string, kind: string, colorMotor: string): string {
  if (nombre === 'Messages') return 'claude'
  if (kind === 'free') return 'subtle'
  if (kind === 'buffer') return 'inactive'

  return colorMotor
}

/**
 * La cabecera del desglose: lo usado, la ventana, el punto donde compacta (ventana menos la reserva) y el
 * porcentaje de lo usado sobre ese punto (0 si el punto no es positivo). `compacta` si hay reserva con tokens.
 */
export function resumenContexto(d: Desglose): { usados: number, ventana: number, punto: number, porcentaje: number, compacta: boolean } {
  const suma = (tipo: Parte['tipo']) => d.partes.filter(p => p.tipo === tipo).reduce((s, p) => s + p.tokens, 0)
  const usados = suma('usado')
  const reserva = suma('reserva')
  const punto = d.ventana - reserva

  return {
    usados,
    ventana: d.ventana,
    punto,
    porcentaje: punto <= 0 ? 0 : Math.round((usados / punto) * 100),
    compacta: d.partes.some(p => p.tipo === 'reserva' && p.tokens > 0),
  }
}

/** Color de la cabecera del desglose según cuánto falta para compactar: verde bajo 70, ámbar de 70 a 89, rojo desde 90. */
export function tonoCompactacion(p: number): 'success' | 'warning' | 'error' {
  if (p >= 90) return 'error'
  if (p >= 70) return 'warning'

  return 'success'
}

/** El porcentaje de una parte en la leyenda: vacío en libre y reserva, «<0,1%» en lo usado que pesa menos de 0,1. */
export function pctParte(p: Parte): string {
  if (p.tipo !== 'usado') return ''
  if (p.porcentaje > 0 && p.porcentaje < 0.1) return '<0,1%'

  return pct(p.porcentaje)
}

/** El orden de la leyenda: lo usado de mayor a menor (el empate queda en el orden del motor), y al final libre y reserva. */
export function ordenLeyenda(partes: readonly Parte[]): Parte[] {
  const usadas = partes.filter(p => p.tipo === 'usado').sort((a, b) => b.tokens - a.tokens)

  return [...usadas, ...partes.filter(p => p.tipo !== 'usado')]
}

/** Qué parte de lo usado es una parte, como «◀57%»; vacío si no hay nada usado. */
export function cuotaUsado(tokens: number, usados: number): string {
  return usados > 0 ? `◀${Math.round((tokens / usados) * 100)}%` : ''
}

/** Los `n` elementos sueltos que más pesan: archivos de memoria, servidores MCP, skills y agentes. */
export function pesados(b: SessionContextBreakdown, n: number): Pesado[] {
  const porServidor = new Map<string, number>()
  for (const t of b.mcpTools) {
    if (t.isLoaded) porServidor.set(t.serverName, (porServidor.get(t.serverName) ?? 0) + t.tokens)
  }

  const rutas = b.memoryFiles.map(f => f.path)
  const todos: Pesado[] = [
    ...b.memoryFiles.map(f => ({ nombre: nombreArchivo(f.path, rutas), tokens: f.tokens })),
    ...[...porServidor].map(([servidor, tokens]) => ({ nombre: `MCP ${servidor}`, tokens })),
    ...(b.skills?.skillFrontmatter ?? []).map(s => ({ nombre: `skill ${s.name}`, tokens: s.tokens })),
    ...b.agents.map(a => ({ nombre: `agente ${a.agentType}`, tokens: a.tokens })),
  ]

  return todos
    .filter(p => p.tokens > 0)
    .sort((a, c) => c.tokens - a.tokens)
    .slice(0, n)
}

/** El nombre más corto de la ruta que la distingue de las demás: los últimos segmentos unidos con `/`. */
function nombreArchivo(ruta: string, rutas: readonly string[]): string {
  const partir = (r: string) => r.split(/[\\/]/).filter(Boolean)
  const propios = partir(ruta)
  if (propios.length === 0) return ruta

  for (let n = 1; n <= propios.length; n++) {
    const sufijo = propios.slice(-n).join('/')
    const distingue = rutas.every(r => r === ruta || partir(r).slice(-n).join('/') !== sufijo)
    if (distingue) return sufijo
  }

  return propios.join('/')
}

export type Tramo = { celdas: number; color: string; tipo: Parte['tipo'] }

/**
 * Reparte `ancho` celdas entre las partes en proporción a sus tokens (mayor resto).
 * Una parte usada con tokens nunca desaparece de la barra: se lleva al menos una celda,
 * que se le quita a la parte más grande.
 */
export function tramos(partes: readonly Parte[], ancho: number): Tramo[] {
  const total = partes.reduce((s, p) => s + p.tokens, 0)
  if (total <= 0 || partes.length === 0) return [{ celdas: ancho, color: 'subtle', tipo: 'libre' }]

  const exactas = partes.map(p => (p.tokens / total) * ancho)
  const celdas = exactas.map(Math.floor)
  const porResto = exactas.map((x, i) => ({ i, resto: x - Math.floor(x) })).sort((a, b) => b.resto - a.resto)
  let sobra = ancho - celdas.reduce((s, c) => s + c, 0)
  for (const { i } of porResto) {
    if (sobra <= 0) break
    celdas[i] = (celdas[i] ?? 0) + 1
    sobra -= 1
  }

  partes.forEach((p, i) => {
    if (p.tipo !== 'usado' || p.tokens <= 0 || (celdas[i] ?? 0) > 0) return
    const mayor = celdas.reduce((m, c, j) => (c > (celdas[m] ?? 0) ? j : m), 0)
    if ((celdas[mayor] ?? 0) <= 1) return
    celdas[mayor] = (celdas[mayor] ?? 0) - 1
    celdas[i] = 1
  })

  return partes
    .map((p, i) => ({ celdas: celdas[i] ?? 0, color: p.color, tipo: p.tipo }))
    .filter(t => t.celdas > 0)
}

export function relleno(tipo: Parte['tipo']): string {
  return tipo === 'usado' ? '█' : tipo === 'reserva' ? '░' : '─'
}

export function marcador(tipo: Parte['tipo']): string {
  return tipo === 'usado' ? '■' : tipo === 'reserva' ? '░' : '─'
}

/** Pasa el uso del contexto y sus límites a la `Medida` que guarda el panel. */
export function aMedida(context: SessionContextUsage, limites: readonly SessionRateLimit[]): Medida {
  return {
    tokens: context.tokens,
    ventana: context.window,
    porcentaje: context.percent,
    limites: ordenar(limites).map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
  }
}

/** El valor como objeto de propiedades si lo es; `undefined` si no. */
export function objeto(x: unknown): Record<string, unknown> | undefined {
  return typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : undefined
}

/** La pestaña que nombra un argumento de `/panel`, o `null` si no es ninguna de las cuatro. */
export function pestanaDeOrden(orden: string): Pestana | null {
  if (orden === 'inicio' || orden === 'consumo' || orden === 'flujos' || orden === 'agentes') return orden

  return null
}

/** La pestaña y el periodo que nombra un argumento de dos palabras (`consumo mes`, `flujos año`), o `null` si no es válido. */
export function ordenConPeriodo(orden: string): { pestana: Pestana; periodo: Periodo } | null {
  const partes = orden.trim().toLowerCase().split(/\s+/)
  if (partes.length !== 2) return null
  const pestana = pestanaDeOrden(partes[0] ?? '')
  if (pestana !== 'consumo' && pestana !== 'flujos') return null
  const palabra = partes[1] === 'año' ? 'anio' : partes[1]
  if (palabra === undefined || periodoValido(palabra) !== palabra) return null

  return { pestana, periodo: palabra }
}
