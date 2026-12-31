/** Los scripts que se deducen de package.json, en este orden. */
export const PASOS = ['typecheck', 'lint', 'test', 'build']

/** Textos que vuelven peligroso un script: servidores, watch, deploys, escrituras fuera del repo o de la base, o el test vacío de npm. */
const PELIGROSO = /(--watch\b(?!=false)|--watchAll\b(?!=false)|\s-w\b|\bwatch\b(?!=false)|\bserve\b|\bdeploy\b|\bvercel\b|\bnetlify\b|\bwrangler\b|gh-pages|firebase|\bpublish\b|\brelease\b|--fix\b|\bmigrate\b|db push|--env-file|\.env\b|\b(?:next\s+(?:dev|start)|vite\s+(?:dev|preview)|astro\s+(?:dev|preview)|nuxt\s+dev)\b|no test specified)/

/** Un archivo de test por su nombre, también con comodines: `test/serve.test.mjs` no levanta un servidor. */
const ARCHIVO_TEST = /[\w./*-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/g

/**
 * Opciones de `pnpm`, `npm` o `yarn` antes del script o del comando. Las que llevan su valor tras un espacio van
 * primero: en `pnpm --filter dev build`, `dev` es un paquete.
 */
const OPCIONES_GESTOR = /(?:\s+(?:run|(?:-F|-C|--(?:filter(?:-prod)?|dir|prefix|workspace(?:-concurrency)?|cwd|loglevel))\s+\S+|(?!(?:-F|-C|--(?:filter(?:-prod)?|dir|prefix|workspace(?:-concurrency)?|cwd|loglevel))\s)-\S+))*/.source

/**
 * Scripts que nunca se llaman: servidores de desarrollo y previsualización, también con opciones delante (`pnpm -r dev`,
 * `pnpm --filter x dev`).
 */
const PROHIBIDO_LLAMAR = new RegExp(`\\b(?:pnpm|npm|yarn)${OPCIONES_GESTOR}\\s+(dev|start|preview)\\b`)

/** Una llamada a un script con `pnpm|npm|yarn`, con sus opciones, capturando su nombre. */
const LLAMADA = new RegExp(`\\b(?:pnpm|npm|yarn)${OPCIONES_GESTOR}\\s+([\\w:.-]+)`, 'g')

/** vitest o vp test sin run ni watch explícito: quedarían en watch. */
const VITEST_WATCH = /\b(vitest|vp test)\b(?![^&|;]*(\brun\b|--run\b|--watch\b|\bwatch\b|\bdev\b))/

/** Lockfiles que avisan junto a pnpm-lock.yaml y que, sin gestor deducido, aparecen en el aviso. */
const LOCK_AJENO = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lockb', 'bun.lock']

/** Lockfiles que impiden elegir npm junto a package-lock.json o npm-shrinkwrap.json. */
const LOCK_NO_NPM = ['yarn.lock', 'bun.lock', 'bun.lockb']

/** Los scripts que `cmd` llama con `pnpm|npm|yarn [run] [opciones] <nombre>` y existen en `scripts`. */
const llamados = (cmd, scripts) => [...cmd.matchAll(LLAMADA)].map((m) => m[1]).filter((n) => Object.hasOwn(scripts, n) && typeof scripts[n] === 'string')

/** El motivo por el que `nombre` no se corre, siguiendo los scripts que llama; `null` si es seguro. */
function peligro(nombre, scripts, vistos = new Set()) {
  if (vistos.has(nombre)) return null
  vistos.add(nombre)
  const cmd = scripts[nombre]
  const m = cmd.replace(ARCHIVO_TEST, '').match(PELIGROSO)
  if (m) return `${nombre}: «${m[1].trim()}»`
  const llamado = cmd.match(PROHIBIDO_LLAMAR)
  if (llamado) return `${nombre}: «${llamado[1]}»`
  for (const n of llamados(cmd, scripts)) {
    const p = peligro(n, scripts, vistos)
    if (p) return p
  }
  return null
}

/** El aviso de `packageManager` si no es pnpm. */
function avisoGestor(pkg) {
  return typeof pkg?.packageManager === 'string' && pkg.packageManager && !pkg.packageManager.startsWith('pnpm@') ? [`packageManager ${pkg.packageManager}`] : []
}

/** El gestor que eligen los lockfiles y `packageManager`: `pnpm`, `npm` o `null` si no se deduce. */
function elegirGestor(pkg, archivos) {
  if (archivos.includes('pnpm-lock.yaml')) return 'pnpm'
  const lockNpm = archivos.includes('package-lock.json') || archivos.includes('npm-shrinkwrap.json')
  if (!lockNpm || LOCK_NO_NPM.some((f) => archivos.includes(f))) return null
  const pm = pkg?.packageManager
  const sinPm = pm == null || pm === ''
  const pmNpm = typeof pm === 'string' && pm.startsWith('npm@')
  return sinPm || pmNpm ? 'npm' : null
}

/** Quita solo las llamadas a scripts que existen en `scripts`; conserva las que invocan binarios. */
const quitarLlamadas = (cmd, scripts) => cmd.replace(LLAMADA, (m, n) => (Object.hasOwn(scripts, n) && typeof scripts[n] === 'string' ? '' : m))

/** Opciones de `npm` antes de `exec` o `x`, sin el subcomando `run`. */
const OPCIONES_NPM = OPCIONES_GESTOR.replace('(?:run|', '(?:')

/** `npm` con sus opciones y `exec` o `x`, capturando lo que sigue. */
const NPM_EXEC = new RegExp(`\\bnpm${OPCIONES_NPM}\\s+(?:exec|x)\\b([^&|;]*)`, 'g')

/** Separa un tramo de comando en palabras, respetando comillas simples y dobles. */
function palabras(texto) {
  const salida = []
  let actual = ''
  let comilla = null
  for (const c of texto) {
    if (comilla) {
      actual += c
      if (c === comilla) comilla = null
    } else if (c === '"' || c === "'") {
      comilla = c
      actual += c
    } else if (/\s/.test(c)) {
      if (actual) {
        salida.push(actual)
        actual = ''
      }
    } else {
      actual += c
    }
  }
  if (actual) salida.push(actual)
  return salida
}

/** Quita de los argumentos de `npm exec` o `npm x` los `--run`, `--run=…` y `--watch=false` que npm se queda antes de `--`, con o sin comillas alrededor del flag. */
function quitarFlagsDeNpmExec(texto) {
  let despuesDeGuion = false
  const partes = []
  for (const p of palabras(texto)) {
    if (!despuesDeGuion && p === '--') {
      despuesDeGuion = true
      partes.push(p)
      continue
    }
    const comilla = p[0]
    const desnudo = (comilla === '"' || comilla === "'") && p.length >= 2 && p.endsWith(comilla) ? p.slice(1, -1) : p
    if (!despuesDeGuion && (desnudo === '--run' || desnudo.startsWith('--run=') || desnudo === '--watch=false')) continue
    partes.push(p)
  }
  return ` ${partes.join(' ')}`
}

/** Deja cada `npm exec` o `npm x` sin los `--run` y `--watch=false` que se queda npm, para mirar si vitest queda sin run. */
const sinFlagsDeNpmExec = (cmd) => cmd.replace(NPM_EXEC, (m, resto) => `npm exec${quitarFlagsDeNpmExec(resto)}`)

/** Si `cmd` corre vitest o `vp test` sin run, sin contar los nombres de scripts llamados. */
const correVitest = (cmd, scripts) => VITEST_WATCH.test(sinFlagsDeNpmExec(quitarLlamadas(cmd, scripts)))

/** Si `cmd` corre vitest o `vp test` sin run con `npm exec` o `npm x` sin `--`, que se quedaría con el `--run` o el `--watch=false`. */
function vitestExecSinGuion(cmd, scripts) {
  for (const m of quitarLlamadas(cmd, scripts).matchAll(NPM_EXEC)) {
    if (/(?:^|\s)--(?:\s|$)/.test(m[1])) continue
    if (VITEST_WATCH.test(quitarFlagsDeNpmExec(m[1]))) return true
  }
  return false
}

/** Si algún script llamado en cadena desde `cmd` corre vitest o `vp test` sin run; evita ciclos con `vistos`. */
function vitestEnLlamados(cmd, scripts, vistos = new Set()) {
  for (const n of llamados(cmd, scripts)) {
    if (vistos.has(n)) continue
    vistos.add(n)
    const c = scripts[n]
    if (correVitest(c, scripts) || vitestEnLlamados(c, scripts, vistos)) return true
  }
  return false
}

/**
 * `{ pasos: [{ nombre, cmd }], omitidos: [motivo], avisos: [texto] }` a partir del package.json (objeto) y los nombres
 * de archivo de la raíz. El gestor sale de los lockfiles: pnpm con pnpm-lock.yaml; npm con package-lock.json o
 * npm-shrinkwrap.json sin lockfile de yarn ni de bun y con packageManager ausente o npm; sin gestor no se deduce nada.
 * `test` con vitest o `vp test` sin run sale con `--run` si es el propio script; con npm se omite si lo llama otro
 * script o si usa `npm exec` o `npm x` sin `--`.
 */
export function deducir(pkg, archivos = []) {
  const scripts = pkg?.scripts ?? {}
  const ajenos = LOCK_AJENO.filter((f) => archivos.includes(f))
  const gestor = elegirGestor(pkg, archivos)
  if (!gestor) {
    const lock = ajenos.length ? `lockfile ${ajenos.join(', ')} sin pnpm-lock.yaml` : 'sin pnpm-lock.yaml'
    return { pasos: [], omitidos: [], avisos: [`${lock}: no se deduce`, ...avisoGestor(pkg)] }
  }
  const avisos = gestor === 'pnpm'
    ? [...(ajenos.length ? [`lockfile ${ajenos.join(', ')} junto a pnpm-lock.yaml`] : []), ...avisoGestor(pkg)]
    : []
  const pasos = []
  const omitidos = []
  for (const nombre of PASOS) {
    if (typeof scripts[nombre] !== 'string') continue
    const p = peligro(nombre, scripts)
    if (p) {
      omitidos.push(p)
      continue
    }
    if (gestor === 'npm') {
      let cmd = `npm run ${nombre}`
      if (nombre === 'test') {
        const cadenas = [scripts.test, ...llamados(scripts.test, scripts).map((n) => scripts[n])]
        const watch = cadenas.some((c) => correVitest(c, scripts))
        // npm pasa --run al propio script test; si vitest va encadenado, puede quedar en watch.
        if (watch && cadenas.some((c) => /&&|\|\||;/.test(c))) {
          omitidos.push('test: vitest sin run encadenado')
          continue
        }
        if (vitestEnLlamados(scripts.test, scripts)) {
          omitidos.push('test: vitest sin run llamado desde otro script')
          continue
        }
        if (vitestExecSinGuion(scripts.test, scripts)) {
          omitidos.push('test: vitest sin run con npm exec sin --')
          continue
        }
        if (correVitest(scripts.test, scripts)) cmd = 'npm run test -- --run'
      }
      pasos.push({ nombre, cmd })
      continue
    }
    const cadenas = [scripts[nombre], ...llamados(scripts[nombre], scripts).map((n) => scripts[n])]
    const watch = nombre === 'test' && cadenas.some((c) => VITEST_WATCH.test(c))
    // pnpm agrega --run al final del script: si vitest va encadenado, puede quedar en watch.
    if (watch && cadenas.some((c) => /&&|\|\||;/.test(c))) {
      omitidos.push('test: vitest sin run encadenado')
      continue
    }
    pasos.push({ nombre, cmd: `pnpm ${nombre}${watch ? ' --run' : ''}` })
  }
  return { pasos, omitidos, avisos }
}

/** Las líneas de VERIFICAR deducidas, con el mismo formato que `verificacionDe`. */
export function lineasDeducidas({ pasos }) {
  if (!pasos.length) return []
  return [
    'VERIFICAR (deducido de package.json):',
    ...pasos.map((p) => `- ${p.nombre}: \`${p.cmd}\``),
    'y los del CLAUDE.md o AGENTS.md',
  ]
}

/** La línea de lo que no se dedujo de `package.json`, con avisos y omitidos en una sola, sin comillas invertidas. */
export function lineaOmitidos({ omitidos, avisos }) {
  const textos = [...avisos, ...omitidos].map((t) => t.replace(/`/g, '').replace(/\s+/g, ' '))
  return textos.length ? [`SIN DEDUCIR (package.json): ${textos.join(' · ')}`] : []
}
