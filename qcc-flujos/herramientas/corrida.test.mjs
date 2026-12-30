import { after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { leer, resumen, lineaLimites, mapa, filasDe, mapaDe, verificacionDe, reglasDe, arbolActual, motivoGit, consumoDe, pedidoDe, fallasEnLinea, carpetaDeSesion, memoriaDe, costosDeCuenta, partesDe, descarteDe, prefijoOpencode, partirInspeccion } from './corrida.mjs'

const SCRIPT = fileURLToPath(new URL('./corrida.mjs', import.meta.url))
/** Las entradas de `./qcc-flujos` del marketplace del repo, en su orden. */
const IMPL = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/marketplace.json', import.meta.url), 'utf8')).plugins.filter((p) => p.source === './qcc-flujos')
const RESET_5H = '2026-11-14T05:00:00.000Z'
const RESET_SEM = '2026-11-16T09:00:00.000Z'
const lectura = (t, pct5, pctSem, reset5 = RESET_5H, resetSem = RESET_SEM) => ({ t, five_hour: { pct: pct5, resetsAt: reset5 }, seven_day: { pct: pctSem, resetsAt: resetSem } })

/**
 * Lanza `corrida.mjs` sin bloquear el proceso de tests y resuelve con su salida y su código cuando cierra.
 * `errores` guarda stderr aparte para los mensajes de los asserts; stdin se cierra siempre para que `--informe --areas` no espere.
 */
function lanzar(args, { cwd, env, entrada } = {}) {
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, [SCRIPT, ...args], { cwd, env, windowsHide: true })
    let salida = ''
    let errores = ''
    hijo.stdout.setEncoding('utf8')
    hijo.stderr.setEncoding('utf8')
    hijo.stdout.on('data', (d) => { salida += d })
    hijo.stderr.on('data', (d) => { errores += d })
    hijo.stdin.on('error', () => {})
    hijo.stdin.end(entrada ?? '')
    hijo.on('error', reject)
    hijo.on('close', (codigo) => resolve({ salida, codigo, errores }))
  })
}
/** Las carpetas de `temporal`: se borran al terminar el archivo. */
const temporales = []
const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-impl-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true })
})
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** Un repo con `a.txt` en el commit y `suelto.txt` sin seguimiento. */
function repo() {
  const dir = temporal('repo')
  git(dir, 'init', '-q')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  git(dir, 'add', 'a.txt')
  git(dir, 'commit', '-qm', 'inicio')
  fs.writeFileSync(path.join(dir, 'suelto.txt'), 'previo\n')
  return dir
}

test('resumen resta las lecturas y redondea a 0,1', () => {
  assert.equal(resumen(lectura('2026-11-14T01:00:00Z', 40, 10), lectura('2026-11-14T01:20:00Z', 47, 11.5)), '5h +7 % · sem +1,5 %')
})

test('resumen da la cota mínima tras un reinicio y s/d sin dato', () => {
  const inicio = lectura('2026-11-14T04:50:00Z', 90, 10)
  assert.equal(resumen(inicio, lectura('2026-11-14T05:10:00Z', 3, 12, '2026-11-14T10:00:00.000Z')), '5h ≥+3 % · sem +2 %')
  assert.equal(resumen({ t: inicio.t, sinDato: 'sin snapshot del panel' }, inicio), '5h s/d · sem s/d')
  assert.equal(resumen(undefined, inicio), '5h s/d · sem s/d')
})

test('resumen da s/d en la ventana que solo cambió su hora de reinicio', () => {
  // El % no bajó ni pasó el reinicio previsto: solo el `resetsAt` distinto dice que es otra ventana.
  const inicio = lectura('2026-11-14T01:00:00Z', 40, 10)
  assert.equal(resumen(inicio, lectura('2026-11-14T01:20:00Z', 40, 10, '2026-11-14T06:00:00.000Z')), '5h s/d · sem +0 %')
})

test('resumen marca con ≈ el gasto que parte o termina en un snapshot viejo de la misma ventana', () => {
  const viejo = { ...lectura('2026-11-14T01:00:00Z', 40.5, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, lectura('2026-11-14T01:30:00Z', 43, 10)), '5h ≈+2,5 % · sem ≈+0 %')
  assert.equal(resumen(lectura('2026-11-14T01:00:00Z', 40, 10), { ...lectura('2026-11-14T01:30:00Z', 41, 12), sinDato: 'snapshot viejo' }), '5h ≈+1 % · sem ≈+2 %')
  assert.equal(resumen(viejo, lectura('2026-11-14T05:10:00Z', 3, 11, '2026-11-14T10:00:00.000Z')), '5h ≥+3 % · sem ≈+1 %')
})

/** El snapshot de `base` leído de nuevo a la hora `t`: su edad crece con el tiempo. */
const releida = (base, t) => ({ ...base, t, edad: base.edad + (Date.parse(t) - Date.parse(base.t)) / 1000, sinDato: 'snapshot viejo' })

test('resumen da s/d si el snapshot final es viejo y no es posterior al inicio de la corrida', () => {
  const viejo = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, releida(viejo, '2026-11-14T01:30:00Z')), '5h s/d · sem s/d')
  const fresco = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 60 }
  assert.equal(resumen(fresco, { ...lectura('2026-11-14T01:30:00Z', 41, 10), edad: 1800, sinDato: 'snapshot viejo' }), '5h s/d · sem s/d')
})

test('resumen da +0 % con el mismo snapshot fresco en las dos lecturas', () => {
  // El panel no reescribió el snapshot: ninguna ventana subió un punto entero.
  const fresco = { ...lectura('2026-11-14T01:00:00Z', 40, 10), edad: 120 }
  const { sinDato, ...releidoFresco } = releida(fresco, '2026-11-14T01:00:02Z')
  assert.equal(resumen(fresco, releidoFresco), '5h +0 % · sem +0 %')
})

test('resumen da s/d con el mismo snapshot fresco y un reinicio dentro de la corrida', () => {
  // Snapshot de las 04:57 al 40 %, reinicio de 5 h a las 05:00, corrida de 04:59 a 05:01: el % es de antes del reinicio.
  const fresco = { ...lectura('2026-11-14T04:59:00Z', 40, 10), edad: 120 }
  const { sinDato, ...releidoFresco } = releida(fresco, '2026-11-14T05:01:00Z')
  assert.equal(resumen(fresco, releidoFresco), '5h s/d · sem +0 %')
})

test('resumen da s/d con el mismo snapshot viejo al 90 % y su reinicio ya pasado al cerrar', () => {
  const viejo = { ...lectura('2026-11-14T04:50:00Z', 90, 10), edad: 900, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, releida(viejo, '2026-11-14T05:20:00Z')), '5h s/d · sem s/d')
})

test('resumen da s/d si la ventana se reinició antes de empezar la corrida', () => {
  // Snapshot de las 03:00 al 80 %, reinicio a las 05:00, corrida de 06:00 a 06:30.
  const viejo = { ...lectura('2026-11-14T06:00:00Z', 80, 10), edad: 3 * 3600, sinDato: 'snapshot viejo' }
  assert.equal(resumen(viejo, lectura('2026-11-14T06:30:00Z', 30, 12, '2026-11-14T10:00:00.000Z')), '5h s/d · sem ≈+2 %')
})

test('resumen con un snapshot final viejo pero posterior al inicio de la corrida', () => {
  const inicio = { ...lectura('2026-11-14T04:30:00Z', 80, 10), edad: 30 }
  // Posterior también al reinicio, que cae dentro de la corrida: cota mínima.
  assert.equal(resumen(inicio, { ...lectura('2026-11-14T05:40:00Z', 3, 12, '2026-11-14T10:00:00.000Z'), edad: 900, sinDato: 'snapshot viejo' }), '5h ≥+3 % · sem ≈+2 %')
  // Anterior al reinicio, aunque la lectura final sea posterior: el gasto hasta el snapshot, aproximado.
  assert.equal(resumen(inicio, { ...lectura('2026-11-14T05:20:00Z', 85, 12), edad: 1800, sinDato: 'snapshot viejo' }), '5h ≈+5 % · sem ≈+2 %')
})

test('resumen sin resetsAt: cota mínima solo si el % inicial es fresco', () => {
  const sinReinicio = (t, pct, extra) => ({ t, five_hour: { pct }, ...extra })
  assert.equal(resumen(sinReinicio('2026-11-14T01:00:00Z', 40), sinReinicio('2026-11-14T01:30:00Z', 3)), '5h ≥+3 % · sem s/d')
  const viejo = sinReinicio('2026-11-14T01:00:00Z', 40, { edad: 900, sinDato: 'snapshot viejo' })
  assert.equal(resumen(viejo, sinReinicio('2026-11-14T01:30:00Z', 3)), '5h s/d · sem s/d')
  assert.equal(resumen(viejo, sinReinicio('2026-11-14T01:30:00Z', 45)), '5h ≈+5 % · sem s/d')
})

test('leer marca sin dato al snapshot ausente, roto o viejo, y del viejo guarda el %', () => {
  const archivo = path.join(temporal('leer'), 'qcc-limites.json')
  const ahora = Date.parse('2026-11-14T01:00:00Z')
  assert.equal(leer(archivo, ahora).sinDato, 'sin snapshot del panel')
  fs.writeFileSync(archivo, '{"t":"no es fecha"}')
  assert.equal(leer(archivo, ahora).sinDato, 'snapshot roto')
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:49:00Z', 40, 10)))
  assert.equal(leer(archivo, ahora).sinDato, 'snapshot viejo')
  assert.equal(leer(archivo, ahora).edad, 660)
  assert.deepEqual(leer(archivo, ahora).five_hour, { pct: 40, resetsAt: RESET_5H })
  assert.equal(lineaLimites(leer(archivo, ahora)), 'LÍMITES: s/d (snapshot viejo)')
  fs.writeFileSync(archivo, '{"t":"no es fecha","five_hour":{"pct":40}}')
  assert.equal(leer(archivo, ahora).five_hour, undefined)
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:55:00Z', 40, 10)))
  assert.deepEqual(leer(archivo, ahora).five_hour, { pct: 40, resetsAt: RESET_5H })
  assert.equal(leer(archivo, ahora).edad, 300)
  fs.writeFileSync(archivo, JSON.stringify(lectura('2026-11-14T00:59:59.750Z', 40, 10)))
  assert.equal(leer(archivo, ahora).edad, 0.25)
})

test('lineaLimites da el % actual y avisa el margen bajo desde 85 % de 5 h', () => {
  assert.equal(lineaLimites(lectura('t', 62, 30.5)), 'LÍMITES: 5h 62 % · sem 30,5 %')
  assert.equal(lineaLimites(lectura('t', 84.9, 30)), 'LÍMITES: 5h 84,9 % · sem 30 %')
  assert.equal(lineaLimites(lectura('t', 85, 30)), 'LÍMITES: 5h 85 % · sem 30 % · MARGEN BAJO (5h ≥ 85 %)')
  assert.equal(lineaLimites({ t: 't', sinDato: 'snapshot viejo' }), 'LÍMITES: s/d (snapshot viejo)')
  const reiniciada = { t: '2026-11-14T02:00:00Z', five_hour: { pct: 90, resetsAt: '2026-11-14T01:59:00Z' }, seven_day: { pct: 30, resetsAt: '2026-11-20T00:00:00Z' } }
  assert.equal(lineaLimites(reiniciada), 'LÍMITES: 5h s/d · sem 30 %')
})

test('mapa parte en subcarpetas lo que pasa del tope y nombra los archivos grandes', () => {
  const filas = [
    { ruta: 'README.md', lineas: 50 },
    { ruta: 'docs/guia.md', lineas: 400 },
    { ruta: 'src/main.js', lineas: 100 },
    { ruta: 'src/mundo/mundo.js', lineas: 1500 },
    { ruta: 'src/mundo/mundo.test.js', lineas: 900 },
    { ruta: 'src/arte/a.js', lineas: 300 },
    { ruta: 'img/logo.png', lineas: 0 },
  ]
  assert.deepEqual(mapa(filas, 2000), [
    'MAPA: 3250 líneas de texto (versionadas y sin commit, sin lockfiles):',
    '- ./* — 50 (1 archivos sueltos)',
    '- docs/ — 400 (1 archivos)',
    '- src/* — 100 (1 archivos sueltos)',
    '- src/arte/ — 300 (1 archivos)',
    '- src/mundo/ — 2400 (2 archivos; mundo.js 1500, mundo.test.js 900)',
  ])
  assert.deepEqual(mapa(filas, 5000).slice(1), ['- ./ — 3250 (6 archivos)'])
  assert.deepEqual(mapa([]), ['MAPA: 0 líneas de texto (versionadas y sin commit, sin lockfiles):'])
})

test('filasDe excluye lockfiles sin quitar rutas que contienen lock', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, 'src', 'block'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src', 'clock.js'), 'uno\ndos\n')
  fs.writeFileSync(path.join(dir, 'src', 'block', 'a.js'), 'uno\n')
  const lockfiles = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'Cargo.lock', 'bun.lockb', '.terraform.lock.hcl', 'gradle.lockfile']
  for (const ruta of lockfiles) fs.writeFileSync(path.join(dir, ruta), 'cero\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'rutas')
  const rutas = filasDe(dir, arbolActual(dir)).map((f) => f.ruta)
  assert.ok(rutas.includes('src/clock.js'), rutas.join(', '))
  assert.ok(rutas.includes('src/block/a.js'), rutas.join(', '))
  for (const ruta of lockfiles) assert.equal(rutas.includes(ruta), false, ruta)
})

test('filasDe deja las rutas con tilde sin comillas ni escapes', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, 'módulos'))
  fs.writeFileSync(path.join(dir, 'módulos', 'canción.txt'), 'uno\ndos\n')
  assert.deepEqual(filasDe(dir, arbolActual(dir)).find((f) => f.ruta.includes('canci')), { ruta: 'módulos/canción.txt', lineas: 2 })
})

test('mapaDe da el mapa del árbol y, sin árbol o con uno que no existe, s/d', () => {
  const dir = repo()
  assert.deepEqual(mapaDe(dir, arbolActual(dir)), mapa(filasDe(dir, arbolActual(dir))))
  assert.deepEqual(mapaDe(dir, null), ['MAPA: s/d (sin git)'])
  assert.deepEqual(mapaDe(dir, '0'.repeat(40)), ['MAPA: s/d (sin git)'])
})

