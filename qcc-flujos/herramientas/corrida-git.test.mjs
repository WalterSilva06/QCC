/** Tests de corrida.mjs: --diff, --arbol, --archivos y bordes. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { mapa, verificacionDe, arbolActual, motivoGit, memoriaDe, partesDe, descarteDe } from './corrida.mjs'
import { SCRIPT, lectura, temporal, git, repo, auditoria } from './corrida.comun.mjs'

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
