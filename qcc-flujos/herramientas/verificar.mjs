/** Los scripts que se deducen de package.json, en este orden. */
export const PASOS = ['typecheck', 'lint', 'test', 'build']

/** Textos que vuelven peligroso un script: servidores, watch, deploys, escrituras fuera del repo o de la base, o el test vacío de npm. */
const PELIGROSO = /(--watch\b|--watchAll\b(?!=false)|\s-w\b|\bwatch\b|\bserve\b|\bdeploy\b|\bvercel\b|\bnetlify\b|\bwrangler\b|gh-pages|firebase|\bpublish\b|\brelease\b|--fix\b|\bmigrate\b|db push|--env-file|\.env\b|\b(?:next\s+(?:dev|start)|vite\s+(?:dev|preview)|astro\s+(?:dev|preview)|nuxt\s+dev)\b|no test specified)/

/** Un archivo de test por su nombre, también con comodines: `test/serve.test.mjs` no levanta un servidor. */
const ARCHIVO_TEST = /[\w./*-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/g

/**
 * Opciones de `pnpm`, `npm` o `yarn` antes del script o del comando. Las que llevan su valor tras un espacio van
 * primero: en `pnpm --filter dev build`, `dev` es un paquete.
 */
const OPCIONES_GESTOR = /(?:\s+(?:run|(?:-F|-C|--(?:filter(?:-prod)?|dir|prefix|workspace(?:-concurrency)?|cwd))\s+\S+|(?!(?:-F|-C|--(?:filter(?:-prod)?|dir|prefix|workspace(?:-concurrency)?|cwd))\s)-\S+))*/.source

/**
 * Scripts que nunca se llaman: servidores de desarrollo y previsualización, también con opciones delante (`pnpm -r dev`,
 * `pnpm --filter x dev`).
 */
const PROHIBIDO_LLAMAR = new RegExp(`\\b(?:pnpm|npm|yarn)${OPCIONES_GESTOR}\\s+(dev|start|preview)\\b`)

/** Una llamada a un script con `pnpm|npm|yarn`, con sus opciones, capturando su nombre. */
const LLAMADA = new RegExp(`\\b(?:pnpm|npm|yarn)${OPCIONES_GESTOR}\\s+([\\w:.-]+)`, 'g')

/** vitest o vp test sin run ni watch explícito: quedarían en watch. */
const VITEST_WATCH = /\b(vitest|vp test)\b(?![^&|;]*(\brun\b|--run\b|--watch\b|\bwatch\b|\bdev\b))/

/** Lockfiles de otros gestores: junto a pnpm-lock.yaml avisan, sin él bloquean la deducción. */
const LOCK_AJENO = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lockb', 'bun.lock']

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

/**
 * `{ pasos: [{ nombre, cmd }], omitidos: [motivo], avisos: [texto] }` a partir del package.json (objeto) y los nombres
 * de archivo de la raíz. Sin pnpm-lock.yaml no se deduce nada; `test` con vitest o `vp test` sin run sale `pnpm test --run`.
 */
export function deducir(pkg, archivos = []) {
  const scripts = pkg?.scripts ?? {}
  const ajenos = LOCK_AJENO.filter((f) => archivos.includes(f))
  if (!archivos.includes('pnpm-lock.yaml')) {
    const lock = ajenos.length ? `lockfile ${ajenos.join(', ')} sin pnpm-lock.yaml` : 'sin pnpm-lock.yaml'
    return { pasos: [], omitidos: [], avisos: [`${lock}: no se deduce`, ...avisoGestor(pkg)] }
  }
  const avisos = [...(ajenos.length ? [`lockfile ${ajenos.join(', ')} junto a pnpm-lock.yaml`] : []), ...avisoGestor(pkg)]
  const pasos = []
  const omitidos = []
  for (const nombre of PASOS) {
    if (typeof scripts[nombre] !== 'string') continue
    const p = peligro(nombre, scripts)
    if (p) {
      omitidos.push(p)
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