test('verificacionDe y reglasDe leen la configuración del repo con su respaldo', () => {
  const dir = temporal('config')
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR: sin .claude/qcc-implementador.json: los del CLAUDE.md o AGENTS.md'])
  assert.equal(reglasDe(dir), 'REGLAS: ninguna')
  fs.mkdirSync(path.join(dir, '.claude', 'implementador'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude', 'implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }, { nombre: 'web', cmd: 'pnpm test', rutas: ['web/**'], paralelo: true }] }))
  fs.writeFileSync(path.join(dir, '.claude', 'implementador', 'revisor.md'), '')
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (.claude/implementador.json):', '- test: `node --test`', '- web: `pnpm test` · solo si toca web/** · paralelo'])
  assert.equal(reglasDe(dir), 'REGLAS: sesión ninguna · explorador ninguna · revisor .claude/implementador/revisor.md')
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), '{ roto')
  assert.match(verificacionDe(dir)[0], /^VERIFICAR: \.claude\/qcc-implementador\.json roto/)
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.md'), '')
  assert.equal(reglasDe(dir), 'REGLAS: .claude/qcc-implementador.md (para todos)')
})

test('verificacionDe avisa un paso mal escrito como un JSON roto, sin lanzar', () => {
  const dir = temporal('verificar-mal')
  fs.mkdirSync(path.join(dir, '.claude'))
  const con = (verificar) => {
    fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar }))
    return verificacionDe(dir)
  }
  const bueno = { nombre: 'test', cmd: 'node --test' }
  for (const malo of [null, 'pnpm test', {}, { nombre: 'x' }, { cmd: 7 }, { cmd: ' ' }, { cmd: 'pnpm test', rutas: 'web/**' }]) {
    assert.deepEqual(con([bueno, malo]), ['VERIFICAR: .claude/qcc-implementador.json roto (cada paso lleva «cmd», y «rutas» es una lista): los del CLAUDE.md o AGENTS.md'], JSON.stringify(malo))
  }
  for (const rutas of [undefined, null, []]) assert.deepEqual(con([{ ...bueno, rutas }]), ['VERIFICAR (.claude/qcc-implementador.json):', '- test: `node --test`'])
})

test('verificacionDe deduce los pasos de package.json según el lockfile y descarta los peligrosos', () => {
  const dir = temporal('verificar')
  const mensaje = ['VERIFICAR: sin .claude/qcc-implementador.json: los del CLAUDE.md o AGENTS.md']
  const locks = ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb']
  const escribir = (scripts, lock = 'pnpm-lock.yaml') => {
    fs.rmSync(path.join(dir, 'package.json'), { force: true })
    for (const nombre of locks) fs.rmSync(path.join(dir, nombre), { force: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts }))
    if (lock) fs.writeFileSync(path.join(dir, lock), '')
  }
  assert.deepEqual(verificacionDe(dir), mensaje)
  escribir({ test: 'node --test', build: 'tsc' })
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `pnpm test`', '- build: `pnpm build`', 'y los del CLAUDE.md o AGENTS.md'])
  escribir({ test: 'vitest' })
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `pnpm test --run`', 'y los del CLAUDE.md o AGENTS.md'])
  escribir({ test: 'vitest run' })
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `pnpm test`', 'y los del CLAUDE.md o AGENTS.md'])
  escribir({ test: 'node --test', build: 'vite build --watch' })
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `pnpm test`', 'y los del CLAUDE.md o AGENTS.md', 'SIN DEDUCIR (package.json): build: «--watch»'])
  escribir({ test: 'node --test' }, false)
  assert.deepEqual(verificacionDe(dir), [...mensaje, 'SIN DEDUCIR (package.json): sin pnpm-lock.yaml: no se deduce'])
  escribir({ dev: 'vite' })
  assert.deepEqual(verificacionDe(dir), mensaje)
  escribir({ test: 'node --test' }, 'package-lock.json')
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `npm run test`', 'y los del CLAUDE.md o AGENTS.md'])
  escribir({ test: 'node --test' }, 'yarn.lock')
  assert.deepEqual(verificacionDe(dir), [...mensaje, 'SIN DEDUCIR (package.json): lockfile yarn.lock sin pnpm-lock.yaml: no se deduce'])
  escribir({ dev: 'vite' })
  assert.deepEqual(verificacionDe(dir), mensaje)
  fs.writeFileSync(path.join(dir, 'package.json'), '{ roto')
  const roto = verificacionDe(dir)
  assert.equal(roto[0], mensaje[0])
  assert.match(roto[1], /^SIN DEDUCIR \(package\.json\): roto \(/)
})

test('verificacionDe lee package.json y la configuración que empiezan con BOM', () => {
  const dir = temporal('verificar-bom')
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '')
  fs.writeFileSync(path.join(dir, 'package.json'), '\uFEFF' + JSON.stringify({ scripts: { test: 'node --test' } }))
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (deducido de package.json):', '- test: `pnpm test`', 'y los del CLAUDE.md o AGENTS.md'])
  fs.mkdirSync(path.join(dir, '.claude'))
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), '\uFEFF' + JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
  assert.deepEqual(verificacionDe(dir), ['VERIFICAR (.claude/qcc-implementador.json):', '- test: `node --test`'])
})

test('arbolActual y --diff incluyen lo sin seguimiento y no tocan el índice real', () => {
  const dir = repo()
  const antes = git(dir, 'status', '--porcelain')
  const base = arbolActual(dir)
  assert.match(base, /^[0-9a-f]{40}$/)
  assert.equal(git(dir, 'status', '--porcelain'), antes)
  assert.equal(git(dir, 'show', `${base}:suelto.txt`), 'previo')
  fs.appendFileSync(path.join(dir, 'a.txt'), 'dos\n')
  fs.writeFileSync(path.join(dir, 'nuevo.txt'), 'nuevo\n')
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, '--diff', ...args], { cwd: dir, encoding: 'utf8' })
  const diff = (...args) => correr(base, ...args).stdout
  const stat = diff('--stat')
  assert.match(stat, /a\.txt/)
  assert.match(stat, /nuevo\.txt/)
  assert.doesNotMatch(stat, /suelto\.txt/)
  assert.match(diff('--', 'a.txt'), /^\+dos$/m)
  assert.equal(correr('--stat', base).stdout, stat)
  const deUno = diff('--stat', '--', 'a.txt')
  assert.doesNotMatch(deUno, /nuevo\.txt/)
  assert.equal(correr('--stat', base, '--', 'a.txt').stdout, deUno)
  for (const args of [[], ['--stat'], ['--', base], ['--stat', '--', base], ['s/d']]) {
    const r = correr(...args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /^uso: corrida\.mjs /, args.join(' '))
    assert.match(r.stderr, /falta el árbol/, args.join(' '))
  }
  assert.equal(arbolActual(temporal('sin-git')), null)
})

test('arbolActual arma el árbol aunque git no pueda agregar una ruta', () => {
  const dir = repo()
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\ndos\n')
  fs.writeFileSync(path.join(dir, 'z.mjs'), 'uno\ndos\ntres\n')
  fs.mkdirSync(path.join(dir, 'embebido'))
  git(path.join(dir, 'embebido'), 'init', '-q')
  fs.writeFileSync(path.join(dir, 'embebido', 'dentro.mjs'), 'dentro\n')
  const antes = git(dir, 'diff', '--cached')
  const arbol = arbolActual(dir)
  assert.notEqual(arbol, null)
  assert.match(arbol, /^[0-9a-f]{40}$/)
  const rutas = git(dir, 'ls-tree', '-r', '--name-only', arbol).split('\n')
  assert.ok(rutas.includes('a.txt'))
  assert.ok(rutas.includes('z.mjs'))
  assert.equal(git(dir, 'show', `${arbol}:a.txt`), 'uno\ndos')
  assert.deepEqual(mapaDe(dir, arbol), [
    'MAPA: 6 líneas de texto (versionadas y sin commit, sin lockfiles):',
    '- ./ — 6 (3 archivos)',
  ])
  fs.writeFileSync(path.join(dir, 'z.mjs'), 'uno\ndos\ncuatro\n')
  const diff = spawnSync(process.execPath, [SCRIPT, '--diff', arbol], { cwd: dir, encoding: 'utf8' })
  assert.equal(diff.status, 0, diff.stderr)
  assert.match(diff.stdout, /^\+cuatro$/m)
  assert.equal(git(dir, 'diff', '--cached'), antes)
  const estado = temporal('embebido-estado')
  const env = {
    ...process.env,
    QCC_LIMITES: path.join(estado, 'no-existe.json'),
    QCC_IMPL_TMP: path.join(estado, 'tmp'),
    CLAUDE_CONFIG_DIR: path.join(estado, 'config'),
    FLUJOS_REGISTROS: path.join(estado, 'registros'),
    CLAUDE_CODE_SESSION_ID: 'sesion-nueva',
  }
  const inicio = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(inicio.status, 0, inicio.stderr)
  assert.match(inicio.stdout, /^BASE: [0-9a-f]{40}$/m)
  assert.match(inicio.stdout, /^MAPA: (?!s\/d)/m)
})

test('arbolActual da null si git add aborta sin agregar nada', () => {
  const dir = repo()
  git(dir, 'config', 'core.autocrlf', 'true')
  git(dir, 'config', 'core.safecrlf', 'true')
  fs.writeFileSync(path.join(dir, 'z.mjs'), 'uno\n')
  assert.equal(arbolActual(dir), null)
})

test('un repo sin commits ni índice da árbol, mapa, archivos y diff', () => {
  const VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  const dir = temporal('sin-commits')
  git(dir, 'init', '-q')
  assert.equal(arbolActual(dir), VACIO)
  assert.deepEqual(filasDe(dir, arbolActual(dir)), [])
  assert.deepEqual(mapaDe(dir, arbolActual(dir)), ['MAPA: 0 líneas de texto (versionadas y sin commit, sin lockfiles):'])
  // Todo el estado de la corrida va en otra carpeta: el repo recién creado queda vacío.
  const estado = temporal('sin-commits-estado')
  const env = {
    ...process.env,
    QCC_LIMITES: path.join(estado, 'no-existe.json'),
    QCC_IMPL_TMP: path.join(estado, 'tmp'),
    CLAUDE_CONFIG_DIR: path.join(estado, 'config'),
    FLUJOS_REGISTROS: path.join(estado, 'registros'),
    CLAUDE_CODE_SESSION_ID: 'sesion-nueva',
  }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  const inicio = correr('--inicio')
  assert.equal(inicio.status, 0, inicio.stderr)
  assert.ok(inicio.stdout.includes(`BASE: ${VACIO}`), inicio.stdout)
  const archivos = correr('--archivos')
  assert.equal(archivos.status, 0, archivos.stderr)
  assert.ok(archivos.stdout.includes('ARCHIVOS: ninguno'), archivos.stdout)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  assert.deepEqual(filasDe(dir, arbolActual(dir)), [{ ruta: 'a.txt', lineas: 1 }])
  const diff = correr('--diff', VACIO, '--', 'a.txt')
  assert.equal(diff.status, 0, diff.stderr)
  assert.match(diff.stdout, /^\+uno\r?$/m)
  assert.equal(fs.existsSync(path.join(dir, '.git', 'index')), false)
})

test('consumoDe ignora cifras de usage que no son números', () => {
  const sesion = path.join(temporal('consumo-cifras'), 's.jsonl')
  const comando = { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } }
  const sano = { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 }
  const uso = (id, usage) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id, model: 'claude-opus-5-5', usage } })
  for (const campo of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']) {
    for (const malo of ['9', 'x', {}]) {
      fs.writeFileSync(sesion, [JSON.stringify(comando), JSON.stringify(uso('sano', sano)), JSON.stringify(uso('malo', { [campo]: malo }))].join('\n'))
      const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
      assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 5 } })
    }
  }
})

test('consumoDe suma por rol desde el inicio y lee los veredictos y el pedido', () => {
  const dir = temporal('consumo')
  const sesion = path.join(dir, 's.jsonl')
  const uso = (id, t, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(sesion, lineas([
    uso('viejo', '2026-11-14T00:00:00Z', 999),
    { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } },
    uso('m1', '2026-11-14T01:00:05Z', 5),
    uso('m1', '2026-11-14T01:00:05Z', 5),
    uso('m2', '2026-11-14T01:01:00Z', 7),
    { type: 'assistant', timestamp: '2026-11-14T01:01:30Z', message: { id: 's', model: '<synthetic>', usage: { output_tokens: 50 } } },
  ]))
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const agente = (id, tipo, t, texto) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas([uso(`${id}-1`, t, 3, { content: [{ type: 'text', text: texto }] })]))
  }
  agente('e1', 'impl-n:qcc-explorador', '2026-11-14T01:00:10Z', 'ARCHIVOS')
  agente('r2', 'impl-n:qcc-revisor', '2026-11-14T01:05:00Z', 'VEREDICTO: APROBADO\nCRITERIOS:')
  agente('r1', 'impl-n:qcc-revisor', '2026-11-14T01:03:00Z', 'VEREDICTO: RECHAZADO')
  agente('viejo', 'impl-n:qcc-revisor', '2026-11-13T23:00:00Z', 'VEREDICTO: APROBADO')
  agente('a1', 'impl-n:qcc-asesor', '2026-11-14T01:02:00Z', 'CONSEJO: SIGUE')
  agente('t1', 'impl-o:qcc-trabajador', '2026-11-14T01:02:30Z', 'ESTADO: HECHO')
  agente('t2', 'impl-o:qcc-trabajador', '2026-11-14T01:02:31Z', 'ESTADO: HECHO')
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '-p arregla el login')
  assert.equal(r.modo, 'normal')
  assert.deepEqual(r.veredictos, ['RECHAZADO', 'APROBADO'])
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 12 } })
  assert.equal(r.roles.explorador.agentes, 1)
  assert.deepEqual(r.roles.revisor, { agentes: 2, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.deepEqual(r.roles.asesor, { agentes: 1, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 3 } })
  assert.deepEqual(r.roles.trabajador, { agentes: 2, pedidos: 2, modelos: { 'claude-opus-5-5': 2 }, tokens: { entrada: 2, leidos: 200, escritos: 20, salida: 6 } })
  assert.equal(r.roles.otros, undefined)
})

test('consumoDe toma el último veredicto del revisor aunque siga otro texto', () => {
  const dir = temporal('consumo-veredicto')
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const uso = (id, t, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 3 }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const agente = (id, tipo, t, mensajes) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas(mensajes.map(([ts, bloques], i) => uso(`${id}-${i}`, ts ?? t, { content: bloques.map((text) => ({ type: 'text', text })) }))))
  }
  const revisor = 'impl-n:qcc-revisor'
  agente('r1', revisor, '2026-11-14T01:01:00Z', [['2026-11-14T01:01:00Z', ['VEREDICTO: APROBADO\nCRITERIOS: ok']], ['2026-11-14T01:01:10Z', ['Archivos revisados: a.mjs']]])
  agente('r2', revisor, '2026-11-14T01:02:00Z', [['2026-11-14T01:02:00Z', ['VEREDICTO: RECHAZADO', 'Listo.']]])
  agente('r3', revisor, '2026-11-14T01:03:00Z', [['2026-11-14T01:03:00Z', ['VEREDICTO: RECHAZADO']], ['2026-11-14T01:03:10Z', ['VEREDICTO: APROBADO']]])
  agente('r4', revisor, '2026-11-14T01:04:00Z', [['2026-11-14T01:04:00Z', ['**VEREDICTO:** APROBADO']], ['2026-11-14T01:04:10Z', ['Fin.']]])
  agente('r5', revisor, '2026-11-14T01:05:00Z', [['2026-11-14T01:05:00Z', ['La revisión anterior dio VEREDICTO: RECHAZADO; sigo leyendo.']]])
  agente('r6', revisor, '2026-11-14T01:06:00Z', [['2026-11-14T01:06:00Z', []]])
  const r = consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.deepEqual(r.veredictos, ['APROBADO', 'RECHAZADO', 'APROBADO', 'APROBADO', 'sin veredicto', 'sin veredicto'])
})

test('consumoDe cuenta en modelos los pedidos por modelo de cada rol, sin <synthetic> ni ids repetidos', () => {
  const dir = temporal('consumo-modelos')
  const sesion = path.join(dir, 's.jsonl')
  const uso = (id, model) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id, model, usage: { output_tokens: 1 } } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const sub = path.join(dir, 's', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  const agente = (id, tipo, eventos) => {
    fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
    fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lineas(eventos))
  }
  // Un pedido sin `model` cuenta como pedido, pero no como modelo.
  fs.writeFileSync(sesion, lineas([uso('m1', 'claude-opus-5-6'), uso('m1', 'claude-opus-5-6'), uso('m2', 'claude-sonnet-5-6'), uso('m3', 'claude-opus-5-6'), uso('m4', '<synthetic>'), uso('m5')]))
  agente('e1', 'impl-n:qcc-explorador', [uso('e1', 'claude-haiku-5-5'), uso('e2', 'claude-haiku-5-5')])
  agente('r1', 'impl-n:qcc-revisor', [uso('r1', 'claude-opus-5-6')])
  agente('r2', 'impl-n:qcc-revisor', [uso('r2', 'claude-opus-5-6'), uso('r3', 'claude-opus-5-5')])
  agente('a1', 'impl-n:qcc-asesor', [uso('a1', '<synthetic>')])
  agente('i1', 'auditar-n:qcc-inspector', [uso('i1', 'claude-haiku-5-5')])
  agente('v1', 'auditar-n:qcc-verificador', [uso('v1', 'claude-opus-5-6')])
  agente('g1', 'general-purpose', [uso('g1', 'claude-sonnet-5-6')])
  const { roles } = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(roles.sesion.pedidos, 4)
  assert.deepEqual(roles.sesion.modelos, { 'claude-opus-5-6': 2, 'claude-sonnet-5-6': 1 })
  assert.deepEqual(roles.explorador.modelos, { 'claude-haiku-5-5': 2 })
  assert.deepEqual(roles.revisor.modelos, { 'claude-opus-5-6': 2, 'claude-opus-5-5': 1 })
  assert.deepEqual(roles.inspector.modelos, { 'claude-haiku-5-5': 1 })
  assert.deepEqual(roles.verificador.modelos, { 'claude-opus-5-6': 1 })
  assert.deepEqual(roles.otros.modelos, { 'claude-sonnet-5-6': 1 })
  assert.equal(roles.asesor.agentes, 1)
  assert.equal('modelos' in roles.asesor, false)
})

/** Escribe en `sub` un subagente de `tipo` que responde `textos`, un bloque por mensaje. */
function subagente(sub, id, tipo, t, ...textos) {
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: tipo }))
  fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), textos.map((text, i) => JSON.stringify({ type: 'assistant', timestamp: t, message: { id: `${id}-${i}`, model: 'claude-opus-5-6', content: [{ type: 'text', text }], usage: { output_tokens: 1 } } })).join('\n'))
}

test('consumoDe lee el consejo y las faltas del asesor', () => {
  const casos = [
    ['CONSEJO: SIGUE\nNO REVISADO: nada', { consejo: 'SIGUE', faltas: 0 }],
    ['CONSEJO: SIGUE\nFALTA:\na — x — y\nb — x — y\nNO REVISADO: nada\n\nOtra línea.', { consejo: 'SIGUE', faltas: 2 }],
    ['CONSEJO: CAMBIA\nFALTA: a — x — y\n\n- b — x — y\nc — x — y', { consejo: 'CAMBIA', faltas: 3 }],
    ['CONSEJO: SIGUE\nFALTA: ninguna\nNO REVISADO: nada', { consejo: 'SIGUE', faltas: 0 }],
    ['me quedé sin turnos', { consejo: 'sin consejo', faltas: 0 }],
  ]
  for (const [texto, esperado] of casos) {
    const dir = temporal('consejo')
    subagente(path.join(dir, 's', 'subagents'), 'a1', 'impl-n:qcc-asesor', '2026-11-14T01:01:00Z', 'Leo el pedido.', texto)
    const r = consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
    assert.deepEqual(r.asesor, esperado, texto)
    assert.equal(r.hallazgos, undefined)
  }
})

test('consumoDe lee los hallazgos de la primera línea CONTEOS del último verificador que la trae', () => {
  const dir = temporal('hallazgos')
  const sub = path.join(dir, 's', 'subagents')
  const consumo = () => consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  subagente(sub, 'v1', 'auditar-n:qcc-verificador', '2026-11-14T01:01:00Z', 'CONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados')
  // El informe puede citar otra línea CONTEOS dentro de un hallazgo.
  subagente(sub, 'v2', 'auditar-n:qcc-verificador', '2026-11-14T01:02:00Z', 'CONTEOS: 7 confirmados · 4 sin confirmar · 17 descartados\n## Confirmados\nCONTEOS: 7 confirmados · 1 sin confirmar · 6 descartados')
  subagente(sub, 'v3', 'auditar-n:qcc-verificador', '2026-11-14T01:03:00Z', 'sin turnos')
  assert.deepEqual(consumo().hallazgos, { confirmados: 7, sinConfirmar: 4, descartados: 17 })
  assert.equal(consumo().asesor, undefined)
})

