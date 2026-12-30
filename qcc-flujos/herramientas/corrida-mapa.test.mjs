/** Tests de corrida.mjs: límites, mapa, verificación, árbol y limpieza de --inicio. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { leer, resumen, lineaLimites, mapa, filasDe, mapaDe, verificacionDe, reglasDe, arbolActual } from './corrida.mjs'
import { SCRIPT, RESET_5H, lectura, temporal, git, repo } from './corrida.comun.mjs'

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