test('consumoDe no lee los subagentes sin cambios desde el inicio', () => {
  const dir = temporal('consumo-mtime')
  const sub = path.join(dir, 's', 'subagents')
  subagente(sub, 'viejo', 'impl-n:qcc-explorador', '2026-11-14T00:30:00Z', 'ARCHIVOS')
  subagente(sub, 'nuevo', 'impl-n:qcc-explorador', '2026-11-14T01:30:00Z', 'ARCHIVOS')
  const viejo = path.join(sub, 'agent-viejo.jsonl')
  fs.utimesSync(viejo, new Date('2026-11-14T00:31:00Z'), new Date('2026-11-14T00:31:00Z'))
  const leer = mock.method(fs, 'readFileSync')
  try {
    assert.equal(consumoDe(path.join(dir, 's.jsonl'), '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z').roles.explorador.agentes, 1)
    const leidos = leer.mock.calls.map((c) => c.arguments[0])
    assert.ok(leidos.includes(path.join(sub, 'agent-nuevo.jsonl')))
    assert.equal(leidos.includes(viejo), false)
  } finally {
    leer.mock.restore()
  }
})

test('consumoDe anota el modo opencode de /impl-o:o, escrito o lanzado con Skill', () => {
  const dir = temporal('consumo-opencode')
  const escrito = path.join(dir, 'a.jsonl')
  fs.writeFileSync(escrito, JSON.stringify({ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  const skill = path.join(dir, 'b.jsonl')
  fs.writeFileSync(skill, JSON.stringify({ type: 'assistant', timestamp: '2026-11-14T01:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: '/impl-o:o', args: 'aplica plan.md' } }], usage: { output_tokens: 1 } } }))
  for (const sesion of [escrito, skill]) {
    const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    assert.equal(r.pedido, 'aplica plan.md')
    assert.equal(r.modo, 'opencode')
  }
})

test('consumoDe suma la espera de AskUserQuestion y los comandos colgados', () => {
  const dir = temporal('consumo-espera')
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  const sesion = path.join(dir, 's.jsonl')
  fs.writeFileSync(sesion, lineas([
    { type: 'assistant', timestamp: '2026-11-14T01:01:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} }], usage: { input_tokens: 1, output_tokens: 2 } } },
    { type: 'user', timestamp: '2026-11-14T01:03:00Z', message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'respuesta' }] } },
    { type: 'user', timestamp: '2026-11-14T01:05:00Z', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Command did not complete within its 60s timeout' }] } },
  ]))
  const r = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(r.espera, 2)
  assert.equal(r.colgado, 1)
  const vacio = path.join(dir, 'v.jsonl')
  fs.writeFileSync(vacio, lineas([{ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: 'hola' } }]))
  const s = consumoDe(vacio, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(s.espera, 0)
  assert.equal(s.colgado, 0)
})

test('las cuatro entradas de qcc-flujos en el marketplace llevan la misma version', () => {
  assert.deepEqual(IMPL.map((p) => p.name), ['auditar-n', 'auditar-o', 'impl-n', 'impl-o'])
  assert.match(IMPL[0].version, /^\d+\.\d+\.\d+$/)
  for (const p of IMPL) assert.equal(p.version, IMPL[0].version, p.name)
})

test('cada entrada de qcc-flujos registra su skill y los agentes que esa skill lanza', () => {
  const raiz = new URL('../', import.meta.url)
  for (const p of IMPL) {
    assert.equal(p.skills.length, 1, p.name)
    const skill = fs.readFileSync(new URL(`${p.skills[0]}/SKILL.md`, raiz), 'utf8')
    const lanzados = new Set([...skill.matchAll(new RegExp(`${p.name}:(qcc-[a-z-]+)`, 'g'))].map((m) => m[1]))
    const registrados = p.agents.map((a) => fs.readFileSync(new URL(a, raiz), 'utf8').match(/^name: (.+)$/m)[1])
    assert.deepEqual([...lanzados].sort(), registrados.sort(), p.name)
  }
  const [normal, opencode] = ['auditar-n', 'auditar-o'].map((n) => IMPL.find((p) => p.name === n).agents.map((a) => path.basename(a, '.md')))
  assert.deepEqual(opencode, normal.filter((a) => a !== 'qcc-inspector'))
})

test('consumoDe no abre corrida con /impl:n ni con un comando cruzado', () => {
  const sesion = path.join(temporal('consumo-ajeno'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl:n</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:o</command-name>\n<command-args>cruzado</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-x:x</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'impl:o', args: 'viejo' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
})

test('consumoDe lee el pedido y el modo cuando la sesión lanza la skill con Skill', () => {
  const sesion = path.join(temporal('consumo-skill'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: 'texto pegado… /impl-n:n aplica 1 y 2' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'impl-n:n', args: ' aplica 1 y 2 ' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, 'aplica 1 y 2')
  assert.equal(r.modo, 'normal')
})

test('consumoDe y pedidoDe ignoran un Skill cuyo nombre no es texto', () => {
  const carpeta = temporal('skill-no-texto')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-skill', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-skill.json'), JSON.stringify({ t, cwd }))
    const transcript = path.join(proyecto, 'sesion-skill.jsonl')
    const bloques = [
      { type: 'tool_use', name: 'Skill', input: { skill: ['impl-n:n'] } },
      { type: 'tool_use', name: 'Skill', input: { skill: 7 } },
      { type: 'tool_use', name: 'Skill', input: { skill: null } },
      { type: 'tool_use', name: 'Skill' },
    ]
    fs.writeFileSync(transcript, [
      { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } },
      { type: 'assistant', timestamp: '2026-11-14T01:00:30Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { output_tokens: 1 }, content: bloques } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    const r = consumoDe(transcript, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    assert.equal(r.pedido, '-p arregla el login')
    assert.equal(r.modo, 'normal')
    assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 1 } })
    assert.equal(pedidoDe(), 'arregla el login')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('pedidoDe lee del transcript el pedido de la corrida en curso, sin el -p inicial', () => {
  const carpeta = temporal('pedido')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-p', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    assert.equal(pedidoDe(), '')
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-p.json'), JSON.stringify({ t, cwd }))
    assert.equal(pedidoDe(), '')
    const comando = (cuando, skill, args) => ({ type: 'user', timestamp: cuando, message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
    const transcript = (...eventos) => fs.writeFileSync(path.join(proyecto, 'sesion-p.jsonl'), eventos.map((e) => JSON.stringify(e)).join('\n'))
    transcript(comando('2026-11-14T00:00:00Z', 'impl-n:n', 'el de antes'), comando(t, 'impl-o:o', ' -p cambia a.mjs:\n- el caso vacío\n'), comando('2026-11-14T01:30:00Z', 'impl-o:o', 'el de después'))
    assert.equal(pedidoDe(), 'cambia a.mjs:\n- el caso vacío')
    transcript(comando(t, 'impl-o:o', '-preparar el login'))
    assert.equal(pedidoDe(), '-preparar el login')
    transcript(comando(t, 'impl-o:o', '-p'))
    assert.equal(pedidoDe(), '')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('consumoDe reconoce /auditar-n:n, escrito o lanzado con Skill, y anota su flujo', () => {
  const dir = temporal('consumo-auditar')
  const sesion = path.join(dir, 's.jsonl')
  const escrito = (skill, args) => ({ type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
  const skill = (nombre, args) => ({ type: 'assistant', timestamp: '2026-11-14T01:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: nombre, args } }], usage: { output_tokens: 1 } } })
  const correr = (...eventos) => {
    fs.writeFileSync(sesion, eventos.map((e) => JSON.stringify(e)).join('\n'))
    return consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  }
  const normal = correr(escrito('auditar-n:n', 'revisa X'))
  assert.equal(normal.modo, 'normal')
  assert.equal(normal.pedido, 'revisa X')
  assert.equal(normal.flujo, 'auditar')
  const sinTexto = correr(escrito('auditar-n:n', '-p'))
  assert.equal(sinTexto.modo, 'normal')
  assert.equal(sinTexto.pedido, 'todo el repo')
  assert.equal(sinTexto.flujo, 'auditar')
  const lanzado = correr(skill('auditar-n:n', 'revisa Y'))
  assert.equal(lanzado.modo, 'normal')
  assert.equal(lanzado.pedido, 'revisa Y')
  assert.equal(lanzado.flujo, 'auditar')
  const impl = correr(escrito('impl-n:n', 'cambia Z'))
  assert.equal(impl.modo, 'normal')
  assert.equal(impl.flujo, 'impl')
})

test('consumoDe reconoce /auditar-o:o, escrito o lanzado con Skill, con modo opencode y el pedido sin sus opciones', () => {
  const sesion = path.join(temporal('consumo-auditar-o'), 's.jsonl')
  const timestamp = '2026-11-14T01:00:00Z'
  const correr = (evento) => {
    fs.writeFileSync(sesion, JSON.stringify({ timestamp, ...evento }))
    const { modo, flujo, pedido } = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
    return { modo, flujo, pedido }
  }
  const escrito = (args, skill = 'auditar-o:o') => correr({ type: 'user', message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
  const fila = (pedido, modo = 'opencode') => ({ modo, flujo: 'auditar', pedido })
  assert.deepEqual(escrito(''), fila('todo el repo'))
  for (const args of ['revisa X', '-p revisa X', '--a-la-vez 24 revisa X', '-p --a-la-vez 24 revisa X', '--a-la-vez 24 -p revisa X']) assert.deepEqual(escrito(args), fila('revisa X'), args)
  assert.deepEqual(escrito('-p --a-la-vez 24'), fila('todo el repo'))
  assert.deepEqual(escrito('revisa --a-la-vez 24 y -p'), fila('revisa --a-la-vez 24 y -p'))
  assert.deepEqual(escrito('-p --a-la-vez 24 revisa X', 'auditar-n:n'), fila('--a-la-vez 24 revisa X', 'normal'))
  assert.deepEqual(correr({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'auditar-o:o', args: 'revisa Y' } }], usage: { output_tokens: 1 } } }), fila('revisa Y'))
})

test('partirInspeccion cuenta las sospechas y da lo no mirado', () => {
  assert.deepEqual(partirInspeccion('Leo.\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\n- b.js:2 · UX — x — y\nNO MIRADO\n- dist/ — generado\n- c.js — no alcanzó'), { sospechas: 2, noMirado: ['dist/ — generado', 'c.js — no alcanzó'] })
  assert.deepEqual(partirInspeccion('SOSPECHAS\n- ninguna\nNO MIRADO\n- nada.'), { sospechas: 0, noMirado: [] })
  assert.deepEqual(partirInspeccion('**SOSPECHAS**: ninguna'), { sospechas: 0, noMirado: [] })
})

test('partirInspeccion no pierde sospechas ni lo no mirado con otro formato de lista', () => {
  for (const [a, b] of [['1. ', '2. '], ['1) ', '2) '], ['  - ', '  - '], ['• ', '• '], ['', '']]) {
    assert.deepEqual(partirInspeccion(`SOSPECHAS\r\n${a}a.js:1 · bug — x — y\r\n${b}b.js:3 · UX — x — y\r\nNO MIRADO\r\n${a}dist/ — generado`), { sospechas: 2, noMirado: ['dist/ — generado'] }, `«${a}»`)
  }
  for (const titulo of ['NO MIRADO: ', '**NO MIRADO:** ', '## NO MIRADO\n\n']) assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\n${titulo}dist/ — generado`), { sospechas: 0, noMirado: ['dist/ — generado'] }, titulo)
  assert.deepEqual(partirInspeccion('SOSPECHAS\n- a.js:1 · bug — x\n  - detalle\nNO MIRADO: nada.'), { sospechas: 1, noMirado: [] })
  assert.deepEqual(partirInspeccion('SOSPECHAS\n'), { sospechas: 0, noMirado: [] })
  const noMirado = (texto) => partirInspeccion(`SOSPECHAS\nninguna\n${texto}`).noMirado
  assert.deepEqual(noMirado('NO MIRADO: src/pagos.js — no alcancé\n- src/c.js — grande'), ['src/pagos.js — no alcancé', 'src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO: src/pagos.js — no alcancé\n  - src/c.js — grande'), ['src/pagos.js — no alcancé · src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO\nsrc/pagos.js\n- src/c.js — grande'), ['src/pagos.js', 'src/c.js — grande'])
  assert.deepEqual(noMirado('NO MIRADO — dist/'), ['dist/'])
  assert.deepEqual(noMirado('NO MIRADO\nnada quedó sin leer'), [])
  assert.deepEqual(noMirado('NO MIRADO\n- ninguna prueba de src/a.js'), ['ninguna prueba de src/a.js'])
})

test('partirInspeccion no cuenta cercas, separadores ni frases que dicen que no hay nada', () => {
  const nada = { sospechas: 0, noMirado: [] }
  for (const texto of ['SOSPECHAS\nninguna\nNO MIRADO\nnada\n```', '```text\nSOSPECHAS\nninguna\nNO MIRADO\nnada\n```', 'SOSPECHAS\nninguna\n\n---\n\nNO MIRADO\nnada', 'SOSPECHAS\nNinguna sospecha en esta área.\n***\nNO MIRADO\n—']) assert.deepEqual(partirInspeccion(texto), nada, texto)
})

test('partirInspeccion descarta de NO MIRADO solo la frase que entera dice que no quedó nada', () => {
  const noMirado = (entrada) => partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- ${entrada}`).noMirado
  for (const vacia of ['nada', 'Nada.', '**nada**', '`nada`', 'ninguna', 'Ninguno', 'nada más', 'nada pendiente', 'nada pendiente de leer', 'no quedó nada', 'No quedó nada sin leer.', 'nada sin leer', 'nada por revisar', 'nada quedó sin leer', 'Nada del área quedó sin leer.', 'nada quedó sin mirar en esta área', 'ninguno de los archivos quedó sin leer', 'ningún archivo quedó sin leer', 'nada (leí todo)', 'nada: todo leído.']) assert.deepEqual(noMirado(vacia), [], vacia)
  for (const real of ['Ninguno de los archivos del área: Read falló', 'Nada del área se pudo leer', 'nada de Dockerfile, no alcancé', 'Nada del área', 'Nada leído', 'Ninguno revisado', 'nada mirado en esta área', 'ningún archivo', 'nada quedó sin leer, salvo Dockerfile', 'nada — leí todo menos Dockerfile', 'nada: todo falló']) assert.deepEqual(noMirado(real), [real], real)
})

test('partirInspeccion suma una cerca de código a su entrada sin contarla ni perder su texto', () => {
  const sospechas = (texto) => partirInspeccion(`SOSPECHAS\n${texto}\nNO MIRADO\nnada`).sospechas
  const a = '- a.js:1 · bug — x — y'
  const b = '- b.js:2 · UX — x — y'
  assert.equal(sospechas(`${a}\n\`\`\`js\nfoo()\n\nbar()\n\`\`\`\n${b}`), 2)
  assert.equal(sospechas(`${a}\r\n\`\`\`\r\nfoo()\r\n\`\`\`\r\n${b}\r`), 2)
  assert.equal(sospechas(`  ${a}\n\`\`\`\nfoo()\n\`\`\`\n  ${b}`), 2, 'lista con sangría')
  assert.equal(sospechas(`${a}\n\`\`\`\`\nfoo()\n\`\`\`js\nbar()\n\`\`\`\n\`\`\`\`\n${b}`), 2, 'cerca de cuatro con otra adentro')
  assert.equal(sospechas(`${a}\n~~~js\nfoo()\n~~~\n${b}`), 2, 'cerca de ~~~')
  assert.equal(sospechas(`${a} \`\`\`js\nfoo()\n\`\`\`\n${b} \`\`\`js\nbar()\n\`\`\``), 2, 'cerca abierta al final de la sospecha')
  assert.equal(sospechas(`${a}\n- \`\`\`js\nfoo()\n\`\`\`\n${b}`), 2, 'cerca tras una viñeta')
  assert.equal(sospechas(`${a} \`\`\`foo()\`\`\`\n${b} \`\`\`bar()\`\`\``), 2, 'código dentro de la línea')
  assert.equal(sospechas(`${a}\n\`\`\`js\nconst RE = /^\`\`\`/\n\`\`\`\n${b}`), 2, 'código que contiene la marca')
  assert.equal(sospechas(`- \`\`\` sin cerrar en a.md:3 · bug — x — y\n${b}`), 2, 'sospecha que empieza con la marca')
  for (const real of ['~~~docs/a.md~~~ — no alcancé', '``` docs/a.md — no alcancé', '``` Dockerfile', '```Dockerfile', '```src/a.js``` — no alcancé']) {
    assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- ${real}\n- dist/`).noMirado, [real, 'dist/'], real)
    assert.deepEqual(partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n- dist/\n- ${real}`).noMirado, ['dist/', real], real)
  }
  assert.equal(sospechas(`${a}\n\`\`\`foo()\`\`\`\n${b}`), 2, 'cerca de una línea')
  assert.equal(sospechas(`\`\`\`\n${a}\n${b}\n\`\`\``), 2, 'la cerca envuelve la lista')
  assert.equal(sospechas(`${a}\n\`\`\`\n${b}\n\`\`\``), 2, 'la cerca trae otra sospecha')
  assert.equal(sospechas(`${a}\n\`\`\`js\n${b}`), 2, 'cerca sin cerrar')
  assert.equal(sospechas(`${a}\n\`\`\`\n${b}\n\`\`\`js\nfoo()\n\`\`\``), 2, 'cerca sin cerrar y otra cerrada')
  assert.deepEqual(partirInspeccion('SOSPECHAS\nninguna\nNO MIRADO\n- src/a.js — Read falló:\n```\n- EACCES\n}\n```\n- dist/ — generado').noMirado, ['src/a.js — Read falló: · - EACCES · }', 'dist/ — generado'])
})

test('consumoDe no abre corrida con /auditar-d:d ni un comando cruzado de auditar', () => {
  const sesion = path.join(temporal('consumo-auditar-ajeno'), 's.jsonl')
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(sesion, [
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-d:d</command-name>\n<command-args>viejo</command-args>' } },
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-n:o</command-name>\n<command-args>cruzado</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'auditar-o:n', args: 'cruzado' } }], usage: { output_tokens: 1 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
  assert.equal(r.flujo, 'impl')
})

test('pedidoDe devuelve todo el repo en auditar sin texto y deja vacío impl', () => {
  const carpeta = temporal('pedido-auditar')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-a.json'), JSON.stringify({ t, cwd }))
    const comando = (skill, args) => ({ type: 'user', timestamp: t, message: { content: `<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>` } })
    const transcript = (...eventos) => fs.writeFileSync(path.join(proyecto, 'sesion-a.jsonl'), eventos.map((e) => JSON.stringify(e)).join('\n'))
    transcript(comando('auditar-n:n', ''))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('auditar-n:n', '-p'))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('auditar-n:n', '-p revisa X'))
    assert.equal(pedidoDe(), 'revisa X')
    transcript(comando('auditar-n:n', '  '))
    assert.equal(pedidoDe(), 'todo el repo')
    transcript(comando('impl-n:n', ''))
    assert.equal(pedidoDe(), '')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--inicio imprime lo que la skill usa y --fin anota la corrida y borra la lectura', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, '.claude'))
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
  const carpeta = temporal('e2e')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(path.join(proyecto, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const huerfana = path.join(tmp, 'cortada.json')
  fs.writeFileSync(huerfana, '{}')
  const dosDias = (Date.now() - 2 * 86_400_000) / 1000
  fs.utimesSync(huerfana, dosDias, dosDias)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const salida = correr('--inicio').split('\n')
  assert.equal(salida[0], 'LÍMITES: 5h 20 % · sem 5 %')
  assert.match(salida[1], /^BASE: [0-9a-f]{40}$/)
  assert.ok(salida.includes('- ./ — 3 (3 archivos)'), salida.join('\n'))
  assert.ok(salida.includes('- test: `node --test`'))
  assert.ok(salida.includes('REGLAS: ninguna'))
  assert.equal(salida.at(-1), `MEMORIA: ${path.join(proyecto, 'memory', 'MEMORY.md')}`)
  assert.equal(fs.existsSync(huerfana), false)
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-1.jsonl'), [
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p cambia algo</command-args>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 9 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  assert.equal(correr('--fin', '--resultado', 'COMPLETO'), 'LÍMITES: 5h +4 % · sem +0 %')
  assert.deepEqual(fs.readdirSync(tmp), [])
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.version, IMPL[0].version)
  assert.ok(fila.minutos >= 0 && fila.minutos < 1, String(fila.minutos))
  assert.equal(fila.pedido, '-p cambia algo')
  assert.equal(fila.modo, 'normal')
  assert.equal(fila.esfuerzo, 'high')
  assert.equal(fila.resultado, 'COMPLETO')
  assert.equal(fila.limites, '5h +4 % · sem +0 %')
  assert.ok(fila.edad.inicio >= 0 && fila.edad.inicio < 60 && fila.edad.fin >= 0 && fila.edad.fin < 60, JSON.stringify(fila.edad))
  assert.deepEqual(fila.roles.sesion.tokens, { entrada: 1, leidos: 0, escritos: 0, salida: 9 })
  assert.deepEqual(fila.roles.sesion.modelos, { 'claude-opus-5-5': 1 })
  assert.equal(fila.roles.opencode, undefined)
  assert.equal('fallas' in fila, false)
  assert.equal(correr('--fin'), 'LÍMITES: 5h s/d · sem s/d (sin lectura inicial)')
  const ultima = () => JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').at(-1))
  // Por stdin: como argumento, Git Bash reescribe como ruta lo que empieza con `/` o trae `=/`.
  const conFallas = (input, ...args) => spawnSync(process.execPath, [SCRIPT, '--fin', ...args, '--fallas'], { cwd: dir, env, encoding: 'utf8', input })
  correr('--inicio')
  conFallas('/commit no existe: usé $HOME "x"\n- ruta=/c/foo no está, \'corrí\' --arbol de más\n', '--resultado', 'DETENIDO')
  assert.equal(ultima().resultado, 'DETENIDO')
  assert.equal(ultima().fallas, '/commit no existe: usé $HOME "x" · ruta=/c/foo no está, \'corrí\' --arbol de más')
  for (const vacia of ['ninguna\n', '']) {
    correr('--inicio')
    conFallas(vacia)
    assert.equal(ultima().resultado, 's/d')
    assert.equal('fallas' in ultima(), false)
  }
})

/** Un repo y los temporales de una corrida `--inicio`/`--fin` aislados; `correr` devuelve stdout sin recortar. */
function corridaAislada(nombre) {
  const dir = repo()
  const carpeta = temporal(nombre)
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const config = path.join(carpeta, 'config')
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(config)
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout
  return { snapshot, registros, correr }
}

test('--fin explica el motivo cuando no hay snapshot en ninguna de las dos lecturas', () => {
  const { registros, correr } = corridaAislada('e2e-sin-snapshot')
  correr('--inicio')
  const salida = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(salida.trimEnd(), 'LÍMITES: 5h s/d · sem s/d (sin snapshot del panel)')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.limites, '5h s/d · sem s/d')
})

test('--fin explica el motivo de la lectura inicial cuando el snapshot llega antes del cierre', () => {
  const { snapshot, correr } = corridaAislada('e2e-snapshot-tarde')
  const inicio = correr('--inicio')
  assert.equal(inicio.split(/\r?\n/)[0], 'LÍMITES: s/d (sin snapshot del panel)')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h s/d · sem s/d (al empezar, sin snapshot del panel)')
})

test('--fin no agrega motivo si las dos ventanas se reiniciaron con dato en las dos lecturas', () => {
  const { snapshot, correr } = corridaAislada('e2e-reiniciadas')
  const reset = new Date(Date.now() - 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h s/d · sem s/d')
})

test('--fin con snapshot viejo al empezar y fresco al cerrar marca ≈+ y no lleva motivo', () => {
  const { snapshot, correr } = corridaAislada('e2e-viejo-fresco')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  const viejo = new Date(Date.now() - 20 * 60_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(viejo, 20, 5, reset, reset)))
  correr('--inicio')
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 7, reset, reset)))
  assert.equal(correr('--fin').trimEnd(), 'LÍMITES: 5h ≈+4 % · sem ≈+2 %')
})

test('prefijoOpencode usa el id de la sesión y sin-sesion si falta o trae otros caracteres', () => {
  const tmp = temporal('prefijo')
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  process.env.QCC_IMPL_TMP = tmp
  try {
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion_1-a'
    assert.equal(prefijoOpencode(), path.join(tmp, 'sesion_1-a.opencode-'))
    for (const id of ['../fuera', 'a/b', 'a\\b', 'con espacio', '']) {
      process.env.CLAUDE_CODE_SESSION_ID = id
      assert.equal(prefijoOpencode(), path.join(tmp, 'sin-sesion.opencode-'), JSON.stringify(id))
    }
    delete process.env.CLAUDE_CODE_SESSION_ID
    assert.equal(prefijoOpencode(), path.join(tmp, 'sin-sesion.opencode-'))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--inicio y --fin con un id de sesión que es una ruta no escriben ni borran fuera del temporal', () => {
  const dir = repo()
  const carpeta = temporal('sesion-ruta')
  const tmp = path.join(carpeta, 'tmp')
  const config = path.join(carpeta, 'config')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(tmp)
  fs.mkdirSync(config)
  fs.mkdirSync(registros)
  const ajeno = path.join(carpeta, 'fuera.json')
  fs.writeFileSync(ajeno, 'ajeno')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'no-existe.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: '../fuera', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  const inicio = correr('--inicio')
  assert.equal(inicio.status, 0, inicio.stderr)
  const estado = path.join(tmp, 'sin-sesion.json')
  assert.equal(fs.existsSync(estado), true)
  assert.equal(fs.readFileSync(ajeno, 'utf8'), 'ajeno')
  const fin = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(fin.status, 0, fin.stderr)
  assert.equal(fs.existsSync(estado), false)
  assert.equal(fs.readFileSync(ajeno, 'utf8'), 'ajeno')
  const filas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(filas.length, 1)
})

test('pedidoDe halla el transcript en otra carpeta de projects cuando el cwd no la tiene', () => {
  const carpeta = temporal('pedido-otra-carpeta')
  const cwd = path.join(carpeta, 'repo', 'sub')
  const config = path.join(carpeta, 'config')
  const otra = path.join(config, 'projects', 'A')
  fs.mkdirSync(otra, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-otra', CLAUDE_CONFIG_DIR: config })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-otra.json'), JSON.stringify({ t, cwd }))
    fs.writeFileSync(path.join(otra, 'sesion-otra.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>arregla X</command-args>' } }))
    assert.equal(pedidoDe(), 'arregla X')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--inicio desde una subcarpeta y --fin leen el transcript y los subagentes en otra carpeta de projects', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('e2e-otra-carpeta')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-sub', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const salida = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
  assert.ok(salida.split('\n').some((l) => /^BASE: [0-9a-f]{40}$/.test(l)), salida)
  // El MAPA es el del repo entero (`a.txt` y `suelto.txt`, en la raíz), no el de la subcarpeta.
  const deRaiz = mapaDe(dir, arbolActual(dir))
  assert.match(deRaiz[0], /^MAPA: 2 líneas/)
  assert.ok(salida.includes(`\n${deRaiz.join('\n')}\n`), salida)
  const t = new Date().toISOString()
  const uso = (id, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(path.join(proyecto, 'sesion-sub.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>arregla X</command-args>' } },
    uso('m1', 9),
  ]))
  const subagents = path.join(proyecto, 'sesion-sub', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-e1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-explorador' }))
  fs.writeFileSync(path.join(subagents, 'agent-e1.jsonl'), lineas([uso('e1-1', 3, { content: [{ type: 'text', text: 'ARCHIVOS' }] })]))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
  assert.equal(fin, 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.sesion, path.join(proyecto, 'sesion-sub.jsonl'))
  assert.equal(fila.pedido, 'arregla X')
  assert.ok(fila.roles.sesion.tokens.salida > 0)
  assert.equal(fila.roles.explorador.agentes, 1)
})

test('--fin no pierde la fila con bloques nulos ni un agentType que no es texto', () => {
  const dir = repo()
  const carpeta = temporal('fin-raro')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-rara', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  const t = new Date().toISOString()
  const uso = (id, salida, extra = {}) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: salida }, ...extra } })
  const lineas = (eventos) => eventos.map((e) => JSON.stringify(e)).join('\n') + '\n'
  fs.writeFileSync(path.join(proyecto, 'sesion-rara.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p algo raro</command-args>' } },
    uso('m1', 9, { content: [null, { type: 'text', text: 7 }] }),
  ]))
  const subagents = path.join(proyecto, 'sesion-rara', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-t1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-trabajador' }))
  fs.writeFileSync(path.join(subagents, 'agent-t1.jsonl'), lineas([
    { type: 'user', timestamp: t, message: { content: [null, { type: 'text', text: 'FRENTE: 1' }] } },
    uso('t1-1', 3, { content: [{ type: 'text', text: 'ESTADO: HECHO' }] }),
  ]))
  fs.writeFileSync(path.join(subagents, 'agent-r1.meta.json'), JSON.stringify({ agentType: 'impl-n:qcc-revisor' }))
  fs.writeFileSync(path.join(subagents, 'agent-r1.jsonl'), lineas([
    uso('r1-1', 4, { content: [null, { type: 'text', text: 'VEREDICTO: APROBADO' }] }),
  ]))
  fs.writeFileSync(path.join(subagents, 'agent-x1.meta.json'), JSON.stringify({ agentType: 7 }))
  fs.writeFileSync(path.join(subagents, 'agent-x1.jsonl'), lineas([uso('x1-1', 1)]))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  assert.equal(fin.includes('REGISTRO: no'), false, fin)
  const filas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(filas.length, 1)
  const fila = JSON.parse(filas[0])
  assert.deepEqual(fila.veredictos, ['APROBADO'])
  assert.equal(fila.roles.otros.agentes, 1)
  assert.equal(fila.roles.trabajador.agentes, 1)
  assert.equal(fila.roles.revisor.agentes, 1)
})

test('carpetaDeSesion devuelve la del cwd si no hay transcript en otra carpeta y la fila sale s/d', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('e2e-sin-transcript')
  const config = path.join(carpeta, 'config')
  fs.mkdirSync(path.join(config, 'projects', 'A'), { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-nada', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: sub, env, encoding: 'utf8' })
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-nada' })
  try {
    assert.equal(carpetaDeSesion(sub, 'sesion-nada'), path.join(config, 'projects', path.resolve(sub).replace(/[^a-zA-Z0-9]/g, '-')))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: sub, env, encoding: 'utf8' })
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.modo, 's/d')
  assert.equal(fila.pedido, '')
})

test('memoriaDe con memoria propia del cwd gana la del cwd sobre la de otra carpeta de projects', () => {
  const carpeta = temporal('memoria-otra-carpeta-propia')
  const config = path.join(carpeta, 'config')
  const cwd = path.join(carpeta, 'repo')
  const propia = path.join(config, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  const otra = path.join(config, 'projects', 'A')
  for (const p of [propia, otra]) {
    fs.mkdirSync(path.join(p, 'memory'), { recursive: true })
    fs.writeFileSync(path.join(p, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  }
  fs.writeFileSync(path.join(otra, 'sesion-m.jsonl'), '')
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-m' })
  try {
    assert.equal(memoriaDe(cwd), path.join(propia, 'memory', 'MEMORY.md'))
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('memoriaDe sin memoria del cwd halla la de otra carpeta de projects con transcript y cwd de subcarpeta', () => {
  const carpeta = temporal('memoria-otra-carpeta')
  const config = path.join(carpeta, 'config')
  const otra = path.join(config, 'projects', 'A')
  fs.mkdirSync(path.join(otra, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(otra, 'sesion-m.jsonl'), '')
  const memoria = path.join(otra, 'memory', 'MEMORY.md')
  fs.writeFileSync(memoria, '- [x](x.md)\n')
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: 'sesion-m' })
  try {
    const cwd = path.join(carpeta, 'repo', 'sub')
    assert.equal(memoriaDe(cwd), memoria)
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('--fin conserva la lectura y el estado de opencode si falla el registro y los borra tras anotar', () => {
  const dir = repo()
  const carpeta = temporal('e2e-orden')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const noCarpeta = path.join(carpeta, 'no-carpeta')
  fs.writeFileSync(noCarpeta, 'x\n')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-orden', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: noCarpeta }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const inicio = path.join(tmp, 'sesion-orden.json')
  const estado = path.join(tmp, 'sesion-orden.opencode-1.json')
  fs.writeFileSync(estado, JSON.stringify({ rol: 'frente', agentes: 1, pedidos: 2, tokens: { entrada: 10, leidos: 0, escritos: 0, salida: 20 }, costo: 0.01 }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const fallido = correr('--fin', '--resultado', 'COMPLETO')
  assert.match(fallido, /REGISTRO: no \(/)
  assert.equal(fs.existsSync(inicio), true)
  assert.equal(fs.existsSync(estado), true)
  env.FLUJOS_REGISTROS = registros
  assert.equal(correr('--fin', '--resultado', 'COMPLETO'), 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.roles.opencode.pedidos, 2)
  assert.deepEqual(fila.roles.opencode.tokens, { entrada: 10, leidos: 0, escritos: 0, salida: 20 })
  assert.equal(fs.existsSync(inicio), false)
  assert.equal(fs.existsSync(estado), false)
})

test('--fin sin lectura inicial o ilegible borra la lectura y el estado de opencode', () => {
  const dir = repo()
  const carpeta = temporal('e2e-sin-inicio')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_EFFORT: 'high', FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const estado = path.join(tmp, 's1.opencode-1.json')
  const pedido = path.join(tmp, 's1.opencode-pedido.txt')
  const lecturaInicial = path.join(tmp, 's1.json')
  fs.mkdirSync(path.join(tmp, 's1.opencode-0.json'))
  for (const inicial of [null, '{', '{}', '7', 'null', '{"cwd":"x","t":"ayer"}']) {
    if (inicial) fs.writeFileSync(lecturaInicial, inicial)
    else fs.rmSync(lecturaInicial, { force: true })
    fs.writeFileSync(estado, '{}')
    fs.writeFileSync(pedido, 'pedido\n')
    assert.equal(correr('--fin'), 'LÍMITES: 5h s/d · sem s/d (sin lectura inicial)')
    assert.equal(fs.existsSync(lecturaInicial), false)
    assert.equal(fs.existsSync(estado), false)
    assert.equal(fs.existsSync(pedido), false)
  }
})

test('--fin no marca REGISTRO: no si falla un borrado tras anotar la fila', () => {
  const dir = repo()
  const carpeta = temporal('e2e-borrado')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  // Un directorio con el nombre del estado hace fallar `rmSync` sin `recursive`.
  fs.mkdirSync(path.join(tmp, 's1.opencode-1.json'))
  fs.writeFileSync(path.join(tmp, 's1.opencode-2.json'), JSON.stringify({ rol: 'frente', agentes: 1, pedidos: 2, tokens: { entrada: 10, leidos: 0, escritos: 0, salida: 20 }, costo: 0.01 }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  const salida = correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(salida, 'LÍMITES: 5h +4 % · sem +0 %')
  assert.doesNotMatch(salida, /REGISTRO: no/)
  const lineas = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lineas.length, 1)
  assert.equal(fs.existsSync(path.join(tmp, 's1.json')), false)
  assert.equal(fs.existsSync(path.join(tmp, 's1.opencode-2.json')), false)
})

test('--inicio borra los archivos viejos aunque una carpeta vieja falle', () => {
  const dir = repo()
  const carpeta = temporal('e2e-viejas')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-viejas', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const vieja = path.join(tmp, 'a-carpeta')
  const archivo = path.join(tmp, 'z.json')
  fs.mkdirSync(vieja)
  fs.writeFileSync(archivo, '{}')
  const dosDias = (Date.now() - 2 * 86_400_000) / 1000
  fs.utimesSync(vieja, dosDias, dosDias)
  fs.utimesSync(archivo, dosDias, dosDias)
  const salida = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^LÍMITES: /)
  assert.equal(fs.existsSync(archivo), false)
  assert.equal(fs.existsSync(vieja), true)
})

test('--inicio borra las copias viejas del índice en el temporal y respeta las recientes y las ajenas', () => {
  const dir = repo()
  const carpeta = temporal('e2e-indice')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const sistema = temporal('e2e-indice-sistema')
  const env = { ...process.env, TEMP: sistema, TMP: sistema, TMPDIR: sistema, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-indice', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const dosDias = (Date.now() - 2 * 86_400_000) / 1000
  for (const nombre of ['qcc-impl-indice-1-1', 'qcc-impl-indice-1-1.lock', 'otro-archivo']) {
    const ruta = path.join(sistema, nombre)
    fs.writeFileSync(ruta, '')
    fs.utimesSync(ruta, dosDias, dosDias)
  }
  fs.writeFileSync(path.join(sistema, 'qcc-impl-indice-2-2'), '')
  const primera = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(primera.status, 0)
  assert.deepEqual(fs.readdirSync(sistema).sort(), ['otro-archivo', 'qcc-impl-indice-2-2'])
  const copia = path.join(sistema, `qcc-impl-indice-3-${Date.now()}`)
  for (const ruta of [copia, `${copia}.lock`]) {
    fs.writeFileSync(ruta, '')
    fs.utimesSync(ruta, dosDias, dosDias)
  }
  const segunda = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(segunda.status, 0)
  assert.equal(fs.existsSync(copia), true)
  assert.equal(fs.existsSync(`${copia}.lock`), true)
})

test('--inicio borra los estados de opencode aunque una carpeta con el nombre de uno falle', () => {
  const dir = repo()
  const carpeta = temporal('e2e-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 's2', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const estado = path.join(tmp, 's2.opencode-2.json')
  fs.mkdirSync(path.join(tmp, 's2.opencode-1.json'))
  fs.writeFileSync(estado, JSON.stringify({ rol: 'frente', agentes: 1, pedidos: 2, tokens: { entrada: 10, leidos: 0, escritos: 0, salida: 20 }, costo: 0.01 }))
  const salida = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^LÍMITES: /)
  assert.equal(fs.existsSync(estado), false)
})

test('--fin de una corrida de auditar anota la fila en registros/auditar.jsonl y no en impl.jsonl', () => {
  const dir = repo()
  fs.mkdirSync(path.join(dir, '.claude'))
  fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
  const carpeta = temporal('e2e-auditar')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(path.join(proyecto, 'memory'), { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-auditar', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-auditar.jsonl'), [
    { type: 'user', timestamp: t, message: { content: '<command-name>/auditar-n:n</command-name>' } },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 9 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  correr('--fin', '--resultado', 'COMPLETO')
  assert.equal(fs.existsSync(path.join(registros, 'impl.jsonl')), false)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'auditar.jsonl'), 'utf8'))
  assert.equal(fila.pedido, 'todo el repo')
  assert.equal(fila.modo, 'normal')
  assert.deepEqual(fila.roles.sesion.modelos, { 'claude-opus-5-5': 1 })
})

test('--fin anota la fila en su propia línea aunque el registro termine en una línea truncada', () => {
  for (const [flujo, comando, archivo] of [
    ['impl', '<command-name>/impl-n:n</command-name>\n<command-args>-p cambia algo</command-args>', 'impl.jsonl'],
    ['auditar', '<command-name>/auditar-n:n</command-name>', 'auditar.jsonl'],
  ]) {
    const dir = repo()
    fs.mkdirSync(path.join(dir, '.claude'))
    fs.writeFileSync(path.join(dir, '.claude', 'qcc-implementador.json'), JSON.stringify({ verificar: [{ nombre: 'test', cmd: 'node --test' }] }))
    const carpeta = temporal(`e2e-fin-truncado-${flujo}`)
    const config = path.join(carpeta, 'config')
    const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
    fs.mkdirSync(path.join(proyecto, 'memory'), { recursive: true })
    fs.writeFileSync(path.join(proyecto, 'memory', 'MEMORY.md'), '- [x](x.md)\n')
    const snapshot = path.join(carpeta, 'qcc-limites.json')
    const registros = path.join(carpeta, 'registros')
    const tmp = path.join(carpeta, 'tmp')
    fs.mkdirSync(registros, { recursive: true })
    fs.mkdirSync(tmp)
    fs.writeFileSync(path.join(registros, archivo), '{"v":1,"sana":true}\n{"v":1,"t":"2026')
    const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-1', CLAUDE_EFFORT: 'high', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
    const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
    const reset = new Date(Date.now() + 3_600_000).toISOString()
    fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
    correr('--inicio')
    const t = new Date().toISOString()
    fs.writeFileSync(path.join(proyecto, 'sesion-1.jsonl'), [
      { type: 'user', timestamp: t, message: { content: comando } },
      { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 9 } } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
    correr('--fin', '--resultado', 'COMPLETO')
    const lineas = fs.readFileSync(path.join(registros, archivo), 'utf8').trimEnd().split('\n')
    assert.equal(lineas[0], '{"v":1,"sana":true}')
    assert.equal(lineas[1], '{"v":1,"t":"2026')
    assert.equal(JSON.parse(lineas.at(-1)).resultado, 'COMPLETO')
  }
})

test('--informe imprime la ruta del informe de auditar junto a los registros y no crea nada', () => {
  const dir = repo()
  const sub = path.join(dir, 'sub')
  fs.mkdirSync(sub)
  const carpeta = temporal('informe')
  const informeDe = (sesion) => {
    const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros'), CLAUDE_CODE_SESSION_ID: sesion }
    const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd: sub, env, encoding: 'utf8' }).stdout.trim()
    assert.match(salida, /^INFORME: /)
    return salida.slice('INFORME: '.length)
  }
  const ruta = informeDe('0a1b2c3d-4e5f-6789')
  assert.equal(path.isAbsolute(ruta), true)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', path.basename(dir)))
  // La sesión en el nombre separa dos auditorías del mismo minuto.
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}_0a1b2c3d\.md$/)
  assert.match(path.basename(informeDe('9f8e7d6c-4e5f-6789')), /^\d{4}-\d{2}-\d{2}_\d{4}_9f8e7d6c\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
})

test('--informe usa el nombre de la carpeta actual fuera de un repo git', () => {
  const carpeta = temporal('informe-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const env = { ...process.env, FLUJOS_REGISTROS: path.join(carpeta, 'registros'), GIT_CEILING_DIRECTORIES: carpeta, CLAUDE_CODE_SESSION_ID: '' }
  const salida = spawnSync(process.execPath, [SCRIPT, '--informe'], { cwd, env, encoding: 'utf8' }).stdout.trim()
  assert.match(salida, /^INFORME: /)
  const ruta = salida.slice('INFORME: '.length)
  assert.equal(path.dirname(ruta), path.join(carpeta, 'auditorias', 'suelta'))
  assert.match(path.basename(ruta), /^\d{4}-\d{2}-\d{2}_\d{4}_sin-sesi\.md$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
})

/**
 * Una corrida de /auditar-n:n (o de `plugin`) empezada en un repo temporal: `correr` lanza `corrida.mjs` y `agente` suma un
 * subagente.
 */
function auditoria(nombre, args = '-p los permisos', plugin = 'auditar-n') {
  const dir = repo()
  const carpeta = temporal(nombre)
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (opciones, input = '') => spawnSync(process.execPath, [SCRIPT, ...opciones], { cwd: dir, env, encoding: 'utf8', input }).stdout.trim()
  const sub = path.join(proyecto, 'sesion-a', 'subagents')
  const agente = (id, rol, ...textos) => subagente(sub, id, `${plugin}:qcc-${rol}`, new Date().toISOString(), ...textos)
  subagente(sub, 'previo', 'auditar-n:qcc-inspector', '2026-11-14T01:00:00Z', 'SOSPECHAS\n- previa.js:1 · bug — x — y')
  const iniciar = () => {
    correr(['--inicio'])
    fs.writeFileSync(path.join(proyecto, 'sesion-a.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: `<command-name>/${plugin}:${plugin.at(-1)}</command-name>\n<command-args>${args}</command-args>` } }))
  }
  return { dir, carpeta, tmp, iniciar, correr, agente }
}

test('--sospechas junta los bloques de los inspectores de la corrida y --fin borra el archivo', () => {
  const { carpeta, tmp, iniciar, correr, agente } = auditoria('sospechas')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  assert.match(correr(['--sospechas']), /^SOSPECHAS EN: s\/d /)
  iniciar()
  agente('i1', 'inspector', 'Leo el área.', 'SOSPECHAS\n- a.js:1 · bug — dice NO MIRADO y SOSPECHAS — <b>\nNO MIRADO\n- b.js — generado')
  agente('i2', 'inspector', 'Mejoras confirmadas, sin el bloque')
  agente('i3', 'inspector', '**SOSPECHAS**\n- c.js:3 · UX — x — y\n\nNO MIRADO: nada')
  agente('v1', 'verificador', 'SOSPECHAS\n- d.js:1 · bug — x — y')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 2 de 3 inspectores`)
  const texto = fs.readFileSync(archivo, 'utf8')
  assert.deepEqual(texto.trim().split('\n\n').sort(), ['**SOSPECHAS**\n- c.js:3 · UX — x — y', 'SOSPECHAS\n- a.js:1 · bug — dice NO MIRADO y SOSPECHAS — <b>'])
  correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  assert.equal(JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8')).roles.inspector.agentes, 3)
})

test('--fin con resultado DETENIDO conserva el archivo de sospechas', () => {
  const { tmp, iniciar, correr, agente } = auditoria('sospechas-detenido')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  iniciar()
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 1 de 1 inspectores`)
  correr(['--fin', '--resultado', 'DETENIDO (verificador sin respuesta)'])
  assert.deepEqual(fs.readdirSync(tmp), ['sesion-a.sospechas.md'])
  assert.equal(fs.readFileSync(archivo, 'utf8').trim(), 'SOSPECHAS\n- a.js:1 · bug — x — y')
})

test('en /auditar-o:o --sospechas junta los inspectores de opencode, --informe escribe y --fin anota modo y tokens', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('auditar-o', '-p --a-la-vez 24 los permisos', 'auditar-o')
  iniciar()
  const estado = (id, datos) => fs.writeFileSync(path.join(tmp, `sesion-a.opencode-${id}.json`), JSON.stringify({ frente: id, rol: 'inspector', sesion: `ses_${id}`, archivos: [], correcciones: 0, pedidos: 2, tokens: { entrada: 10, leidos: 100, escritos: 0, salida: 7 }, costo: 0, avisos: [], ...datos }))
  estado('inspector1', { respuesta: 'Leo.\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\nNO MIRADO\n- b.js — generado' })
  estado('inspector2', {})
  estado('inspector3', { respuesta: 7 })
  estado('explorador1', { rol: 'explorador', respuesta: 'SOSPECHAS\n- z.js:1 · bug — ajena — y' })
  // La cola también deja su estado: no es de ningún agente.
  fs.writeFileSync(path.join(tmp, 'sesion-a.opencode-cola.estado'), JSON.stringify({ pid: 1, hechas: [], fin: {} }))
  agente('f1', 'inspector-flujos', 'SOSPECHAS\n- c.js:3 · riesgo — x — y\nNO MIRADO\n- nada')
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  assert.equal(correr(['--sospechas']), `SOSPECHAS EN: ${archivo}\nBLOQUES: 2 de 4 inspectores`)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'SOSPECHAS\n- c.js:3 · riesgo — x — y\n\nSOSPECHAS\n- a.js:1 · bug — cita NO MIRADO — y\n')
  agente('v1', 'verificador', 'CONTEOS: 1 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. x')
  const salida = correr(['--informe', '--areas'], '- b.js — generado\n')
  assert.match(salida, /^INFORME: [^\n]+$/)
  assert.match(fs.readFileSync(salida.slice('INFORME: '.length), 'utf8'), new RegExp(`^# Auditoría de ${path.basename(dir)} · [^\\n]+\\n\\nPedido: los permisos\\n\\nCONTEOS: 1 [\\s\\S]*\\n## Áreas no miradas\\n- b\\.js — generado\\n$`))
  fs.rmSync(path.join(tmp, 'sesion-a.opencode-explorador1.json'))
  correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8'))
  assert.equal(fila.modo, 'opencode')
  assert.equal(fila.pedido, 'los permisos')
  assert.deepEqual(fila.hallazgos, { confirmados: 1, sinConfirmar: 0, descartados: 1 })
  assert.equal('inspector' in fila.roles, false)
  assert.equal(fila.roles['inspector-flujos'].agentes, 1)
  const inspector = { agentes: 3, pedidos: 6, tokens: { entrada: 30, leidos: 300, escritos: 0, salida: 21 }, costo: 0 }
  assert.deepEqual(fila.roles.opencode, { ...inspector, roles: { inspector } })
})

test('--sospechas tolera un null en el content de un inspector', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('sospechas-rara')
  iniciar()
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  const sub = path.join(carpeta, 'config', 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'), 'sesion-a', 'subagents')
  fs.writeFileSync(path.join(sub, 'agent-i1.jsonl'), JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    message: { id: 'i1-0', model: 'claude-opus-5-6', content: [null, { type: 'text', text: 'SOSPECHAS\n- a.js:1 · bug — x — y' }], usage: { output_tokens: 1 } },
  }))
  assert.match(correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores/)
})

test('--sospechas sin ningún bloque da s/d y no deja un archivo de otra vez', () => {
  const { tmp, iniciar, correr } = auditoria('sospechas-vacias')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  fs.writeFileSync(archivo, 'SOSPECHAS\n- vieja')
  assert.match(correr(['--sospechas']), /^SOSPECHAS EN: s\/d /)
  assert.equal(fs.existsSync(archivo), false)
})

test('--informe --areas escribe el informe con la respuesta del verificador y --fin anota sus hallazgos', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('informe-areas')
  iniciar()
  const sin = correr(['--informe', '--areas'], '- x\n')
  assert.match(sin, /^INFORME: .+\nSIN ESCRIBIR: ningún verificador con CONTEOS$/)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias')), false)
  // La respuesta partida en dos mensajes va entera, y lo que hay antes de CONTEOS queda fuera.
  agente('v1', 'verificador', 'Abro las sospechas.', 'Listo.\nCONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados\n## Confirmados\n1. [baja] a.js:1 · bug — `<command-name>` $HOME', '## Descartadas\n- b.js:2 — no pasa')
  const cuerpo = 'CONTEOS: 1 confirmados · 0 sin confirmar · 2 descartados\n## Confirmados\n1. [baja] a.js:1 · bug — `<command-name>` $HOME\n## Descartadas\n- b.js:2 — no pasa'
  for (const [areas, final] of [['- dist/ — generado\n', '- dist/ — generado'], ['', '- ninguna']]) {
    const salida = correr(['--informe', '--areas'], areas)
    assert.match(salida, /^INFORME: [^\n]+$/)
    const ruta = salida.slice('INFORME: '.length)
    const fecha = path.basename(ruta).slice(0, 15)
    assert.equal(fs.readFileSync(ruta, 'utf8'), `# Auditoría de ${path.basename(dir)} · ${fecha}\n\nPedido: los permisos\n\n${cuerpo}\n\n## Áreas no miradas\n${final}\n`)
  }
  correr(['--fin', '--resultado', 'COMPLETO'])
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8'))
  assert.deepEqual(fila.hallazgos, { confirmados: 1, sinConfirmar: 0, descartados: 2 })
  assert.equal('asesor' in fila, false)
})

test('--informe --areas guarda los descartes y --inicio --descartes da solo los de archivos sin cambios', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('descartes')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const escribir = (ruta, texto) => {
    fs.mkdirSync(path.dirname(path.join(dir, ruta)), { recursive: true })
    fs.writeFileSync(path.join(dir, ruta), texto)
  }
  for (const r of ['src/a.js', 'src/b.js', 'src/c.js', 'tests/a.test.js', 'uno/x.js', 'dos/x.js']) escribir(r, `// ${r}\n`)
  assert.match(correr(['--inicio', '--descartes']), /\nDESCARTES: ninguno$/)
  assert.doesNotMatch(correr(['--inicio']), /DESCARTES/)
  iniciar()
  agente('v1', 'verificador', [
    'CONTEOS: 0 confirmados · 1 sin confirmar · 7 descartados',
    '## Confirmados', 'ninguno',
    '## Sin confirmar', '- src/a.js:9 · bug — x — falta: y',
    '## Descartadas',
    '- src/a.js:1 · sin test — lo cubre `a.test.js:1`',
    `- ${path.join(dir, 'src', 'b.js')}:2 · puede ser null — a propósito`,
    '- src/c.js:3 · repetido — fuera del pedido',
    '- src/c.js:4 · repetido — duplicación, ajena al pedido',
    '- src/c.js:5 · sin guarda — lo valida no-esta.js:8',
    '- x.js:1 · ambigua — hay dos',
    '- la función — no nombra un archivo',
  ].join('\n'))
  // Un segundo informe de la misma corrida no repite las líneas al leerlas.
  for (let i = 0; i < 2; i++) assert.match(correr(['--informe', '--areas']), /^INFORME: [^\n]+$/)
  correr(['--fin', '--resultado', 'COMPLETO'])
  const [A, B] = ['- src/a.js:1 · sin test — lo cubre `a.test.js:1`\n', '- src/b.js:2 · puede ser null — a propósito\n']
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (2)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), A + B)
  // Cambia el test que justificaba el primero: ya no vale, aunque su código siga igual.
  escribir('tests/a.test.js', '// otro\n')
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (1)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), B)
  correr(['--fin'])
  assert.equal(fs.existsSync(archivo), false)
  fs.rmSync(path.join(dir, 'src', 'b.js'))
  assert.match(correr(['--inicio', '--descartes']), /\nDESCARTES: ninguno$/)
  assert.ok(fs.existsSync(path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')))
})

test('--informe --areas guarda los descartes en su propia línea aunque descartes.jsonl termine truncado', () => {
  const { dir, carpeta, tmp, iniciar, correr, agente } = auditoria('descartes-truncado')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const descartes = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  for (const r of ['src/a.js', 'tests/a.test.js']) {
    fs.mkdirSync(path.dirname(path.join(dir, r)), { recursive: true })
    fs.writeFileSync(path.join(dir, r), `// ${r}\n`)
  }
  fs.mkdirSync(path.dirname(descartes), { recursive: true })
  fs.writeFileSync(descartes, '{"v":1,"t":"2026')
  iniciar()
  agente('v1', 'verificador', [
    'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartado',
    '## Confirmados', 'ninguno',
    '## Sin confirmar', 'ninguna',
    '## Descartadas',
    '- src/a.js:1 · sin test — lo cubre `a.test.js:1`',
  ].join('\n'))
  assert.match(correr(['--informe', '--areas']), /^INFORME: [^\n]+$/)
  const lineas = fs.readFileSync(descartes, 'utf8').trimEnd().split('\n')
  assert.equal(lineas[0], '{"v":1,"t":"2026')
  const nuevo = JSON.parse(lineas.at(-1))
  assert.equal(nuevo.texto, 'src/a.js:1 · sin test — lo cubre `a.test.js:1`')
  assert.ok(nuevo.archivos['src/a.js'])
  assert.ok(correr(['--inicio', '--descartes']).endsWith(`\nDESCARTES: ${archivo} (1)`))
  assert.equal(fs.readFileSync(archivo, 'utf8'), '- src/a.js:1 · sin test — lo cubre `a.test.js:1`\n')
})

test('descarteDe reconoce archivos sin extensión y no guarda una cita con línea que no encuentra', () => {
  const blobs = new Map([['src/a.js', '1'], ['Dockerfile', '2'], ['bin/tool', '3'], ['.gitignore', '4'], ['MODS.md', '5']])
  const archivos = (linea) => descarteDe(linea, '/repo', blobs)?.archivos
  assert.deepEqual(archivos('src/a.js:1 · corre como root — Dockerfile:1 fija el usuario'), { 'src/a.js': '1', Dockerfile: '2' })
  assert.deepEqual(archivos('bin/tool:8 · x — lo ignora .gitignore:3 y lo dice MODS.md.'), { 'bin/tool': '3', '.gitignore': '4', 'MODS.md': '5' })
  assert.deepEqual(archivos('`tool:8` · x — a propósito'), { 'bin/tool': '3' })
  assert.equal(archivos('src/a.js:1 · x — lo valida Makefile:3'), undefined)
  // Sin línea, una palabra con punto que no es un archivo no estorba.
  assert.deepEqual(archivos('src/a.js:1 · x — `lista.length` nunca es 0'), { 'src/a.js': '1' })
  assert.equal(archivos('la función — la prueba src/a.js:1'), undefined)
})

test('si no puede guardar los descartes, --informe --areas lo dice y el informe queda escrito', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('descartes-falla')
  iniciar()
  agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- a.txt:1 · x — y')
  fs.mkdirSync(path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl'), { recursive: true })
  const salida = correr(['--informe', '--areas'])
  assert.match(salida, /^INFORME: [^\n]+\nDESCARTES: no \(/)
  assert.ok(fs.existsSync(salida.split('\n')[0].slice('INFORME: '.length)))
})

test('el inspector de flujos entra en --sospechas y tiene su propio rol en la fila', () => {
  const { carpeta, iniciar, correr, agente } = auditoria('inspector-flujos')
  iniciar()
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  agente('f1', 'inspector-flujos', 'SOSPECHAS\n- b.js:1 · riesgo — x — y')
  assert.match(correr(['--sospechas']), /\nBLOQUES: 2 de 2 inspectores$/)
  correr(['--fin', '--resultado', 'COMPLETO'])
  const { roles } = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'auditar.jsonl'), 'utf8'))
  assert.equal(roles.inspector.agentes, 1)
  assert.equal(roles['inspector-flujos'].agentes, 1)
})

test('--archivos da las líneas de cada archivo de la base, con los nombres de carpeta del MAPA', () => {
  const { dir, iniciar, correr } = auditoria('archivos')
  assert.equal(correr(['--archivos']), 'ARCHIVOS: s/d (sin lectura inicial)')
  for (const [ruta, lineas] of [['src/a.js', 2], ['src/sub/b.js', 3], ['srcotra/c.js', 4], ['vacio.txt', 0]]) {
    fs.mkdirSync(path.dirname(path.join(dir, ruta)), { recursive: true })
    fs.writeFileSync(path.join(dir, ruta), 'x\n'.repeat(lineas))
  }
  iniciar()
  assert.equal(correr(['--archivos']), '1 a.txt\n2 src/a.js\n3 src/sub/b.js\n4 srcotra/c.js\n1 suelto.txt')
  assert.equal(correr(['--archivos', 'src/']), '2 src/a.js\n3 src/sub/b.js')
  assert.equal(correr(['--archivos', 'src/*']), '2 src/a.js')
  assert.equal(correr(['--archivos', './*', 'srcotra']), '1 a.txt\n4 srcotra/c.js\n1 suelto.txt')
  assert.equal(correr(['--archivos', './']).split('\n').length, 5)
  assert.equal(correr(['--archivos', 'no-esta/']), 'ARCHIVOS: ninguno')
})

test('--sospechas y --archivos con lectura inicial de forma mala no dejan traza', () => {
  const { dir, carpeta, tmp } = auditoria('inicio-malo')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const archivo = path.join(tmp, 'sesion-a.json')
  fs.mkdirSync(tmp, { recursive: true })
  for (const malo of ['{}', '{"cwd":"x","t":"ayer"}']) {
    fs.writeFileSync(archivo, malo)
    for (const [args, patron] of [[['--sospechas'], /^SOSPECHAS EN: s\/d \(/], [['--archivos'], /^ARCHIVOS: s\/d \(sin lectura inicial\)/]]) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stderr, '')
      assert.match(r.stdout.trim(), patron)
    }
  }
})

test('--inicio sin poder escribir en el temporal imprime el resumen con LECTURA: no y --fin no deja registro', () => {
  const dir = repo()
  const carpeta = temporal('inicio-sin-temp')
  const archivo = path.join(carpeta, 'no-es-carpeta.txt')
  fs.writeFileSync(archivo, 'texto\n')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: archivo, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout, /^LÍMITES: /)
  assert.match(r.stdout, /\nBASE: [0-9a-f]{40}\n/)
  assert.match(r.stdout, /\nMAPA: /)
  assert.match(r.stdout, /\nVERIFICAR/)
  assert.match(r.stdout, /\nREGLAS: /)
  assert.match(r.stdout, /\nMEMORIA: /)
  assert.ok(r.stdout.trim().split('\n').at(-1).startsWith('LECTURA: no ('), r.stdout)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'texto\n')
  const fin = spawnSync(process.execPath, [SCRIPT, '--fin'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(fin.status, 0, fin.stderr)
  assert.equal(fin.stderr, '')
  assert.match(fin.stdout, /\(sin lectura inicial\)/)
  assert.equal(fs.existsSync(path.join(carpeta, 'registros', 'impl.jsonl')), false)
})

test('--sospechas con la ruta del archivo como carpeta dice s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar, agente } = auditoria('sospechas-carpeta')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.sospechas.md')
  fs.mkdirSync(archivo)
  agente('i1', 'inspector', 'SOSPECHAS\n- a.js:1 · bug — x — y')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--sospechas'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout.trim(), /^SOSPECHAS EN: s\/d \(/)
})

test('--sospechas sin inspectores con la ruta como carpeta dice s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar } = auditoria('sospechas-vacias-carpeta')
  iniciar()
  fs.mkdirSync(path.join(tmp, 'sesion-a.sospechas.md'))
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--sospechas'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.equal(r.stdout.trim(), 'SOSPECHAS EN: s/d (ningún inspector con el bloque SOSPECHAS)')
})

test('--informe --areas con auditorias como archivo dice SIN ESCRIBIR sin traza', () => {
  const { dir, carpeta, iniciar, agente } = auditoria('informe-sin-carpeta')
  iniciar()
  agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 0 descartados\n## Descartadas')
  const archivo = path.join(carpeta, 'auditorias')
  fs.writeFileSync(archivo, 'no-es-carpeta\n')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: path.join(carpeta, 'tmp'), CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--informe', '--areas'], { cwd: dir, env, encoding: 'utf8', input: '' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.match(r.stdout, /^INFORME: [^\n]+\nSIN ESCRIBIR: /)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'no-es-carpeta\n')
})

test('--inicio con una lectura vieja de solo lectura la borra e imprime LECTURA: no', (t) => {
  const dir = repo()
  const carpeta = temporal('inicio-vieja')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const viejo = path.join(tmp, 'sesion-a.json')
  fs.writeFileSync(viejo, '{}')
  fs.chmodSync(viejo, 0o444)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  if (!r.stdout.includes('LECTURA: no (')) {
    fs.chmodSync(viejo, 0o666)
    t.skip('el sistema permite escribir un archivo de solo lectura')
    return
  }
  assert.ok(r.stdout.trim().split('\n').at(-1).startsWith('LECTURA: no ('), r.stdout)
  assert.equal(fs.existsSync(viejo), false)
})

test('--archivos con base inexistente da s/d sin traza', () => {
  const { dir, carpeta, tmp, iniciar } = auditoria('archivos-base-mala')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.json')
  const ini = JSON.parse(fs.readFileSync(archivo, 'utf8'))
  const base = 'f'.repeat(40)
  ini.base = base
  fs.writeFileSync(archivo, JSON.stringify(ini))
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-a', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const r = spawnSync(process.execPath, [SCRIPT, '--archivos'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '')
  assert.equal(r.stdout.trim(), `ARCHIVOS: s/d (git falló con ${base})`)
})

test('fallasEnLinea une las líneas sin viñetas y da undefined si no hay fallas', () => {
  assert.equal(fallasEnLinea('- falta x\r\n\r\n  * falta y -1\nfalta z'), 'falta x · falta y -1 · falta z')
  assert.equal(fallasEnLinea('ninguna herramienta respondió'), 'ninguna herramienta respondió')
  for (const vacia of [undefined, '', ' \n', 'ninguna', 'Ninguna.', '- ninguna', 'nada', 'ninguna\nninguna']) assert.equal(fallasEnLinea(vacia), undefined, String(vacia))
})

test('--fin suma en roles.opencode el estado de trabajar.mjs de la sesión y lo borra', () => {
  const dir = repo()
  const carpeta = temporal('e2e-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-o', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const estado = (frente, pedidos, tokens, costo, rol = 'frente') => fs.writeFileSync(path.join(tmp, `sesion-o.opencode-${frente}.json`), JSON.stringify({ frente, rol, sesion: `ses_${frente}`, archivos: [], correcciones: 0, pedidos, tokens, costo }))
  estado('9', 50, { entrada: 50, leidos: 50, escritos: 50, salida: 50 }, 1)
  correr('--inicio')
  assert.equal(fs.existsSync(path.join(tmp, 'sesion-o.opencode-9.json')), false)
  const t = new Date().toISOString()
  const sub = path.join(proyecto, 'sesion-o', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'sesion-o.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  fs.writeFileSync(path.join(sub, 'agent-t.meta.json'), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
  // Tres trabajadores Opus: el frente 2 y su corrección (mismo FRENTE:) y el frente 3, con el texto en bloques.
  const trabajador = (nombre, content) => {
    fs.writeFileSync(path.join(sub, `${nombre}.meta.json`), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
    fs.writeFileSync(path.join(sub, `${nombre}.jsonl`), JSON.stringify({ type: 'user', timestamp: t, message: { content } }))
  }
  trabajador('agent-t', 'PEDIDO: x\nFRENTE: 2 · b')
  trabajador('agent-t2', 'PEDIDO EN: p.txt\nFRENTE: 2 · b\nANTERIOR: falta el caso vacío')
  trabajador('agent-t3', [{ type: 'text', text: 'PEDIDO: x\nFRENTE: 3 · c' }])
  estado('1', 3, { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, 0.001)
  estado('explorador1', 2, { entrada: 1, leidos: 0, escritos: 0, salida: 3 }, 0.00050000004, 'explorador')
  fs.writeFileSync(path.join(tmp, 'sesion-o.opencode-1.md'), 'encargo')
  fs.writeFileSync(path.join(tmp, 'sesion-o.opencode-pedido.txt'), 'aplica plan.md')
  fs.writeFileSync(path.join(tmp, 'otra.opencode-1.json'), '{}')
  correr('--fin', '--resultado', 'COMPLETO')
  const fila = JSON.parse(fs.readFileSync(path.join(carpeta, 'registros', 'impl.jsonl'), 'utf8'))
  assert.equal(fila.modo, 'opencode')
  assert.deepEqual(fila.roles.opencode, {
    agentes: 2,
    pedidos: 5,
    tokens: { entrada: 11, leidos: 100, escritos: 5, salida: 10 },
    costo: 0.0015,
    roles: {
      frente: { agentes: 1, pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 },
      explorador: { agentes: 1, pedidos: 2, tokens: { entrada: 1, leidos: 0, escritos: 0, salida: 3 }, costo: 0.0005 },
    },
    escalados: 2,
  })
  assert.equal(fila.roles.trabajador.agentes, 3)
  assert.deepEqual(fs.readdirSync(tmp), ['otra.opencode-1.json'])
})

test('--fin anota espera y colgado en la fila solo cuando son mayores que 0', () => {
  const dir = repo()
  const carpeta = temporal('e2e-espera')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-espera', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date(Date.now() - 120_000).toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const ini = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-espera.json'), 'utf8'))
  const despues = new Date(Date.parse(ini.t) + 60_000).toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-espera.jsonl'), [
    { type: 'assistant', timestamp: ini.t, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: {} }], usage: { input_tokens: 1, output_tokens: 2 } } },
    { type: 'user', timestamp: despues, message: { content: [{ type: 'tool_result', tool_use_id: 'q1', content: 'ok' }] } },
    { type: 'user', timestamp: ini.t, message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Command did not complete within its 60s timeout' }] } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600)
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  correr('--fin')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.ok(fila.espera > 0, JSON.stringify(fila))
  assert.equal(fila.colgado, 1)
  correr('--inicio')
  fs.writeFileSync(path.join(proyecto, 'sesion-espera.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: 'hola' } }))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 28, 5, reset, reset)))
  correr('--fin')
  const sin = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').at(-1))
  assert.equal('espera' in sin, false)
  assert.equal('colgado' in sin, false)
})

test('costosDeCuenta suma la sesión con sus subagentes y los transcripts de la misma cuenta', () => {
  const config = temporal('costos-cuenta')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = (cuenta) => ({ type: 'session-owner', timestamp: t, accountUuid: cuenta })
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  fs.writeFileSync(sesion, linea(duenio('cuenta-a'), uso('m1', 1)))
  const subagents = path.join(proyecto, 'sesion-propia', 'subagents')
  fs.mkdirSync(subagents, { recursive: true })
  fs.writeFileSync(path.join(subagents, 'agent-1.jsonl'), linea(uso('s1', 0.5)))
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio('cuenta-a'), uso('a1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-otra.jsonl'), linea(duenio('cuenta-b'), uso('o1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-sin-duenio.jsonl'), linea(uso('x1', 1)))
  const vieja = path.join(proyecto, 'sesion-vieja.jsonl')
  fs.writeFileSync(vieja, linea(duenio('cuenta-a'), uso('v1', 1)))
  const antiguo = (Date.now() - 2 * HORA) / 1000
  fs.utimesSync(vieja, antiguo, antiguo)
  // Opus: 4 USD por millón de entrada → propia 4 + 2 = 6, ajena 4 → total 10.
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 6, total: 10 })
})

test('costosDeCuenta salta una carpeta de projects ilegible y suma las demás', () => {
  const config = temporal('costos-ilegible')
  const projects = path.join(config, 'projects')
  const t = new Date().toISOString()
  const transcript = (carpeta, id) => {
    fs.mkdirSync(path.join(projects, carpeta), { recursive: true })
    const archivo = path.join(projects, carpeta, `${id}.jsonl`)
    fs.writeFileSync(archivo, [
      { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' },
      { type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    return archivo
  }
  // La ilegible queda entre las otras dos en el orden de lectura.
  transcript('a', 'ajena')
  transcript('b', 'ilegible')
  const sesion = transcript('c', 'propia')
  const original = fs.readdirSync
  const leer = mock.method(fs, 'readdirSync', (ruta, ...resto) => {
    if (ruta === path.join(projects, 'b')) throw new Error('EACCES')
    return original(ruta, ...resto)
  })
  try {
    const HORA = 3_600_000
    assert.deepEqual(costosDeCuenta(config, sesion, new Date(Date.now() - HORA).toISOString(), new Date(Date.now() + HORA).toISOString()), { propio: 4, total: 8 })
  } finally {
    leer.mock.restore()
  }
})

test('partesDe reparte el aumento por costo propio y omite las ventanas sin dato o sin costo ajeno', () => {
  assert.deepEqual(partesDe('5h +28 %', { propio: 1, total: 8 }), { five_hour: 3.5 })
  assert.deepEqual(partesDe('5h ≥+25 %', { propio: 1, total: 2 }), { five_hour: 12.5 })
  assert.equal(partesDe('5h +28 %', { propio: 7.7, total: 8 }), undefined)
  assert.deepEqual(partesDe('5h +28 % · sem ≥+4 %', { propio: 1, total: 8 }), { five_hour: 3.5, seven_day: 0.5 })
  assert.equal(partesDe('5h s/d', { propio: 1, total: 8 }), undefined)
  assert.deepEqual(partesDe('sem ≈+4 %', { propio: 1, total: 4 }), { seven_day: 1 })
  assert.equal(partesDe('5h +28 %', { propio: 0, total: 0 }), undefined)
})

test('--fin anota la parte propia y la cuenta cuando hay gasto ajeno de la misma cuenta', () => {
  const dir = temporal('e2e-parte-repo')
  const carpeta = temporal('e2e-parte')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-parte', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-parte.json'), 'utf8')).cuenta, config)
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  fs.writeFileSync(path.join(proyecto, 'sesion-parte.jsonl'), linea(duenio, uso('m1', 1)))
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio, uso('a1', 2)))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 48, 5, reset, reset)))
  const salida = correr('--fin')
  assert.match(salida, /^LÍMITES: 5h \+9,3 % \(de \+28 % de la cuenta\) · sem \+0 % \(de \+0 % de la cuenta\)$/)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.cuenta, config)
  assert.deepEqual(fila.parte, { five_hour: 9.3, seven_day: 0 })
  assert.equal(fila.limites, '5h +28 % · sem +0 %')
  assert.equal(fila.limites.includes('(de '), false)
})

test('costosDeCuenta reparte entre ocho transcripts de la misma cuenta', () => {
  const config = temporal('costos-ocho')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 250_000 } } })
  for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(proyecto, `sesion-${i}.jsonl`), linea(duenio, uso(`m${i}`)))
  const sesion = path.join(proyecto, 'sesion-0.jsonl')
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 1, total: 8 })
})

test('--fin deja la línea de límites sin parte y anota la cuenta cuando no hay gasto ajeno', () => {
  const dir = temporal('e2e-sin-ajeno-repo')
  const carpeta = temporal('e2e-sin-ajeno')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const registros = path.join(carpeta, 'registros')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-sola', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' }).stdout.trim()
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  correr('--inicio')
  const t = new Date().toISOString()
  fs.writeFileSync(path.join(proyecto, 'sesion-sola.jsonl'), [
    { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' },
    { type: 'assistant', timestamp: t, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
  ].map((e) => JSON.stringify(e)).join('\n'))
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 24, 5, reset, reset)))
  assert.equal(correr('--fin'), 'LÍMITES: 5h +4 % · sem +0 %')
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8'))
  assert.equal(fila.cuenta, config)
  assert.equal('parte' in fila, false)
  assert.equal(fila.limites, '5h +4 % · sem +0 %')
})

test('consumoDe ignora líneas corruptas del transcript y conserva las sanas', () => {
  const sesion = path.join(temporal('consumo-corrupto'), 's.jsonl')
  const comando = { type: 'user', timestamp: '2026-11-14T01:00:00Z', message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p arregla el login</command-args>' } }
  const uso = { type: 'assistant', timestamp: '2026-11-14T01:00:05Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 } } }
  fs.writeFileSync(sesion, ['null', '7', JSON.stringify(comando), JSON.stringify(uso), '{"type":"assist'].join('\n'))
  const r = consumoDe(sesion, '2026-11-14T01:00:00.500Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '-p arregla el login')
  assert.equal(r.modo, 'normal')
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 1, modelos: { 'claude-opus-5-5': 1 }, tokens: { entrada: 1, leidos: 100, escritos: 10, salida: 5 } })
})

test('costosDeCuenta ignora líneas corruptas y da ceros sin dueño o sin projects', () => {
  const config = temporal('costos-corrupto')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, millones) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: millones * 1_000_000 } } })
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const corrupta = (...eventos) => ['null', '7', ...eventos.map((e) => JSON.stringify(e)), '{"type":"assist'].join('\n')
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  const ajena = path.join(proyecto, 'sesion-ajena.jsonl')
  fs.writeFileSync(sesion, linea(duenio, uso('m1', 1)))
  fs.writeFileSync(ajena, linea(duenio, uso('a1', 0.5)))
  const sin = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(sin, { propio: 4, total: 6 })
  fs.writeFileSync(sesion, corrupta(duenio, uso('m1', 1)))
  fs.writeFileSync(ajena, corrupta(duenio, uso('a1', 0.5)))
  const con = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(con, sin)
  assert.ok(con.total > con.propio && con.propio > 0)
  fs.writeFileSync(sesion, corrupta(uso('m1', 1)))
  assert.deepEqual(costosDeCuenta(config, sesion, desde, hasta), { propio: 0, total: 0 })
  const fuera = path.join(config, 'fuera.jsonl')
  fs.writeFileSync(fuera, linea(duenio, uso('m2', 1)))
  fs.rmSync(path.join(config, 'projects'), { recursive: true, force: true })
  assert.deepEqual(costosDeCuenta(config, fuera, desde, hasta), { propio: 0, total: 0 })
})

test('costosDeCuenta conserva la parte propia y el total finitos con un transcript ajeno de cifras no numéricas', () => {
  const config = temporal('costos-cifras')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const HORA = 3_600_000
  const desde = new Date(Date.now() - HORA).toISOString()
  const hasta = new Date(Date.now() + HORA).toISOString()
  const t = new Date().toISOString()
  const duenio = { type: 'session-owner', timestamp: t, accountUuid: 'cuenta-a' }
  const uso = (id, usage) => ({ type: 'assistant', timestamp: t, message: { id, model: 'claude-opus-5-5', usage } })
  const linea = (...eventos) => eventos.map((e) => JSON.stringify(e)).join('\n')
  const sesion = path.join(proyecto, 'sesion-propia.jsonl')
  fs.writeFileSync(sesion, linea(duenio, uso('m1', { input_tokens: 1_000_000 })))
  const solo = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(solo, { propio: 4, total: 4 })
  const todos = (valor) => ({ input_tokens: valor, cache_read_input_tokens: valor, cache_creation_input_tokens: valor, output_tokens: valor, cache_creation: { ephemeral_1h_input_tokens: valor } })
  fs.writeFileSync(path.join(proyecto, 'sesion-ajena.jsonl'), linea(duenio, uso('a1', todos('x')), uso('a2', todos({}))))
  const con = costosDeCuenta(config, sesion, desde, hasta)
  assert.deepEqual(con, { propio: 4, total: 4 })
  assert.ok(Number.isFinite(con.propio) && Number.isFinite(con.total))
})

test('pedidoDe lee el pedido aunque el transcript traiga líneas corruptas', () => {
  const carpeta = temporal('pedido-corrupto')
  const cwd = path.join(carpeta, 'repo')
  const proyecto = path.join(carpeta, 'config', 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const previo = Object.fromEntries(['QCC_IMPL_TMP', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { QCC_IMPL_TMP: carpeta, CLAUDE_CODE_SESSION_ID: 'sesion-pc', CLAUDE_CONFIG_DIR: path.join(carpeta, 'config') })
  try {
    const t = '2026-11-14T01:00:00Z'
    fs.writeFileSync(path.join(carpeta, 'sesion-pc.json'), JSON.stringify({ t, cwd }))
    const comando = { type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>-p cambia a.mjs</command-args>' } }
    fs.writeFileSync(path.join(proyecto, 'sesion-pc.jsonl'), ['null', '7', JSON.stringify(comando), '{"type":"assist'].join('\n'))
    assert.equal(pedidoDe(), 'cambia a.mjs')
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

/**
 * Prepara una sesión de opencode con estados crudos `{ id: contenido }` en tmp, corre `--inicio` y
 * `--fin --resultado COMPLETO`, y devuelve su código y salida, las filas de impl.jsonl y la carpeta tmp.
 */
function finOpencode(estados) {
  const dir = repo()
  const carpeta = temporal('e2e-opencode')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-oc', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  const t = new Date().toISOString()
  const sub = path.join(proyecto, 'sesion-oc', 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 'sesion-oc.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: '<command-name>/impl-o:o</command-name>\n<command-args>aplica plan.md</command-args>' } }))
  fs.writeFileSync(path.join(sub, 'agent-t.meta.json'), JSON.stringify({ agentType: 'impl-o:qcc-trabajador' }))
  fs.writeFileSync(path.join(sub, 'agent-t.jsonl'), JSON.stringify({ type: 'user', timestamp: t, message: { content: 'PEDIDO: x\nFRENTE: 1 · a' } }))
  correr('--inicio')
  for (const [id, contenido] of Object.entries(estados)) fs.writeFileSync(path.join(tmp, `sesion-oc.opencode-${id}.json`), contenido)
  const fin = correr('--fin', '--resultado', 'COMPLETO')
  const ruta = path.join(carpeta, 'registros', 'impl.jsonl')
  const filas = fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  return { codigo: fin.status, salida: fin.stdout.trim(), filas, tmp }
}

test('--fin ignora estados de opencode corruptos, anota el sano y borra los tres', () => {
  const estados = {
    nul: 'null',
    roto: '{',
    sano: JSON.stringify({ frente: '1', rol: 'frente', sesion: 'ses_f1', archivos: [], correcciones: 0, pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 }),
  }
  const { salida, filas, tmp } = finOpencode(estados)
  assert.match(salida, /^LÍMITES: /)
  assert.doesNotMatch(salida, /REGISTRO: no/)
  assert.equal(filas.length, 1)
  const fila = filas[0]
  assert.equal(fila.roles.opencode.pedidos, 3)
  assert.equal(fila.roles.opencode.agentes, 1)
  for (const frente of Object.keys(estados)) assert.equal(fs.existsSync(path.join(tmp, `sesion-oc.opencode-${frente}.json`)), false)
})

test('--fin no cae ni ensucia la fila con cifras o rol inválidos en los estados de opencode', () => {
  const { codigo, salida, filas, tmp } = finOpencode({
    sano: JSON.stringify({ frente: '1', rol: 'frente', pedidos: 3, tokens: { entrada: 10, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 }),
    constructor: JSON.stringify({ rol: 'constructor', pedidos: '2', tokens: { entrada: '9', leidos: null }, costo: 'x' }),
    rol7: JSON.stringify({ rol: 7, tokens: 7 }),
    lista: '[]',
  })
  assert.equal(codigo, 0)
  assert.match(salida, /^LÍMITES: /)
  assert.doesNotMatch(salida, /REGISTRO: no/)
  assert.equal(filas.length, 1)
  const opencode = filas[0].roles.opencode
  assert.equal(opencode.pedidos, 3)
  assert.deepEqual(opencode.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 7 })
  assert.equal(opencode.costo, 0.001)
  assert.equal(opencode.roles.frente.pedidos, 3)
  assert.deepEqual(fs.readdirSync(tmp), [])
})

test('--inicio --descartes descarta filas corruptas y conserva solo la sana', () => {
  const { dir, carpeta, tmp, correr } = auditoria('descartes-corruptas')
  const ruta = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  const hash = git(dir, 'hash-object', 'a.txt')
  const filas = [
    'null',
    '{}',
    JSON.stringify({ texto: 'x', archivos: {} }),
    JSON.stringify({ texto: 'y' }),
    JSON.stringify({ texto: 'z', archivos: null }),
    JSON.stringify({ archivos: { 'a.txt': hash } }),
    '{"texto":"truncada"',
    JSON.stringify({ texto: 'sana', archivos: { 'a.txt': hash } }),
  ]
  fs.writeFileSync(ruta, filas.join('\n') + '\n')
  const archivo = path.join(tmp, 'sesion-a.descartes.md')
  const salida = correr(['--inicio', '--descartes'])
  assert.ok(salida.endsWith(`\nDESCARTES: ${archivo} (1)`), salida)
  assert.equal(fs.readFileSync(archivo, 'utf8'), '- sana\n')
})

test('leer da snapshot roto con null o lista, sin snapshot con JSON truncado y omite la ventana con pct no numérico', () => {
  const archivo = path.join(temporal('leer-corrupto'), 'qcc-limites.json')
  const ahora = Date.parse('2026-11-14T01:00:00Z')
  const reciente = '2026-11-14T00:59:00Z'
  for (const contenido of ['null', '[]']) {
    fs.writeFileSync(archivo, contenido)
    assert.equal(leer(archivo, ahora).sinDato, 'snapshot roto')
  }
  fs.writeFileSync(archivo, '{"t":"2026-11-14T00:59:00Z","five_ho')
  assert.equal(leer(archivo, ahora).sinDato, 'sin snapshot del panel')
  fs.writeFileSync(archivo, JSON.stringify({ t: reciente, five_hour: { pct: '40', resetsAt: RESET_5H }, seven_day: { pct: 10, resetsAt: RESET_SEM } }))
  const r = leer(archivo, ahora)
  assert.equal(r.five_hour, undefined)
  assert.deepEqual(r.seven_day, { pct: 10, resetsAt: RESET_SEM })
})

test('consumoDe sin transcript da tokens en cero, pedido vacío y modo s/d', () => {
  const sesion = path.join(temporal('consumo-sin'), 'no-esta.jsonl')
  const r = consumoDe(sesion, '2026-11-14T01:00:00Z', '2026-11-14T02:00:00Z')
  assert.equal(r.pedido, '')
  assert.equal(r.modo, 's/d')
  assert.deepEqual(r.roles.sesion, { agentes: 0, pedidos: 0, tokens: { entrada: 0, leidos: 0, escritos: 0, salida: 0 } })
})

test('--diff con un árbol inexistente da el motivo de git en una línea, sin traza', () => {
  const dir = repo()
  const arbol = '0'.repeat(40)
  const r = spawnSync(process.execPath, [SCRIPT, '--diff', arbol], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.ok(r.stderr.startsWith(`git diff falló con ${arbol}: git falló: `), r.stderr)
  assert.equal(r.stderr.trimEnd().split('\n').length, 1)
})

test('--diff con una opción inválida da el usage de git en una línea', () => {
  const dir = repo()
  const arbol = arbolActual(dir)
  const r = spawnSync(process.execPath, [SCRIPT, '--diff', arbol, '--no-existe'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.ok(r.stderr.startsWith(`git diff falló con ${arbol}: git falló: opción o uso inválido: usage:`), r.stderr)
  assert.equal(r.stderr.trimEnd().split('\n').length, 1)
})

test('--diff fuera de git dice que no es un repo git', () => {
  const carpeta = temporal('diff-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: carpeta }
  const r = spawnSync(process.execPath, [SCRIPT, '--diff', '0'.repeat(40)], { cwd, env, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no es un repo git/)
})

test('--fin --resultado --fallas anota s/d y lee la falla por stdin', () => {
  const dir = repo()
  const carpeta = temporal('fin-resultado-flag')
  const config = path.join(carpeta, 'config')
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  fs.mkdirSync(tmp)
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-rf', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
  const correr = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8', input })
  correr(['--inicio'])
  const fin = correr(['--fin', '--resultado', '--fallas'], 'algo falló\n')
  assert.equal(fin.status, 0)
  const fila = JSON.parse(fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8').trim().split('\n').at(-1))
  assert.equal(fila.resultado, 's/d')
  assert.equal(fila.fallas, 'algo falló')
})

test('un índice dañado da el error de git en --arbol, --diff y --inicio', () => {
  const dir = repo()
  const antes = arbolActual(dir)
  fs.writeFileSync(path.join(dir, '.git', 'index'), 'x')
  const arbol = spawnSync(process.execPath, [SCRIPT, '--arbol'], { cwd: dir, encoding: 'utf8' })
  assert.equal(arbol.status, 0)
  assert.match(arbol.stdout, /^s\/d \(git falló: .*index/)
  assert.doesNotMatch(arbol.stdout, /no es un repo git/)
  const diff = spawnSync(process.execPath, [SCRIPT, '--diff', antes], { cwd: dir, encoding: 'utf8' })
  assert.equal(diff.status, 1)
  assert.match(diff.stderr, /^git falló: .*index/)
  const motivo = (texto) => texto.replace(/qcc-impl-indice-[\d-]+/g, 'IDX')
  const deArbol = motivo(arbol.stdout.trim()).slice('s/d ('.length, -1)
  assert.equal(motivo(diff.stderr.trim()), deArbol)
  const estado = temporal('indice-danado-estado')
  const env = {
    ...process.env,
    QCC_LIMITES: path.join(estado, 'no-existe.json'),
    QCC_IMPL_TMP: path.join(estado, 'tmp'),
    CLAUDE_CONFIG_DIR: path.join(estado, 'config'),
    FLUJOS_REGISTROS: path.join(estado, 'registros'),
    CLAUDE_CODE_SESSION_ID: 'sesion-indice',
  }
  const inicio = spawnSync(process.execPath, [SCRIPT, '--inicio'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(inicio.status, 0, inicio.stderr)
  assert.match(inicio.stdout, /^BASE: s\/d \(git falló: /m)
  assert.ok(inicio.stdout.split('\n').includes('MAPA: s/d (sin git)'), inicio.stdout)
})

test('sin git en el PATH, --arbol dice que git no está en el PATH', () => {
  const dir = repo()
  const env = { ...process.env }
  for (const clave of Object.keys(env)) if (/^path$/i.test(clave)) delete env[clave]
  env.PATH = ''
  const r = spawnSync(process.execPath, [SCRIPT, '--arbol'], { cwd: dir, env, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim(), 's/d (git no está en el PATH)')
})

test('motivoGit describe el fallo de git', () => {
  const error = (stderr) => Object.assign(new Error('falló'), { stderr })
  assert.match(motivoGit(error("fatal: detected dubious ownership in repository at 'C:/x/mi repo'\n")), /safe\.directory/)
  assert.ok(motivoGit(error("fatal: detected dubious ownership in repository at 'C:/x/mi repo'\n")).endsWith('safe.directory "C:/x/mi repo"'))
  assert.ok(motivoGit(error("fatal: detected dubious ownership in repository at 'C:/x/$a'\n")).endsWith('safe.directory <ruta>'))
  assert.ok(motivoGit(error("fatal: detected dubious ownership in repository at 'C:/x/it's here'\n")).endsWith('safe.directory <ruta>'))
  assert.equal(motivoGit(error('warning: algo\nerror:   mal    índice\n')), 'git falló: error: mal índice')
  assert.equal(motivoGit(error('uno\ndos\n\n')), 'git falló: dos')
  assert.equal(motivoGit(error('usage: git diff [<options>]\n\n    -a, --text            treat all files as text.\n')), 'git falló: opción o uso inválido: usage: git diff [<options>]')
  assert.equal(motivoGit({ message: 'sin stderr' }), 'git falló: sin stderr')
  assert.equal(motivoGit(error(`fatal: ${'a'.repeat(300)}`)).length, 'git falló: '.length + 200)
})

test('--arbol imprime el árbol actual y, fuera de git, s/d', () => {
  const dir = repo()
  const esperado = arbolActual(dir)
  const dentro = spawnSync(process.execPath, [SCRIPT, '--arbol'], { cwd: dir, encoding: 'utf8' })
  assert.equal(dentro.status, 0)
  assert.equal(dentro.stdout.trim(), esperado)
  const carpeta = temporal('arbol-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: carpeta }
  const fuera = spawnSync(process.execPath, [SCRIPT, '--arbol'], { cwd, env, encoding: 'utf8' })
  assert.equal(fuera.status, 0)
  assert.equal(fuera.stdout.trim(), 's/d (no es un repo git)')
})

test('--arbol por un junction imprime el mismo árbol que por su ruta real', () => {
  const dir = repo()
  const enlace = path.join(temporal('enlace'), 'h')
  fs.symlinkSync(path.dirname(SCRIPT), enlace, 'junction')
  const r = spawnSync(process.execPath, [path.join(enlace, 'corrida.mjs'), '--arbol'], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim(), arbolActual(dir))
})

test('importar corrida.mjs con un argv[1] que no es archivo no corre main ni lanza', () => {
  const r = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(pathToFileURL(SCRIPT).href)})`, 'no-existe'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '')
})

test('sin opción y con una opción desconocida imprime el uso y sale con 2', () => {
  const dir = temporal('uso')
  for (const args of [[], ['--nada']]) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' })
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /^uso: corrida\.mjs /, args.join(' '))
    assert.doesNotMatch(r.stderr, /falta el árbol/, args.join(' '))
  }
})

test('--inicio y --archivos fuera de git dan s/d', () => {
  const carpeta = temporal('inicio-sin-git')
  const cwd = path.join(carpeta, 'suelta')
  fs.mkdirSync(cwd)
  const config = path.join(carpeta, 'config')
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: carpeta, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: 'sesion-sg', CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const correr = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8' }).stdout.trim()
  const salida = correr('--inicio').split('\n')
  assert.ok(salida.includes('BASE: s/d (no es un repo git)'), salida.join('\n'))
  assert.ok(salida.includes('MAPA: s/d (sin git)'), salida.join('\n'))
  assert.equal(correr('--archivos'), 'ARCHIVOS: s/d (sin git)')
})

test('mapa corta en 60 carpetas y suma la línea con las que faltan', () => {
  const filas = Array.from({ length: 65 }, (_, i) => ({ ruta: `c${String(i).padStart(2, '0')}/a.txt`, lineas: 20 }))
  const salida = mapa(filas, 10)
  assert.ok(salida.length > 60)
  assert.equal(salida[0].startsWith('MAPA:'), true)
  const carpetas = salida.slice(1, 61)
  assert.equal(carpetas.length, 60)
  for (const linea of carpetas) assert.match(linea, /^- c\d+\/ — 20 \(/)
  assert.equal(salida.at(-1), '- … 5 carpetas más')
})

test('memoriaDe sin memoria da null', () => {
  const carpeta = temporal('memoria-sin')
  const cwd = path.join(carpeta, 'repo')
  fs.mkdirSync(cwd)
  const previo = Object.fromEntries(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID'].map((k) => [k, process.env[k]]))
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), CLAUDE_CODE_SESSION_ID: 'sesion-sin' })
  try {
    assert.equal(memoriaDe(cwd), null)
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('verificacionDe con verificar vacío o ausente dice sin pasos en «verificar»', () => {
  const dir = temporal('verificar-sin-pasos')
  fs.mkdirSync(path.join(dir, '.claude'))
  const archivo = path.join(dir, '.claude', 'qcc-implementador.json')
  for (const contenido of [{ verificar: [] }, {}]) {
    fs.writeFileSync(archivo, JSON.stringify(contenido))
    assert.deepEqual(verificacionDe(dir), ['VERIFICAR: .claude/qcc-implementador.json sin pasos en «verificar»'])
  }
})

test('partesDe con límites o costos undefined da undefined', () => {
  assert.equal(partesDe(undefined, { propio: 1, total: 8 }), undefined)
  assert.equal(partesDe('5h +28 %', undefined), undefined)
})

test('descarteDe con texto vacío da undefined', () => {
  assert.equal(descarteDe('', '/repo', new Map()), undefined)
})

/** Repo temporal y sesiones de /auditar-n:n que comparten config, proyecto, QCC_IMPL_TMP y registros. */
function auditoriaCompartida(nombre, sesiones = ['sesion-a', 'sesion-b']) {
  const dir = repo()
  const carpeta = temporal(nombre)
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  fs.mkdirSync(tmp)
  const registros = path.join(carpeta, 'registros')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const sesion = (id) => {
    const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
    const sub = path.join(proyecto, id, 'subagents')
    const agente = (nombreAgente, rol, ...textos) => subagente(sub, nombreAgente, `auditar-n:qcc-${rol}`, new Date().toISOString(), ...textos)
    const correr = async (args, entrada) => {
      const r = await lanzar(args, { cwd: dir, env, entrada })
      assert.equal(r.codigo, 0, `${id} ${args.join(' ')}: ${r.errores}`)
      return r.salida.trim()
    }
    const transcript = (args = 'los permisos') => fs.writeFileSync(path.join(proyecto, `${id}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: `<command-name>/auditar-n:n</command-name>\n<command-args>${args}</command-args>` } }))
    const estadoOpencode = (frente = '1') => fs.writeFileSync(path.join(tmp, `${id}.opencode-${frente}.json`), JSON.stringify({ frente, rol: 'frente', sesion: `ses_${frente}`, archivos: [], correcciones: 0, pedidos: 1, tokens: { entrada: 1, leidos: 0, escritos: 0, salida: 1 }, costo: 0.000001 }))
    return { id, env, sub, agente, correr, transcript, estadoOpencode }
  }
  return { dir, carpeta, tmp, registros, config, proyecto, snapshot, sesiones: sesiones.map(sesion) }
}

test('corridas simultáneas de A y B no se pisan lecturas, sospechas, descartes ni estado de opencode', async () => {
  const { tmp, registros, sesiones: [a, b] } = auditoriaCompartida('simultaneas-a-b')
  const foto = () => Object.fromEntries(fs.readdirSync(tmp).sort().map((f) => [f, fs.readFileSync(path.join(tmp, f))]))
  await b.correr(['--inicio'])
  b.transcript()
  b.agente('i1', 'inspector', 'SOSPECHAS\n- b.txt:1 · bug — sospecha B')
  b.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- suelto.txt:1 · x — motivo B')
  assert.match(await b.correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores$/)
  assert.match(await b.correr(['--informe', '--areas'], '- dist/ — generado\n'), /^INFORME: /)
  assert.match(await b.correr(['--inicio', '--descartes']), /\nDESCARTES: .+ \(1\)$/)
  b.estadoOpencode()
  const deB = foto()
  const nombres = Object.keys(deB)
  assert.equal(nombres.length, 4)
  assert.equal(nombres.filter((n) => n.endsWith('.sospechas.md')).length, 1)
  assert.equal(nombres.filter((n) => n.endsWith('.descartes.md')).length, 1)
  assert.equal(nombres.filter((n) => n.includes('.opencode-')).length, 1)
  assert.equal(nombres.filter((n) => n.endsWith('.json') && !n.includes('.opencode-')).length, 1)

  a.estadoOpencode()
  await a.correr(['--inicio'])
  assert.equal(fs.existsSync(path.join(tmp, `${a.id}.opencode-1.json`)), false)
  for (const [n, bytes] of Object.entries(deB)) assert.deepEqual(fs.readFileSync(path.join(tmp, n)), bytes)
  a.transcript()
  a.agente('i1', 'inspector', 'SOSPECHAS\n- a.txt:1 · bug — sospecha A')
  a.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- a.txt:1 · x — motivo A')
  assert.match(await a.correr(['--sospechas']), /BLOQUES: 1 de 1 inspectores$/)
  assert.match(await a.correr(['--inicio', '--descartes']), /\nDESCARTES: .+ \(1\)$/)
  a.estadoOpencode()
  const deAmbos = foto()
  assert.equal(Object.keys(deAmbos).length, 8)
  for (const [n, bytes] of Object.entries(deB)) assert.deepEqual(deAmbos[n], bytes)
  const sospechas = Object.entries(deAmbos).filter(([n]) => n.endsWith('.sospechas.md')).map(([, bytes]) => bytes.toString('utf8')).sort()
  assert.equal(sospechas.length, 2)
  assert.match(sospechas[0], /sospecha A/)
  assert.match(sospechas[1], /sospecha B/)

  await a.correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(foto(), deB)
  await b.correr(['--fin', '--resultado', 'COMPLETO'])
  assert.deepEqual(fs.readdirSync(tmp), [])
  const texto = fs.readFileSync(path.join(registros, 'auditar.jsonl'), 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 2)
  assert.deepEqual(filas.map((f) => path.basename(f.sesion, '.jsonl')), [a.id, b.id])
})

test('seis sesiones a la vez escriben sus seis lecturas y sus seis filas de impl sin mezclarse', async () => {
  const dir = repo()
  const carpeta = temporal('simultaneas-seis')
  const config = path.join(carpeta, 'config')
  const proyecto = path.join(config, 'projects', path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const tmp = path.join(carpeta, 'tmp')
  const registros = path.join(carpeta, 'registros')
  const snapshot = path.join(carpeta, 'qcc-limites.json')
  const reset = new Date(Date.now() + 3_600_000).toISOString()
  fs.writeFileSync(snapshot, JSON.stringify(lectura(new Date().toISOString(), 20, 5, reset, reset)))
  const ids = Array.from({ length: 6 }, (_, i) => `sesion-${i + 1}`)
  const sesiones = ids.map((id) => {
    const env = { ...process.env, QCC_LIMITES: snapshot, QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: id, CLAUDE_CONFIG_DIR: config, FLUJOS_REGISTROS: registros }
    const correr = async (args, entrada) => {
      const r = await lanzar(args, { cwd: dir, env, entrada })
      assert.equal(r.codigo, 0, `${id} ${args.join(' ')}: ${r.errores}`)
      return r.salida.trim()
    }
    return { id, correr }
  })
  await Promise.all(sesiones.map((s) => s.correr(['--inicio'])))
  const lecturas = fs.readdirSync(tmp)
  assert.equal(lecturas.length, 6)
  for (const f of lecturas) JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'))
  for (const s of sesiones) fs.writeFileSync(path.join(proyecto, `${s.id}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: '<command-name>/impl-n:n</command-name>\n<command-args>-p seis</command-args>' } }))
  await Promise.all(sesiones.map((s) => s.correr(['--fin', '--resultado', 'COMPLETO'])))
  assert.deepEqual(fs.readdirSync(tmp), [])
  const texto = fs.readFileSync(path.join(registros, 'impl.jsonl'), 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 6)
  assert.deepEqual(filas.map((f) => path.basename(f.sesion, '.jsonl')).sort(), [...ids].sort())
})

test('seis --arbol a la vez dan el mismo árbol y no tocan el índice ni el estado de git', async () => {
  const dir = repo()
  const carpeta = temporal('simultaneas-arbol')
  const env = { ...process.env, QCC_LIMITES: path.join(carpeta, 'sin-snapshot.json'), QCC_IMPL_TMP: path.join(carpeta, 'tmp'), CLAUDE_CONFIG_DIR: path.join(carpeta, 'config'), FLUJOS_REGISTROS: path.join(carpeta, 'registros') }
  const hash = arbolActual(dir)
  const estado = git(dir, 'status', '--porcelain')
  const indice = fs.readFileSync(path.join(dir, '.git', 'index'))
  const resultados = await Promise.all(Array.from({ length: 6 }, () => lanzar(['--arbol'], { cwd: dir, env })))
  for (const r of resultados) {
    assert.equal(r.codigo, 0, r.errores)
    assert.equal(r.salida.trim(), hash)
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, '.git', 'index')), indice)
  assert.equal(git(dir, 'status', '--porcelain'), estado)
})

test('dos --informe --areas a la vez escriben sus informes y descartes.jsonl íntegro', async () => {
  const { dir, carpeta, sesiones: [a, b] } = auditoriaCompartida('simultaneas-informe')
  await Promise.all([a.correr(['--inicio']), b.correr(['--inicio'])])
  a.transcript()
  b.transcript()
  a.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. [baja] a.txt:1 · bug — MARCADOR-A\n## Descartadas\n- a.txt:1 · x — motivo A')
  b.agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Confirmados\n1. [baja] suelto.txt:1 · bug — MARCADOR-B\n## Descartadas\n- suelto.txt:1 · x — motivo B')
  const [ra, rb] = await Promise.all([
    a.correr(['--informe', '--areas'], '- área MARCADOR-A\n'),
    b.correr(['--informe', '--areas'], '- área MARCADOR-B\n'),
  ])
  const rutaDe = (salida) => {
    const m = salida.match(/^INFORME: (.+)$/m)
    assert.ok(m, salida)
    return m[1]
  }
  const rutaA = rutaDe(ra)
  const rutaB = rutaDe(rb)
  assert.notEqual(rutaA, rutaB)
  const informeA = fs.readFileSync(rutaA, 'utf8')
  const informeB = fs.readFileSync(rutaB, 'utf8')
  assert.match(informeA, /MARCADOR-A/)
  assert.doesNotMatch(informeA, /MARCADOR-B/)
  assert.match(informeB, /MARCADOR-B/)
  assert.doesNotMatch(informeB, /MARCADOR-A/)
  const descartes = path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')
  const texto = fs.readFileSync(descartes, 'utf8')
  assert.ok(texto.endsWith('\n'))
  const filas = texto.trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.equal(filas.length, 2)
  assert.deepEqual(filas.map((f) => f.texto).sort(), ['a.txt:1 · x — motivo A', 'suelto.txt:1 · x — motivo B'])
})

test('costosDeCuenta incluye el transcript modificado justo al empezar la corrida', () => {
  const config = temporal('costos-mtime-igual')
  const proyecto = path.join(config, 'projects', 'p')
  fs.mkdirSync(proyecto, { recursive: true })
  const desde = '2026-11-14T01:00:00.000Z'
  const escribir = (nombre, id) => {
    const ruta = path.join(proyecto, nombre)
    fs.writeFileSync(ruta, [
      { type: 'session-owner', timestamp: desde, accountUuid: 'cuenta-a' },
      { type: 'assistant', timestamp: desde, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1_000_000 } } },
    ].map((e) => JSON.stringify(e)).join('\n'))
    fs.utimesSync(ruta, new Date(desde), new Date(desde))
    return ruta
  }
  const propia = escribir('propia.jsonl', 'm1')
  escribir('ajena.jsonl', 'a1')
  // Opus: 4 USD por millón de entrada en cada una.
  assert.deepEqual(costosDeCuenta(config, propia, desde, '2026-11-14T02:00:00.000Z'), { propio: 4, total: 8 })
})

test('partesDe no reparte con un costo ajeno de exactamente el 5 %', () => {
  assert.equal(partesDe('5h +28 %', { propio: 95, total: 100 }), undefined)
  assert.deepEqual(partesDe('5h +28 %', { propio: 94, total: 100 }), { five_hour: 26.3 })
})

test('mapa nombra como grande un archivo de 300 líneas y no detalla los sueltos que suman justo el tope', () => {
  assert.equal(mapa([{ ruta: 'grande.js', lineas: 700 }, { ruta: 'exacto.js', lineas: 300 }, { ruta: 'chico.js', lineas: 100 }], 1000)[1], '- ./ — 1100 (3 archivos; grande.js 700, exacto.js 300)')
  assert.equal(mapa([{ ruta: 'README.md', lineas: 300 }, { ruta: 'src/a.js', lineas: 1 }], 300)[1], '- ./* — 300 (1 archivos sueltos)')
})

test('--informe --areas no guarda un descarte cuya cita no nombra un archivo', () => {
  const { dir, carpeta, iniciar, correr, agente } = auditoria('descarte-sin-archivo')
  iniciar()
  agente('v1', 'verificador', 'CONTEOS: 0 confirmados · 0 sin confirmar · 1 descartados\n## Descartadas\n- ./:1 — motivo')
  assert.match(correr(['--informe', '--areas']), /^INFORME: /)
  assert.equal(fs.existsSync(path.join(carpeta, 'auditorias', path.basename(dir), 'descartes.jsonl')), false)
})
