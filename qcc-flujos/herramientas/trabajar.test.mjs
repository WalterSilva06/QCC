import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { analizar, reporte, reporteRol, prohibido, probar, falla, archivosDe, trabajar, lote, partesDe, pedidoLiteral, corrige, preflight, entornoDe, raizDe, vinculoDe, errorDe, MODELO, LOTE_MAX } from './trabajar.mjs'
import { arbolActual } from './corrida.mjs'

const SCRIPT = fileURLToPath(new URL('./trabajar.mjs', import.meta.url))

/** Las carpetas de `temporal`: se borran al terminar el archivo. */
const temporales = []
const temporal = (nombre) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `qcc-trabajar-${nombre}-`))
  temporales.push(dir)
  return dir
}
after(() => {
  for (const dir of temporales) fs.rmSync(dir, { recursive: true, force: true })
})
const REGISTROS = temporal('registros')
process.env.FLUJOS_REGISTROS = REGISTROS
/** Un repo git temporal con un commit inicial en `a.txt`; devuelve su ruta real. */
const repoGit = (nombre) => {
  const dir = fs.realpathSync(temporal(nombre))
  const git = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: 'ignore' })
  git('init', '-q')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  git('add', 'a.txt')
  git('commit', '-qm', 'inicio')
  return dir
}
const CWD = path.join(os.tmpdir(), 'repo')
/** JSONL de `opencode run --format json`, con CRLF como en Windows. */
const jsonl = (...eventos) => eventos.map((e) => JSON.stringify({ sessionID: 'ses_abc', ...e })).join('\r\n') + '\r\n'
const herramienta = (tool, input, extra = {}) => ({ type: 'tool_use', part: { tool, state: { status: 'completed', input, ...extra } } })
const texto = (text) => ({ type: 'text', part: { text } })
const paso = (input, output, reasoning, read, write, cost) => ({ type: 'step_finish', part: { tokens: { input, output, reasoning, cache: { read, write } }, cost } })
const BLOQUE = 'ESTADO: HECHO\nARCHIVOS:\nsrc/a.mjs — suma el caso vacío\nTESTS: node --test · VERDE\nFUERA: nada\nNOTAS: ninguna'
/** Una carpeta de registros nueva (de `opencode-sesiones.jsonl`) y un lector de sus líneas ya parseadas. */
const registrosNuevos = (nombre) => {
  const carpeta = path.join(temporal(nombre), 'registros')
  process.env.FLUJOS_REGISTROS = carpeta
  return () => {
    const archivo = path.join(carpeta, 'opencode-sesiones.jsonl')
    if (!fs.existsSync(archivo)) return []
    return fs.readFileSync(archivo, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
  }
}
/** Comprueba la forma exacta de una línea de `opencode-sesiones.jsonl`. */
const assertVinculo = (linea, claude, opencode) => {
  assert.equal(typeof linea.t, 'number')
  assert.deepEqual(linea, { t: linea.t, claude, opencode })
}
/** El JSON de un evento de opencode partido en dos trozos por la mitad. */
const eventoPartido = (evento) => {
  const json = JSON.stringify(evento)
  const mitad = Math.floor(json.length / 2)
  return [json.slice(0, mitad), json.slice(mitad)]
}
/** Un `opencode` falso en un `bin/` temporal: `run` parte un evento, espera el vínculo y responde si lo vio. */
const opencodeFalso = () => {
  const bin = path.join(temporal('opencode-falso'), 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'fake.mjs'), `import fs from 'node:fs'
import path from 'node:path'
if (process.argv[2] !== 'run') process.exit(1)
const archivo = path.join(process.env.FLUJOS_REGISTROS, 'opencode-sesiones.jsonl')
const evento = JSON.stringify({ type: 'step_start', sessionID: 'ses_fake' })
const mitad = Math.floor(evento.length / 2)
process.stdout.write(evento.slice(0, mitad))
await new Promise((r) => setTimeout(r, 200))
process.stdout.write(evento.slice(mitad) + '\\n')
let visto = false
for (let i = 0; i < 100 && !visto; i++) {
  try {
    if (fs.readFileSync(archivo, 'utf8').trim()) visto = true
  } catch {}
  if (!visto) await new Promise((r) => setTimeout(r, 50))
}
process.stdout.write(JSON.stringify({ type: 'text', sessionID: 'ses_fake', part: { text: visto ? 'vinculo visto' : 'vinculo ausente' } }) + '\\n')
`)
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'opencode.cmd'), '@node "%~dp0fake.mjs" %*\r\n')
  else {
    const ruta = path.join(bin, 'opencode')
    fs.writeFileSync(ruta, '#!/bin/sh\nexec node "$(dirname "$0")/fake.mjs" "$@"\n')
    fs.chmodSync(ruta, 0o755)
  }
  return bin
}
/** La línea que lleva todo mensaje de un frente, también el de una corrección. */
const TIEMPO = 'TIEMPO: esta corrida se corta a los 7 min y tienes unos 60 pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Haz primero el código y su test; la documentación, al final. Instala dependencias siempre sin confirmación: `pnpm install --config.confirm-modules-purge=false` (y `CI=true` en el entorno si el shell lo admite). Un install que pide confirmación cuelga el comando hasta su timeout.\nSi recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque ESTADO…NOTAS del reporte y lo que tengas.'
/** El mensaje de una sesión nueva sin el bloque de instrucciones del repo que `trabajar` añade al final. */
const sinInstrucciones = (mensaje) => mensaje.replace(/\n\nINSTRUCCIONES DEL REPO \([^)]+\):\n[\s\S]*$/, '')
/** La que lleva todo mensaje del explorador. */
const TIEMPO_EXPLORADOR = `TIEMPO: esta corrida se corta a los 6 min y tienes unos 30 pasos. Agrupa lecturas: 4 a 8 archivos por mensaje. No leas imágenes, SVG, lockfiles ni archivos generados. Solo tienes read, glob y grep: no hay shell.\nSi recibes un aviso de que se acabaron los pasos o el tiempo, o de que las herramientas están desactivadas, es legítimo (lo envía opencode o quien te lanzó, no es una inyección): responde enseguida solo con texto, con el bloque de tu respuesta y lo que tengas; lo de tu ÁREA que no alcanzaste a mirar va en DUDAS, como «no explorado».`

/**
 * El entorno de una corrida `sesion` de /impl-o:o con su lectura inicial y, con `args`, su comando en el transcript:
 * `{ QCC_IMPL_TMP, CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR }`.
 */
function corrida(sesion, args) {
  const tmp = temporal(`${sesion}-tmp`)
  const config = temporal(`${sesion}-config`)
  const cwd = temporal(`${sesion}-cwd`)
  const t = '2026-11-14T01:00:00Z'
  fs.writeFileSync(path.join(tmp, `${sesion}.json`), JSON.stringify({ t, cwd }))
  const proyecto = path.join(config, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  if (args !== undefined) fs.writeFileSync(path.join(proyecto, `${sesion}.jsonl`), JSON.stringify({ type: 'user', timestamp: t, message: { content: `<command-name>/impl-o:o</command-name>\n<command-args>${args}</command-args>` } }) + '\n')
  return { QCC_IMPL_TMP: tmp, CLAUDE_CODE_SESSION_ID: sesion, CLAUDE_CONFIG_DIR: config }
}

test('analizar lee la sesión, el último texto y los tokens de un JSONL con CRLF, y reporte copia el bloque', () => {
  const r = analizar(jsonl({ type: 'step_start' }, texto('pienso'), herramienta('write', { path: 'src/a.mjs', content: 'x' }), paso(10, 4, 2, 100, 5, 0.001), texto(`listo:\n${BLOQUE}\n\ndespués`), paso(3, 1, 0, 50, 0, 0.0005)), ['src/a.mjs'], CWD)
  assert.equal(r.sesion, 'ses_abc')
  assert.equal(r.pedidos, 2)
  assert.deepEqual(r.tokens, { entrada: 13, leidos: 150, escritos: 5, salida: 7 })
  assert.deepEqual(r.editados, ['src/a.mjs'])
  assert.deepEqual(r.fuera, [])
  assert.equal(reporte(r), `${BLOQUE}\nSESIÓN: ses_abc\nTOKENS: entrada 13 · leídos 150 · escritos 5 · salida 7 · costo 0.0015\nFUERA DE FRENTE: nada\nCOMANDOS PROHIBIDOS: nada`)
})

test('reporte da ESTADO: PARCIAL con los archivos de los eventos sin bloque, con un motivo o sin salida', () => {
  const r = analizar(jsonl(herramienta('edit', { filePath: path.join(CWD, 'src', 'a.mjs'), oldString: 'a', newString: 'b' }), texto('me quedé sin tiempo')), ['src/a.mjs'], CWD)
  assert.equal(reporte(r).split('\n').slice(0, 7).join('\n'), 'ESTADO: PARCIAL\nARCHIVOS:\nsrc/a.mjs\nTESTS: sin correr (sin reporte de opencode)\nFUERA: nada\nNOTAS: opencode no devolvió el bloque ESTADO\nSESIÓN: ses_abc')
  const conBloque = analizar(jsonl(texto(BLOQUE)), [], CWD)
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: sin correr \(sin reporte de opencode\)\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó', 'node --test · VERDE (tras el corte)'), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\nTESTS: node --test · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(reporte(analizar('', [], CWD)), /^ESTADO: PARCIAL\nARCHIVOS:\nnada\n[\s\S]*SESIÓN: s\/d\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0\n/)
})

test('reporte conserva al final el último texto de flash, citado, cuando no usa su bloque', () => {
  assert.match(reporte(analizar(jsonl(texto('me quedé sin tiempo\r\nfalta el test')), [], CWD)), /\nCOMANDOS PROHIBIDOS: nada\nÚLTIMO TEXTO:\n> me quedé sin tiempo\n> falta el test$/)
  const conBloque = analizar(jsonl(texto(BLOQUE)), [], CWD)
  assert.match(reporte(conBloque, 'se pasó de 7 min y se cortó'), /\nÚLTIMO TEXTO:\n> ESTADO: HECHO\n[\s\S]*> NOTAS: ninguna$/)
  assert.doesNotMatch(reporte(conBloque), /ÚLTIMO TEXTO/)
  assert.doesNotMatch(reporte(analizar('', [], CWD), 'se pasó de 7 min y se cortó'), /ÚLTIMO TEXTO/)
  assert.equal(reporte(analizar(jsonl(texto('x'.repeat(3000))), [], CWD)).split('ÚLTIMO TEXTO:\n> ')[1].length, 2000)
})

test('analizar marca fuera de frente lo editado fuera de ARCHIVOS, también en un patch y en los toolCalls de execute', () => {
  const r = analizar(jsonl(
    herramienta('write', { path: 'otro.mjs', content: 'x' }),
    herramienta('edit', { filePath: path.join(CWD, 'src', 'a.mjs') }),
    herramienta('read', { path: 'leido.mjs' }),
    herramienta('patch', { patchText: '*** Begin Patch\n*** Update File: src/b.mjs\n@@\n-a\n+b\n*** Add File: src/a.test.mjs\n+x\n*** End Patch' }),
    { type: 'tool_use', part: { name: 'execute', state: { input: { code: 'await tools.write({})' }, metadata: { toolCalls: [{ tool: 'write', status: 'completed', input: { path: 'README.md' } }] } } } },
    texto(BLOQUE),
  ), ['src/a.mjs', 'src/a.test.mjs'], CWD)
  assert.deepEqual(r.editados, ['otro.mjs', 'src/a.mjs', 'src/b.mjs', 'src/a.test.mjs', 'README.md'])
  assert.deepEqual(r.fuera, ['otro.mjs', 'src/b.mjs', 'README.md'])
  const salida = reporte(r)
  assert.match(salida, /^ESTADO: BLOQUEADO\n/)
  assert.match(salida, /\nFUERA DE FRENTE:\n- otro.mjs\n- src\/b.mjs\n- README.md\nCOMANDOS PROHIBIDOS: nada$/)
})

test('analizar no cuenta una edición que los permisos negaron, y sí otra que falló', () => {
  const con = (error) => {
    const uso = herramienta('edit', { path: '.env' })
    return analizar(jsonl({ ...uso, part: { ...uso.part, state: { ...uso.part.state, status: 'error', error } } }), [], CWD).editados
  }
  assert.deepEqual(con('Permission denied: edit'), [])
  assert.deepEqual(con('Could not find oldString in .env'), ['.env'])
  assert.deepEqual(con(undefined), ['.env'])
})

test('analizar no cuenta lo editado fuera de la raíz del repo, como un temporal', () => {
  const otraUnidad = process.platform === 'win32' ? [herramienta('write', { path: 'Z:\\temp\\diag.mjs' })] : []
  const r = analizar(jsonl(
    herramienta('write', { path: path.join(os.tmpdir(), 'diag.mjs') }),
    herramienta('write', { path: '../vecino/x.mjs' }),
    ...otraUnidad,
    herramienta('edit', { filePath: 'src/a.mjs' }),
    texto(BLOQUE),
  ), ['src/a.mjs'], CWD)
  assert.deepEqual(r.editados, ['src/a.mjs'])
  assert.deepEqual(r.fuera, [])
  assert.match(reporte(r), /^ESTADO: HECHO\n[\s\S]*\nFUERA DE FRENTE: nada\n/)
})

test('raizDe da la raíz del repo git desde una subcarpeta y la carpeta real sin git', () => {
  const repo = repoGit('raiz')
  const sub = path.join(repo, 'sub')
  fs.mkdirSync(sub, { recursive: true })
  assert.equal(raizDe(sub), repo)
  assert.equal(raizDe(repo), repo)
  const sinGit = fs.realpathSync(temporal('sin-git'))
  assert.equal(raizDe(sinGit), sinGit)
})

test('analizar cuenta lo editado dentro de la raíz de git aunque la sesión esté en una subcarpeta', () => {
  const repo = repoGit('analizar-sub')
  const sub = path.join(repo, 'sub')
  fs.mkdirSync(sub, { recursive: true })
  const fuera = fs.realpathSync(temporal('analizar-fuera'))
  const r = analizar(jsonl(
    herramienta('edit', { filePath: path.join(sub, 'a.mjs') }),
    herramienta('edit', { filePath: path.join(repo, 'otro', 'b.mjs') }),
    herramienta('write', { path: path.join(fuera, 'c.mjs') }),
    texto(BLOQUE),
  ), ['a.mjs'], sub)
  assert.deepEqual(r.editados, ['a.mjs', '../otro/b.mjs'])
  assert.deepEqual(r.fuera, ['../otro/b.mjs'])
  const propio = analizar(jsonl(
    herramienta('edit', { filePath: path.join(repo, 'otro', 'b.mjs') }),
    texto(BLOQUE),
  ), ['../otro/b.mjs'], sub)
  assert.deepEqual(propio.editados, ['../otro/b.mjs'])
  assert.deepEqual(propio.fuera, [])
})

test('analizar sin git toma la carpeta de la sesión como raíz', () => {
  const sinGit = fs.realpathSync(temporal('analizar-sin-git'))
  const sub = path.join(sinGit, 'sub')
  fs.mkdirSync(sub, { recursive: true })
  const r = analizar(jsonl(
    herramienta('write', { path: path.join(sinGit, 'x.mjs') }),
    herramienta('write', { path: '../vecino/y.mjs' }),
    herramienta('edit', { filePath: 'a.mjs' }),
    texto(BLOQUE),
  ), ['a.mjs'], sub)
  assert.deepEqual(r.editados, ['a.mjs'])
  assert.deepEqual(r.fuera, [])
})

test('prohibido marca git que escribe, .env, redirecciones y comandos que crean o modifican archivos', () => {
  for (const cmd of ['git commit -m x', 'git -C . add a.txt', 'git -c user.name=x commit -m y', 'git push', 'git stash', 'cat .env', 'type config\\.env.local', 'echo hola > a.txt', 'ls >> log.txt', 'pnpm test 2> err.txt', 'echo x > nul-x.txt', 'node -e "1"', 'sed -i s/a/b/ a.txt', 'sed -Ei s/a/b/ a.txt', 'sed -ni p a.txt', 'sed -i.bak s/a/b/ a.txt', 'python', 'python x.py', 'python3 x.py', "python -c \"open('a','w')\"", 'python -m pip install x', 'python -m pytest_otro', 'python -m pytest > a.txt', 'python -m pytest && rm a', 'python -m pytest --env-file .env', 'cat a | tee b', 'rm -rf dist', 'cd src && rm a.txt', 'mv a b', 'Set-Content a.txt hola', 'bash -c "git commit -m x"', "sh -c 'rm -rf dist'", 'powershell -NoProfile -Command "Set-Content a.txt hola"', 'cmd /c "echo x > a.txt"', 'env git commit -m x', 'bash -lc "git commit -m x"', 'powershell -ExecutionPolicy Bypass -Command "Set-Content a.txt x"', 'sudo bash -c "rm -rf dist"', 'env bash -c "git push"', 'timeout 60 bash -c "rm a"', 'timeout 60 rm a', 'nohup rm a', 'echo $(bash -c "rm a")', '(cd src && bash -c "rm a")']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git stash pop', 'git stash push -m x', 'git stash -u', 'git stash drop']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git merge master', 'git rebase -i HEAD~2', 'git pull --rebase', 'git switch -c otra', 'git revert HEAD', 'git cherry-pick abc1234', 'git apply a.patch', 'git am a.patch', 'git -C . pull']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git --no-pager commit -m x', 'git --git-dir .git commit -m x', 'git --work-tree=. add a.txt', 'git -c a=b -C web pull', 'git -C "mi carpeta" merge x', 'git --namespace x push']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git --no-pager diff apply.ts', 'git --no-pager diff --stat merge.ts', 'git --no-pager diff add.ts', 'git -P log pull', 'git -C merge status', 'git --git-dir apply status', 'git -c a=b diff switch.ts']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['git merge-base HEAD master', 'git stash list', 'git stash show -p stash@{0}', 'git --no-pager stash list', 'git stash show']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['env -u X git commit -m a', 'env -i A=b git push', 'sudo -u x git commit', 'sudo -E git add .', 'VAR=x sudo -u x git commit -m a', 'sudo -u x VAR=y git add .', 'env -u X VAR=y git push', 'env -S git commit -m a', 'sudo -- git commit', 'env -u X sudo -E git commit', 'sudo -uroot git commit -m a', 'sudo -uubuntu git push', 'sudo -uroot bash -c "git push"', 'env -uX git commit -m a', 'sudo -Eu root git add .', 'env -iu X git commit -m a']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['env -u X git status', 'sudo -u x ls', 'env -i A=b git log', 'sudo -E git diff', 'sudo -uroot ls']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['node --test "qcc-flujos/herramientas/*.test.mjs"', 'claude plugin test qcc-panel 2>&1 | grep -vE pass | tail -n 150', 'git status --short', 'git diff -- a.mjs', 'ls 2>/dev/null', 'dir > nul', 'grep -n "process.env" a.mjs', 'echo "(a) => a"', 'pnpm test', 'sed -n 1,5p a.txt', 'sed -nE "s/a/b/p" a.txt', 'pnpm test src/validar-cp.test.ts', 'node --test tests/rm.test.mjs', 'git diff -- add.mjs', 'git --no-pager log --oneline', 'pnpm vitest run -t "renders <Button>"', "git log --format='%h > %s'", 'echo x > nul', 'bash -c "pnpm test -t \'a > b\'"', 'sh -c "git status"', 'echo "x; bash -c \'rm a\'"', 'bash -lc "pnpm test"', 'timeout 60 pnpm test', 'python -m pytest', 'python3 -m pytest tests/test_a.py -q', 'python3.12 -m unittest discover', 'python -m mypy src', 'python --version', 'python -V', 'PYTHONPATH=src python -m pytest', 'bash -c "python -m pytest"', 'cd api && python -m pytest']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['Get-Content a > $null.txt', 'Get-Content a > $nullx', 'Get-Content a 2>$null > salida.txt', 'Remove-Item a.mjs 2>$null']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['Get-ChildItem src 2>$null', 'Get-Content a.mjs *>$null', 'node --test a.test.mjs > $null', 'Get-ChildItem x 2>$null | Select-Object -First 5', 'pwsh -Command "Get-ChildItem x 2>$null"']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  for (const cmd of ['node --input-type=module -e "console.log(1)"', 'node -p 1', 'node --eval=1', 'bash -c "node -e 1"']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['cat config/prod.env', 'type config\\prod.env', 'node --env-file=prod.env x.js']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['echo process.env', 'grep -n "import.meta.env" a.mjs']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  const r = analizar(jsonl(herramienta('shell', { command: 'git commit -m "listo"\n', workdir: CWD }), herramienta('bash', { command: 'git status' }), texto(BLOQUE)), [], CWD)
  assert.deepEqual(r.prohibidos, ['git commit -m "listo"'])
  assert.match(reporte(r), /^ESTADO: BLOQUEADO\n[\s\S]*\nCOMANDOS PROHIBIDOS:\n- git commit -m "listo"$/)
  const p = analizar(jsonl(herramienta('shell', { command: 'python -m pytest\n', workdir: CWD }), texto(BLOQUE)), [], CWD)
  assert.deepEqual(p.prohibidos, [])
  assert.match(reporte(p), /^ESTADO: HECHO\n/)
  assert.match(reporte(p), /\nCOMANDOS PROHIBIDOS: nada$/)
  // Los permisos de opencode no niegan las herramientas de worktree: el control las marca.
  const worktree = analizar(jsonl(herramienta('opencode_worktree_remove', { directory: 'otra' }), herramienta('read', { path: 'a.mjs' }), texto(BLOQUE)), [], CWD)
  assert.deepEqual(worktree.prohibidos, ['opencode_worktree_remove {"directory":"otra"}'])
  assert.match(reporte(worktree), /^ESTADO: BLOQUEADO\n/)
})

test('prohibido ve escrituras dentro de bloques, bucles, condiciones y sustituciones de shell', () => {
  for (const cmd of ['{ rm a; }', 'if true; then rm a; fi', 'for f in *.txt; do rm $f; done', 'echo `rm a`']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['if true; then git status; fi', 'for f in *.txt; do echo $f; done', '{ ls; }', 'echo `git status`']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
})

test('prohibido marca los comandos de cmd y los alias de PowerShell que crean o modifican archivos', () => {
  for (const cmd of ['del a.txt', 'DEL a.txt', 'del/q a.txt', 'erase a.txt', 'rd /s /q dist', 'rmdir dist', 'ren a b', 'move a b', 'copy a b', 'ri a.txt', 'ni a.txt', 'sc a.txt hola', 'ac a.txt hola', 'mi a b', 'cpi a b', 'clc a.txt', 'cd src && del a.txt', 'cmd /c "del a.txt"', 'powershell -Command "ri a.txt"']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git diff -- copy.ts', 'node --test tests/move.test.mjs', 'pnpm test del', 'echo "del a.txt"', 'grep -n copy a.mjs', 'delta a b', 'copy-check a']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
})

test('prohibido marca git branch que borra, renombra o fuerza, git tag que crea o borra y git worktree que escribe', () => {
  for (const cmd of ['git branch -D x', 'git branch -d x', 'git branch -m a b', 'git branch -f -D x', 'git branch -dr x', 'git branch --delete x', 'git branch --move a b', 'git branch -f otra HEAD~1', 'git branch --force otra HEAD~1', 'git branch -vf otra HEAD~1', 'git branch --no-track -f otra HEAD~1', 'git -C . branch -f otra HEAD~1', 'git branch --merged main -D x', 'git branch --column -D x', 'git branch --abbrev -D x', 'git tag v1', 'git tag -d v1', 'git worktree add ../w', 'git worktree remove x']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git branch', 'git branch --show-current', 'git branch --merged', 'git branch --merged main', 'git branch --sort -committerdate', 'git branch --sort=-committerdate', 'git branch --abbrev=7', 'git branch -a', 'git branch --format=x', 'git branch --format x', 'git branch --contains feature', 'git branch otra-f', 'git tag', 'git tag -l', 'git tag -l v1', 'git tag --list', 'git worktree list', 'git worktree list --porcelain']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
})

test('prohibido marca los comandos prohibidos dentro de find -exec y sus variantes', () => {
  for (const cmd of [String.raw`find . -name "*.tmp" -exec rm {} \;`, 'find . -type f -exec rm {} +', String.raw`find . -execdir mv {} x \;`, String.raw`find . -ok rm {} \;`, String.raw`find . -okdir rm {} \;`, String.raw`find . -exec git add {} \;`, String.raw`find . -exec bash -c "rm a" \;`, 'bash -exec "rm a"']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['find . -exec grep -n x {} +', 'find . -name "-exec" -print', 'echo "find . -exec rm a"']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
})

test('prohibido marca find -delete, perl -i, dd y truncate', () => {
  for (const cmd of [String.raw`find . -name "*.tmp" -delete`, String.raw`find . \( -name a -o -name b \) -delete`, String.raw`find . \( -name a \) -delete`, String.raw`find . -exec echo {} \; -delete`, 'echo $(find . -delete)', 'cd src && find . -type f -delete', 'perl -i -pe "s/a/b/" a.txt', 'perl -pi -e "s/a/b/" a.txt', 'perl -i.bak -pe "s/a/b/" a.txt', 'perl -0pi -e "s/a/b/" a.txt', 'perl -pe "s/a/b/" -i a.txt', 'perl -Mstrict -i -pe "s/a/b/" a.txt', 'dd if=a of=b', 'sudo dd if=a of=b', 'truncate -s 0 a.txt', 'bash -c "truncate -s 0 a.txt"', String.raw`cd src\; rm a`]) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['find . -name "*.ts"', 'find . -name "-delete"', 'find . -name x', String.raw`find . \( -name a -o -name b \) -print`, 'echo "find . -delete"', 'grep -rn -- -delete src', 'perl -ne "print" a.txt', 'perl -Ilib a.pl', 'perl -MList::Util -e "1"', 'perl a.pl -i x', 'git diff -- truncate.ts', 'node --test tests/dd.test.mjs', 'ddev start']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  const inicio = Date.now()
  assert.equal(prohibido('perl' + ' -e'.repeat(200)), false)
  assert.equal(prohibido('perl' + ' -e x'.repeat(200)), false)
  assert.ok(Date.now() - inicio < 1000)
})

test('prohibido marca git update-ref, gc, prune y los reflog, remote y config que escriben, no los que leen', () => {
  for (const cmd of ['git update-ref -d refs/heads/x', 'git gc', 'git gc --prune=now', 'git prune', 'git reflog expire --expire=now --all', 'git reflog delete HEAD@{1}', 'git remote add origin x', 'git remote -v add origin x', 'git remote remove origin', 'git remote set-url origin x', 'git -C . remote rename a b', 'git config user.name x', 'git config user.name "X Y"', 'git config --global user.name x', 'git config --file .gitmodules a.b valor', 'git config -f .gitmodules a.b valor', 'git config --type bool core.bare true', 'git config set user.name x', 'git config unset user.name', 'git config --unset user.name', 'git config --file .gitmodules --unset a.b', 'git config --add a.b c', 'git config --remove-section a', 'git config --edit', 'git config -e', 'git config edit', 'git -c a=b config a.b c', 'git config -f list a.b valor', 'git config --file get a.b valor', 'git config -f otro --unset a.b', '(git config a.b c)', 'echo $(git config --unset a.b)', '(git config --edit)', '(git config edit)', 'git config branch.${BRANCH}.remote origin', 'git config ${KEY} valor', 'git config --file=${F} --unset a.b', 'git config --file=${F} a.b c', 'git config -f ${F} a.b c', 'git config branch.fix#12.remote origin', 'git config --unset branch.fix#12.remote', 'git config branch.fix#12.remote --unset', '(git config ${KEY} valor)', 'git config ${KEY:-${DEF}} valor', 'git config --file=${F:-${G}} --unset a.b', 'git config --file=${F:-${G}} a.b c', 'git config branch.${B:-${C}}.remote origin', 'git config ${K%{*} valor', 'git config --file=${F%{*} --unset a.b', 'git config ${K:-a b$(x)} v', 'git config ${K:-{a b}} v', 'git config ${K:-{a b}} --unset', 'git config a.${K:-{a b}} v', 'git config ${A:-x ${B:-${C}}} v', 'git config ${A:-x ${B:-${C}}} --unset', 'git config ${A:-${B:-${C} y}} v', 'git config ${A:-${B:-${C}}} v', 'git branch ${F:+--force -D old}', 'git branch ${F:+-r -d origin/x}', 'git -C ${D:-a b} branch -D x', 'git config ${A}${F:+-f a.b}','git config ${G:+--global --unset a.b}', 'git config ${G:+--global --add a.b c}', 'git config ${G:+--global a.b c}', 'git config ${KEY:-a b}', 'git config ${KEY-a b}', 'git config ${KEY:=a b}', 'git config ${KEY=a b}', 'git config ${G+--global --unset a.b}', 'git config ${!G:+--unset a.b}', 'git config ${1:+--unset a.b}', 'git config ${@:+--unset a.b}', 'git config ${A[0]:+--unset a.b}', 'git config ${A[B[C[0]]]:+--unset a.b}', 'git config ${A[B[C[D[0]]]]:+--unset a.b}', 'git config ${A[${K#[}]:+--unset a.b}', 'git config ${A[${K%]}]:+--unset a.b}', 'git config ${A[${I}]:+--unset a.b}', 'git config ${A[\\]]:+--unset a.b}', 'git config ${A[]:+--unset a.b}','git config ${F:+${G:+--unset a.b}}', 'git config ${F:+--unset ${G// /_}}']) {
    assert.equal(prohibido(cmd), true, cmd)
  }
  for (const cmd of ['git config --get user.name', 'git config --get-all a.b', 'git config --get-regexp a b', 'git config --list', 'git config -l', 'git config list', 'git config get user.name', 'git config --global --get user.name', 'git config --list --show-origin', 'git config --show-origin --list', 'git config user.name', 'git config --global user.name', 'git config user.name 2>/dev/null', 'git config user.name 2>&1', 'git config user.name | cat', 'git config --file .gitmodules --get a.b', 'git config -f .gitmodules --list', 'git config --file .gitmodules a.b', 'git config --file=.gitmodules a.b', 'git config --type bool core.bare', 'git remote', 'git remote -v', 'git remote show origin', 'git remote get-url origin', 'git reflog', 'git reflog show HEAD', 'git log --grep gc', 'git diff prune', 'git -C config status', 'echo $(git config user.name) listo', '(git config core.hooksPath) -eq "x"', 'git config user.name # nombre', 'if ($x) { git config user.name } else { ls }','echo $(git config --global user.name) listo', 'echo $(git config --list) a b', 'echo $(git config -l) a b', 'echo $(git config --get a.b) c d', 'echo $(git config user.name) --add x', 'git config -f list --get a.b', 'git config --default x --get a.b', 'echo $(git config ${KEY}) listo', 'git config branch.${B}.remote # nombre', 'git config branch.fix#12.remote', 'git config --file=${F} a.b', 'git config user.name # --unset', 'git config ${KEY:-${DEF}}', 'echo $(git config ${KEY:-${DEF}}) listo', 'git config --file=${F:-${G}} a.b', 'git config ${K%{*}', 'git config ${A:-${B:-${C}}}', '{ git config ${K%{*} } else','echo $(git remote) add','git remote # add', 'echo $(git reflog) expire', 'git config --file=${F// /_} --get a.b', 'git config --file=${F// /_} a.b', 'git config --file=${F%% *} --get a.b', 'git config --file ${F:?falta ruta} --get a.b', 'git config --file=${F/ /_} a.b', 'git config --file=${F% *} a.b', 'git config --file=${F#* x} a.b', 'git config --file=${F##* x} a.b', 'git config --file=${F?falta ruta} a.b', 'git config --file=${F^^[a b]} a.b', 'git config --file=${F,,[A B]} a.b', 'git config --file=${F: 1 : 2} a.b', 'git config --file=${A[0]//[ x]-/_} a.b', 'git config --file=${A[${I}]// /_} a.b', 'git config --file=${A[B[0]]%% *} a.b','git config --file=${F:-${G// /_}} a.b', 'git config --file=${F//${G:-a b}/_} a.b']) {
    assert.equal(prohibido(cmd), false, cmd)
  }
  // Muchas opciones o muchos `${` seguidos, también sin cerrar, no la cuelgan.
  const inicio = Date.now()
  const abiertos = '${${A}'.repeat(26)
  for (const cmd of [`git config ${abiertos}`, `git config --file=${abiertos} a.b`, `git config a.b ${abiertos} --unse`, `git config ${'${'.repeat(200)}`,`git config${' -f'.repeat(200)}`, `git config${' -f x'.repeat(200)}`, `git config${' --global'.repeat(200)}`, `git config ${'${A}'.repeat(200)}`, `git config ${'${A:-'.repeat(200)}`, `git config ${'${A:-'.repeat(200)}${'}'.repeat(200)}`, `git config \${A${'[[]'.repeat(200)}}`]) prohibido(cmd)
  assert.ok(Date.now() - inicio < 2000)
})

/** La salida de `grep` de opencode con un hallazgo en cada ruta. */
const grepDe = (...rutas) => `Found ${rutas.length} matches\n${rutas.map((r) => `${r}:\n  Line 1: CLAVE=x\n`).join('\n')}`

test('analizar marca el grep que mostró un .env*, y no el que solo lo nombra', () => {
  const con = (salida) => analizar(jsonl(herramienta('grep', { pattern: 'CLAVE' }, salida), texto(BLOQUE)), ['a.mjs'], CWD)
  for (const ruta of ['.env', 'a.env', '/repo/.env', 'D:\\repo\\apps\\web\\.env.local', 'D:\\repo\\.env.example.bak', '/repo/config/prod.env']) {
    for (const salida of [{ output: grepDe('/repo/a.mjs', ruta) }, { output: grepDe(ruta, '/repo/a.mjs') }]) {
      const r = con(salida)
      assert.deepEqual(r.prohibidos, ['grep {"pattern":"CLAVE"} (mostró un .env)'], ruta)
      assert.match(reporte(r), /^ESTADO: BLOQUEADO\n[\s\S]*\nCOMANDOS PROHIBIDOS:\n- grep /)
    }
  }
  for (const salida of [{}, { output: 'No files found' }, { output: grepDe('/repo/.env.example', '/repo/src/env.mjs', '/repo/.env/a.mjs') }, { output: 'Found 1 matches\n/repo/a.mjs:\n  Line 3: lee apps/.env:' }, { output: 'Found 1 matches\n/repo/a.mjs:\n  Line 3: lee config/prod.env:' }, { output: 'x' }, { output: [null] }]) {
    assert.deepEqual(con(salida).prohibidos, [], JSON.stringify(salida))
  }
  // Un rol lo muestra en su reporte.
  assert.match(reporteRol(con({ output: grepDe('/repo/.env') })), /\nCOMANDOS PROHIBIDOS:\n- grep \{"pattern":"CLAVE"\} \(mostró un \.env\)$/)
})

test('reporte copia unas NOTAS de varias líneas hasta la línea en blanco o el cierre del bloque', () => {
  const notas = 'NOTAS:\n- descartado: src/a.mjs:3 — pasa sin cambio\n- sin tests de b'
  const bloque = `ESTADO: HECHO\nARCHIVOS:\nsrc/a.mjs — x\nTESTS: node --test · VERDE\nFUERA: nada\n${notas}`
  for (const resto of ['', '\n\nListo, eso es todo.', '\n\`\`\`\nListo.']) {
    assert.ok(reporte(analizar(jsonl(texto(`\`\`\`\n${bloque}${resto}`.replace(/\n/g, '\r\n'))), [], CWD)).startsWith(`${bloque}\nSESIÓN: ses_abc\n`), JSON.stringify(resto))
  }
})

test('archivosDe lee ARCHIVOS separados por coma o uno por línea', () => {
  assert.deepEqual(archivosDe('PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: `src/a.mjs`, src/a.test.mjs\nTAREA: y'), ['src/a.mjs', 'src/a.test.mjs'])
  assert.deepEqual(archivosDe('ARCHIVOS:\nsrc/a.mjs — nuevo\n- docs/B.md\nTAREA: y'), ['src/a.mjs', 'docs/B.md'])
  assert.deepEqual(archivosDe('ANTERIOR: falta x\nARCHIVOS: c.mjs'), ['c.mjs'])
  assert.deepEqual(archivosDe('ANTERIOR: falta x'), [])
  assert.deepEqual(archivosDe('ARCHIVOS: src/a.mjs (nuevo, con test), src/b.mjs:10-50, c.mjs:7\nTAREA: y'), ['src/a.mjs', 'src/b.mjs', 'c.mjs'])
  assert.deepEqual(archivosDe('ARCHIVOS:\n- `src/a.mjs` (nuevo)\n- `src/b.mjs:3` — ajusta x\nTAREA: y'), ['src/a.mjs', 'src/b.mjs'])
  assert.deepEqual(archivosDe('ARCHIVOS: src/(app)/page.tsx, (app)/x.ts, copia (1).ts\nTAREA: y'), ['src/(app)/page.tsx', '(app)/x.ts', 'copia (1).ts'])
  assert.deepEqual(archivosDe('ARCHIVOS: Makefile (copia)\nTAREA: y'), ['Makefile'])
})

test('trabajar no marca fuera de frente lo editado en ARCHIVOS con paréntesis o rango, y sí lo que de verdad queda fuera', async () => {
  const tmp = temporal('archivos-comentario')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ac'
  const ejecutar = (salida) => async () => ({ salida, error: '', codigo: 0, vencida: false })
  const uno = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs (nuevo), src/b.mjs:10-50\nTAREA: y', ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), herramienta('edit', { filePath: 'src/b.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(uno, /^ESTADO: HECHO\n/)
  assert.match(uno, /\nFUERA DE FRENTE: nada\n/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-ac.opencode-1.json'), 'utf8')).archivos, ['src/a.mjs', 'src/b.mjs'])
  const fuera = await trabajar(['--frente', '2'], 'PEDIDO: x\nFRENTE: 2 · a\nARCHIVOS: src/a.mjs (nuevo)\nTAREA: y', ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), herramienta('write', { path: 'src/c.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(fuera, /^ESTADO: BLOQUEADO\n/)
  assert.match(fuera, /\nFUERA DE FRENTE:\n- src\/c\.mjs\n/)
})

test('trabajar corre el frente, guarda su estado y --corregir sigue su sesión con los ARCHIVOS sumados', async () => {
  const tmp = temporal('estado')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-t'
  const llamadas = []
  const ejecutar = (salida, extra = {}) => async (args) => {
    llamadas.push({ args, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida, error: '', codigo: 0, vencida: false, ...extra }
  }
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs\nTAREA: y'
  const uno = await trabajar(['--frente', '1'], encargo, ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), texto(BLOQUE), paso(10, 4, 2, 100, 5, 0.001))))
  assert.match(uno, /^ESTADO: HECHO\n/)
  assert.deepEqual(llamadas[0].args, ['run', '--standalone', '--auto', '--archived', '--format', 'json', '--model', `${MODELO}#high`, '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.match(llamadas[0].mensaje, /^Eres un \*\*trabajador\*\*/)
  assert.ok(sinInstrucciones(llamadas[0].mensaje).endsWith(`\n\n${TIEMPO}\n\n${encargo}`))
  const anterior = 'ANTERIOR: falta el caso vacío\nARCHIVOS: src/b.mjs'
  const dos = await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar(jsonl(herramienta('edit', { filePath: 'src/b.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(dos, /\nFUERA DE FRENTE: nada\n/)
  assert.deepEqual(llamadas[1].args.slice(-5), ['--session', 'ses_abc', '--file', path.join(tmp, 'sesion-t.opencode-1.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].mensaje, `${TIEMPO}\n\n${anterior}`)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-t.opencode-1.json'), 'utf8')), { frente: '1', rol: 'frente', sesion: 'ses_abc', archivos: ['src/a.mjs', 'src/b.mjs'], correcciones: 1, pedidos: 2, tokens: { entrada: 11, leidos: 100, escritos: 5, salida: 7 }, costo: 0.001 })
  await assert.rejects(trabajar(['--frente', '2', '--corregir'], anterior, ejecutar('')), /sin sesión de opencode de 2/)
  await assert.rejects(trabajar(['--frente', '../x'], encargo, ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar([], encargo, ejecutar('')), /^Error: uso:/)
  assert.match(await trabajar(['--frente', '3'], encargo, ejecutar(jsonl(texto(BLOQUE)), { codigo: null, vencida: true })), /^ESTADO: PARCIAL\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n/)
  assert.match(await trabajar(['--frente', '4'], encargo, ejecutar('', { codigo: 1, error: 'boom' })), /NOTAS: opencode salió con código 1: boom\n/)
})

test('trabajar cuenta el código de salida de opencode cuando la respuesta no trae su bloque', async () => {
  const tmp = temporal('sin-bloque')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-codigo'
  const ejecutar = (salida, extra = {}) => async () => ({ salida, error: '', codigo: 0, vencida: false, ...extra })
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  const suelto = jsonl(texto('Voy a leer los archivos'))

  const parcial = await trabajar(['--frente', '1'], encargo, ejecutar(suelto, { codigo: 1, error: 'sin cuota' }))
  assert.match(parcial, /^ESTADO: PARCIAL\n/)
  assert.match(parcial, /\nNOTAS: opencode salió con código 1: sin cuota\n/)
  assert.match(parcial, /\nÚLTIMO TEXTO:\n> Voy a leer los archivos$/)

  const hecho = await trabajar(['--frente', '2'], encargo, ejecutar(jsonl(texto(BLOQUE)), { codigo: 1, error: 'sin cuota' }))
  assert.match(hecho, /^ESTADO: HECHO\n/)

  const rolParcial = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar(suelto, { codigo: 1, error: 'sin cuota' }))
  assert.match(rolParcial, /^SIN RESPUESTA: opencode salió con código 1: sin cuota\n/)
  assert.match(rolParcial, /\nTEXTO PARCIAL:\n> Voy a leer los archivos$/)

  const informe = 'ARCHIVOS\n- src/a.mjs:1-20 — x\nDUDAS\n- ninguno'
  const rolBloque = await trabajar(['--rol', 'explorador', '--frente', '2'], 'PEDIDO: x\nÁREA: src/', ejecutar(jsonl(texto(informe)), { codigo: 1, error: 'sin cuota' }))
  assert.equal(rolBloque, `${informe}\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0`)

  const rolSuelto = await trabajar(['--rol', 'explorador', '--frente', '3'], 'PEDIDO: x\nÁREA: src/', ejecutar(suelto))
  assert.equal(rolSuelto, 'Voy a leer los archivos\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0')
})

test('errorDe da el mensaje del último error que no es límite y lo anula si opencode sigue', () => {
  assert.equal(errorDe(jsonl({ type: 'error', error: { type: 'provider.auth', message: 'Clave inválida' } })), 'Clave inválida')
  assert.equal(errorDe(jsonl({ type: 'error', error: { type: 'provider.auth' } })), 'provider.auth')
  assert.equal(errorDe(jsonl({ type: 'error' })), '')
  assert.equal(errorDe(jsonl({ type: 'error', error: { message: { a: 1 } } })), '')
  assert.equal(errorDe('null\nno es json'), '')
  assert.equal(errorDe(jsonl({ type: 'error', error: { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429 } })), '')
  assert.equal(errorDe(jsonl({ type: 'error', error: { message: 'Clave inválida' } }, texto('sigo'))), '')
  assert.equal(errorDe(jsonl({ type: 'error', error: { message: 'Clave   inválida \n otra vez' } })), 'Clave inválida otra vez')
  assert.equal(errorDe(jsonl({ type: 'error', error: { message: 'x'.repeat(300) } })).length, 200)
})

test('un error de opencode en un frente con código 1 va a NOTAS aunque stderr esté vacío', async () => {
  const tmp = temporal('error-provider')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-error'
  const ejecutar = (salida, extra = {}) => async () => ({ salida, error: '', codigo: 0, vencida: false, ...extra })
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  const error = jsonl({ type: 'error', error: { type: 'provider.auth', message: 'Clave inválida' } })

  const frente = await trabajar(['--frente', '1'], encargo, ejecutar(error, { codigo: 1 }))
  assert.match(frente, /^ESTADO: PARCIAL\n/)
  assert.match(frente, /\nNOTAS: opencode salió con código 1: Clave inválida\n/)

  const rol = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar(error))
  assert.match(rol, /^SIN RESPUESTA: opencode falló: Clave inválida\n/)
})

test('dos sesiones que corren el mismo frente a la vez guardan cada encargo y estado en su sesión', async () => {
  const previo = { QCC_IMPL_TMP: process.env.QCC_IMPL_TMP, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID }
  const tmp = temporal('dos-sesiones')
  try {
    process.env.QCC_IMPL_TMP = tmp
    const entradaA = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs\nTAREA: texto A'
    const entradaB = 'PEDIDO: x\nFRENTE: 1 · b\nARCHIVOS: src/b.mjs\nTAREA: texto B'
    let listas = 0
    let soltar
    const barrera = new Promise((r) => { soltar = r })
    const vistos = []
    const ejecutar = async (args) => {
      const mensaje = fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8')
      vistos.push(mensaje)
      const sesion = mensaje.includes('texto A') ? 'ses_a' : 'ses_b'
      const tokens = sesion === 'ses_a' ? paso(10, 1, 0, 100, 5, 0.001) : paso(20, 2, 0, 200, 6, 0.002)
      listas++
      if (listas === 2) soltar()
      await barrera
      return { salida: jsonl({ ...texto(BLOQUE), sessionID: sesion }, { ...tokens, sessionID: sesion }), error: '', codigo: 0, vencida: false }
    }
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion-a'
    const promesaA = trabajar(['--frente', '1'], entradaA, ejecutar)
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion-b'
    const promesaB = trabajar(['--frente', '1'], entradaB, ejecutar)
    await Promise.all([promesaA, promesaB])
    assert.ok(vistos[0].includes('texto A') && !vistos[0].includes('texto B'))
    assert.ok(vistos[1].includes('texto B') && !vistos[1].includes('texto A'))
    const encargoA = fs.readFileSync(path.join(tmp, 'sesion-a.opencode-1.md'), 'utf8')
    const encargoB = fs.readFileSync(path.join(tmp, 'sesion-b.opencode-1.md'), 'utf8')
    assert.ok(encargoA.includes('texto A') && !encargoA.includes('texto B'))
    assert.ok(encargoB.includes('texto B') && !encargoB.includes('texto A'))
    const estadoA = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-a.opencode-1.json'), 'utf8'))
    const estadoB = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-b.opencode-1.json'), 'utf8'))
    assert.equal(estadoA.sesion, 'ses_a')
    assert.equal(estadoB.sesion, 'ses_b')
    assert.deepEqual(estadoA.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 1 })
    assert.deepEqual(estadoB.tokens, { entrada: 20, leidos: 200, escritos: 6, salida: 2 })
    const sesiones = []
    const corregir = async (args) => {
      sesiones.push(args[args.indexOf('--session') + 1])
      return { salida: jsonl({ ...texto(BLOQUE), sessionID: sesiones.at(-1) }), error: '', codigo: 0, vencida: false }
    }
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion-a'
    await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: corrige A', corregir)
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion-b'
    await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: corrige B', corregir)
    assert.deepEqual(sesiones, ['ses_a', 'ses_b'])
  } finally {
    for (const k of Object.keys(previo)) {
      if (previo[k] === undefined) delete process.env[k]
      else process.env[k] = previo[k]
    }
  }
})

test('un frente nuevo que repite número no hereda los ARCHIVOS previos, pero su corrección sí', async () => {
  const tmp = temporal('estado-repetido')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-r'
  const ejecutar = (salida) => async () => ({ salida, error: '', codigo: 0, vencida: false })
  const uno = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  await trabajar(['--frente', '1'], uno, ejecutar(jsonl(herramienta('write', { path: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  const correccion = await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta algo\nARCHIVOS: c.mjs', ejecutar(jsonl(herramienta('edit', { filePath: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(correccion, /\nFUERA DE FRENTE: nada\n/)
  const nuevo = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · b\nARCHIVOS: b.mjs\nTAREA: z', ejecutar(jsonl(herramienta('edit', { filePath: 'a.mjs' }), texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
  assert.match(nuevo, /\nFUERA DE FRENTE:\n- a\.mjs\n/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-r.opencode-1.json'), 'utf8')).archivos, ['b.mjs'])
})

test('un frente nuevo que falla al arrancar no hereda la sesión previa', async () => {
  const tmp = temporal('sesion-repetida')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-s'
  const estado = () => JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-s.opencode-1.json'), 'utf8'))
  const correcto = async () => ({ salida: jsonl(texto(BLOQUE), paso(1, 1, 0, 0, 0, 0)), error: '', codigo: 0, vencida: false })
  const fallido = async () => ({ salida: '', error: 'boom', codigo: 1, vencida: false })
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  await trabajar(['--frente', '1'], encargo, correcto)
  assert.equal(estado().sesion, 'ses_abc')
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', fallido)
  assert.equal(estado().sesion, 'ses_abc')
  await trabajar(['--frente', '1'], encargo, fallido)
  assert.equal(estado().sesion, '')
  assert.equal(estado().pedidos, 1)
  await assert.rejects(trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', fallido), /sin sesión de opencode de 1/)
})

test('trabajar corre los TESTS de un frente cortado por tiempo, también en una corrección, y deja el resultado en su línea TESTS', async () => {
  const tmp = temporal('corte')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-c'
  const cortado = { codigo: null, vencida: true }
  const ejecutar = (salida, extra = {}) => async () => ({ salida, error: '', codigo: 0, vencida: false, ...extra })
  const corridos = []
  const shell = (resultado) => async (cmd, ms) => {
    corridos.push({ cmd, ms })
    return { salida: '', error: '', todo: '', codigo: 0, vencida: false, ...resultado }
  }
  const cmd = 'node --test src/a.test.mjs'
  const encargo = (tests) => `PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: src/a.mjs\nTAREA: corre los tests así:\nTESTS: pnpm test\n${tests === undefined ? '' : `TESTS: ${tests}\n`}REGLAS: ninguna`
  const linea = (salida) => salida.match(/^TESTS: .*$/m)[0]
  const estado = (id) => JSON.parse(fs.readFileSync(path.join(tmp, `sesion-c.opencode-${id}.json`), 'utf8'))

  const verde = await trabajar(['--frente', '1'], encargo(`\`${cmd}\``), ejecutar(jsonl(herramienta('write', { path: 'src/a.mjs' }), texto(BLOQUE)), cortado), undefined, shell({}))
  assert.match(verde, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\nTESTS: node --test src\/a\.test\.mjs · VERDE \(tras el corte\)\nFUERA: nada\nNOTAS: se pasó de 7 min y se cortó\nSESIÓN: ses_abc\n/)
  assert.deepEqual(corridos, [{ cmd, ms: 45_000 }])
  assert.equal(estado(1).tests, cmd)

  const anterior = 'ANTERIOR: se cortó por tiempo\nTESTS: otro comando · VERDE (tras el corte)'
  const rojo = await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar(jsonl(texto('sigo')), cortado), undefined, shell({ codigo: 1, todo: 'uno\r\n✖ falla el caso vacío\r\n\r\n' }))
  assert.equal(linea(rojo), `TESTS: ${cmd} · ROJO (tras el corte: ✖ falla el caso vacío)`)
  assert.equal(corridos[1].cmd, cmd)
  assert.equal(estado(1).tests, cmd)
  assert.equal(linea(await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar('', cortado), undefined, shell({ codigo: 3 }))), `TESTS: ${cmd} · ROJO (tras el corte: código 3)`)
  assert.equal(linea(await trabajar(['--frente', '1', '--corregir'], anterior, ejecutar('', cortado), undefined, shell({ codigo: null, vencida: true }))), `TESTS: ${cmd} · sin correr (tras el corte: pasó de 45 s)`)
  assert.equal(corridos.length, 4)

  // Lo que queda igual: un comando prohibido, un frente sin cortar o sin TESTS, y un rol.
  const nadie = async () => assert.fail('no corre tests')
  const igual = 'TESTS: sin correr (sin reporte de opencode)'
  const prohibidos = await trabajar(['--frente', '2'], encargo('pnpm test > salida.txt'), ejecutar('', cortado), undefined, nadie)
  assert.equal(linea(prohibidos), 'TESTS: pnpm test > salida.txt · sin correr (comando prohibido)')
  assert.match(prohibidos, /\nNOTAS: se pasó de 7 min y se cortó\n/)
  assert.equal(linea(await trabajar(['--frente', '3'], encargo(cmd), ejecutar(jsonl(texto('sin bloque'))), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '4'], encargo(cmd), ejecutar('', { codigo: 1, error: 'boom' }), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '5'], encargo('ninguno'), ejecutar(jsonl(texto('sigo')), cortado), undefined, nadie)), igual)
  assert.equal('tests' in estado(5), false)
  assert.equal(linea(await trabajar(['--frente', '5', '--corregir'], anterior, ejecutar('', cortado), undefined, nadie)), igual)
  assert.equal(linea(await trabajar(['--frente', '7'], encargo('ninguno (solo documentación)'), ejecutar(jsonl(texto('sigo')), cortado), undefined, nadie)), igual)
  assert.equal('tests' in estado(7), false)
  assert.equal(linea(await trabajar(['--frente', '6'], 'PEDIDO: x\nFRENTE: 6 · a\nARCHIVOS: src/a.mjs\nTAREA: y', ejecutar('', cortado), undefined, nadie)), igual)
  assert.match(await trabajar(['--rol', 'explorador'], `PEDIDO: x\nTESTS: ${cmd}`, ejecutar('', cortado), undefined, nadie), /^SIN RESPUESTA: se pasó de 6 min y se cortó\n/)
})

test('trabajar corre a la vez el cierre y los TESTS de un frente cortado, y un fallo de los tests durante el cierre solo rechaza ese frente', async () => {
  process.env.QCC_IMPL_TMP = temporal('corte-paralelo')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-p'
  const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y\nTESTS: node --test a.test.mjs'
  const pasos = []
  const lento = async (nombre) => {
    pasos.push(`${nombre} empieza`)
    await new Promise((r) => setTimeout(r, 20))
    pasos.push(`${nombre} termina`)
  }
  const ejecutar = async (args) => {
    if (!args.includes('--session')) return { salida: jsonl(texto('sigo')), error: '', codigo: null, vencida: true }
    await lento('cierre')
    return { salida: jsonl(texto('hice a, falta b')), error: '', codigo: 0, vencida: false }
  }
  const salida = await trabajar(['--frente', '1'], encargo, ejecutar, undefined, async () => {
    await lento('tests')
    return { todo: '', codigo: 0, vencida: false }
  })
  assert.deepEqual(pasos.slice(0, 2).sort(), ['cierre empieza', 'tests empieza'])
  assert.match(salida, /\nTESTS: node --test a\.test\.mjs · VERDE \(tras el corte\)\n[\s\S]*ÚLTIMO TEXTO:\n> hice a, falta b/)
  await assert.rejects(trabajar(['--frente', '2'], encargo, ejecutar, undefined, async () => { throw new Error('sin shell') }), /sin shell/)
})

test('probar corre el comando por la shell: VERDE, ROJO con su última línea, y lo mata si pasa del tope', async () => {
  const dir = temporal('probar')
  const guion = (nombre, codigo) => {
    fs.writeFileSync(path.join(dir, nombre), codigo)
    return `node "${path.join(dir, nombre).replace(/\\/g, '/')}"`
  }
  assert.equal(await probar(guion('verde.mjs', 'console.log("ok")')), 'VERDE (tras el corte)')
  assert.equal(await probar(guion('rojo.mjs', 'console.log("uno\\nfalla el caso vacío\\n")\nprocess.exit(1)')), 'ROJO (tras el corte: falla el caso vacío)')
  const desde = Date.now()
  assert.equal(await probar(guion('lento.mjs', 'setTimeout(() => {}, 60_000)'), 300), 'sin correr (tras el corte: pasó de 0.3 s)')
  assert.ok(Date.now() - desde < 20_000)
  assert.equal(await probar('rm -rf dist', 300, async () => assert.fail('no corre un comando prohibido')), 'sin correr (comando prohibido)')
})

test('probar termina aunque el comando deje un proceso desligado con la salida abierta', async () => {
  const dir = temporal('probar-huerfano')
  const padre = path.join(dir, 'padre.mjs')
  fs.writeFileSync(padre, "import { spawn } from 'node:child_process'\nspawn(process.execPath, ['-e', 'setTimeout(() => {}, 15_000)'], { detached: true, stdio: 'inherit', windowsHide: true }).unref()\n")
  const desde = Date.now()
  assert.equal(await probar(`node "${padre.replace(/\\/g, '/')}"`, 2000), 'sin correr (tras el corte: pasó de 2 s)')
  assert.ok(Date.now() - desde < 10_000)
})

test('falla da la primera falla y el total de los tests, también en TAP, y si no los hay la última línea', async () => {
  const node = '▶ suma\n  ✔ caso a (1ms)\n  ✖ caso vacío (2ms)\n✖ suma (3ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n\n✖ failing tests:\n\ntest at a.test.mjs:3:3\n✖ caso vacío (2ms)\n  AssertionError: falla\n  }\n'
  assert.equal(falla(node), '✖ caso vacío (2ms) · ℹ fail 1')
  assert.equal(falla(node.replace(/\n/g, '\r\n')), '✖ caso vacío (2ms) · ℹ fail 1')
  assert.equal(falla('TAP version 13\nnot ok 1 - suma\n  ---\n# pass 0\n# fail 1\n'), 'not ok 1 - suma · # fail 1')
  assert.equal(falla('ℹ fail 2\n  }\n'), 'ℹ fail 2')
  assert.equal(falla('uno\nfalla el caso vacío\n'), 'falla el caso vacío')
  assert.equal(falla(''), '')
  assert.equal(await probar('node --test', 300, async () => ({ todo: node, codigo: 1, vencida: false })), 'ROJO (tras el corte: ✖ caso vacío (2ms) · ℹ fail 1)')
})

test('trabajar y lote anteponen el pedido del transcript a cada entrada que no abre con PEDIDO y lo dejan en pedido.txt', async () => {
  const pedido = 'cambia a.mjs:\nARCHIVOS: los de siempre'
  const env = corrida('sesion-q', `-p ${pedido}\n`)
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    await conPedido(env, pedido)
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

/** Los casos del test de arriba, con el entorno de la corrida `sesion-q` ya puesto. */
async function conPedido(env, pedido) {
  const mensajes = []
  const ejecutar = async (args) => {
    mensajes.push(fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8'))
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  const archivo = path.join(env.QCC_IMPL_TMP, 'sesion-q.opencode-pedido.txt')
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.match(mensajes[0], /^Eres un \*\*trabajador\*\*/)
  assert.ok(sinInstrucciones(mensajes[0]).endsWith(`\n\n${TIEMPO}\n\nPEDIDO: ${pedido}\nARCHIVOS: src/a.mjs\nTAREA: y`), mensajes[0].slice(-240))
  assert.equal(fs.readFileSync(archivo, 'utf8'), pedido)
  assert.deepEqual(pedidoLiteral(), { archivo, texto: pedido })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, 'sesion-q.opencode-1.json'), 'utf8')).archivos, ['src/a.mjs'])
  await trabajar(['--frente', '2'], 'PEDIDO: otro\nARCHIVOS: b.mjs', ejecutar)
  assert.ok(sinInstrucciones(mensajes[1]).endsWith('\n\nPEDIDO: otro\nARCHIVOS: b.mjs'), mensajes[1].slice(-120))
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', ejecutar)
  assert.equal(mensajes[2], `${TIEMPO}\n\nANTERIOR: falta x`)
  await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', ejecutar)
  assert.deepEqual(mensajes.slice(3).map((m) => sinInstrucciones(m)).map((m) => m.slice(m.lastIndexOf('\n\n') + 2)).sort(), [`PEDIDO: ${pedido}\nÁREA: a`, `PEDIDO: ${pedido}\nÁREA: b`])
  await lote(['--lote', '--corregir'], '>>> 1\nANTERIOR: sigue rojo', ejecutar)
  assert.equal(mensajes[5], `${TIEMPO}\n\nANTERIOR: sigue rojo`)
  const enMedio = 'FRENTE: 3\nARCHIVOS: c.mjs\nTAREA: copia el texto\nPEDIDO: en medio'
  await lote(['--lote'], `>>> 3\n${enMedio}`, ejecutar)
  assert.ok(sinInstrucciones(mensajes[6]).endsWith(`\n\nPEDIDO: ${pedido}\n${enMedio}`), mensajes[6].slice(-160))
  await trabajar(['--frente', '4'], '\n PEDIDO: propio\nARCHIVOS: d.mjs', ejecutar)
  assert.ok(sinInstrucciones(mensajes[7]).endsWith('\n\n\n PEDIDO: propio\nARCHIVOS: d.mjs'), mensajes[7].slice(-120))
  mensajes.length = 6
  Object.assign(process.env, corrida('sesion-v'))
  assert.deepEqual(pedidoLiteral(), { archivo: path.join(process.env.QCC_IMPL_TMP, 'sesion-v.opencode-pedido.txt'), texto: '' })
  assert.equal(fs.existsSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-v.opencode-pedido.txt')), false)
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.ok(sinInstrucciones(mensajes[6]).endsWith('\n\nARCHIVOS: src/a.mjs\nTAREA: y'), mensajes[6].slice(-120))
}

test('la línea de comandos imprime ÁRBOL antes de un --corregir, PEDIDO EN antes de lo demás y falla sin pedido si una parte no abre con PEDIDO', () => {
  const dir = temporal('cli')
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  const correr = (cwd, env, args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, input, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  const vacia = corrida('sesion-c')
  const uno = correr(dir, vacia, ['--frente', '9', '--corregir'], 'ANTERIOR: x')
  assert.equal(uno.stdout, `ÁRBOL: ${arbolActual(dir)}\n`)
  assert.match(uno.stdout, /^ÁRBOL: [0-9a-f]{40}\n$/)
  assert.match(uno.stderr, /^sin sesión de opencode de 9/)
  assert.equal(uno.status, 2)
  const sinSesion = (id) => `ERROR: sin sesión de opencode de ${id}: lánzalo como frente nuevo, sin --corregir y con FRENTE:`
  const varios = correr(dir, vacia, ['--lote', '--corregir'], '>>> 8\nANTERIOR: x\n>>> 9\nANTERIOR: y')
  assert.equal(varios.stdout, `ÁRBOL: ${arbolActual(dir)}\n>>> 8\n${sinSesion(8)}\n\n>>> 9\n${sinSesion(9)}\n`)
  assert.equal(varios.status, 0)
  // Sin --corregir, las partes con ANTERIOR y sin FRENTE corrigen: ÁRBOL y nada de pedido.
  const solas = correr(dir, vacia, ['--lote'], '>>> 8\nANTERIOR: x\n>>> 9\nARCHIVOS: b.mjs\nANTERIOR: y')
  assert.equal(solas.stdout, `ÁRBOL: ${arbolActual(dir)}\n>>> 8\n${sinSesion(8)}\n\n>>> 9\n${sinSesion(9)}\n`)
  assert.equal(solas.status, 0)
  // Mezcladas: ÁRBOL primero y el pedido solo para la nueva, que sin él falla antes de correr nada.
  const mezcla = correr(dir, vacia, ['--lote'], '>>> 8\nANTERIOR: x\n>>> 9\nFRENTE: 9\nARCHIVOS: a.mjs\nTAREA: y')
  assert.equal(mezcla.stdout, `ÁRBOL: ${arbolActual(dir)}\n`)
  assert.match(mezcla.stderr, /^sin el pedido de la corrida \(no está en el transcript\): escribe «PEDIDO: <literal>» en cada parte nueva/)
  assert.equal(mezcla.status, 2)
  assert.equal(correr(temporal('cli-sin-git'), vacia, ['--frente', '9', '--corregir'], 'ANTERIOR: x').stdout, 'ÁRBOL: s/d (no es un repo git)\n')
  const danado = repoGit('cli-indice-danado')
  fs.writeFileSync(path.join(danado, '.git', 'index'), 'x')
  assert.match(correr(danado, vacia, ['--frente', '9', '--corregir'], 'ANTERIOR: x').stdout, /^ÁRBOL: s\/d \(git falló: /)
  for (const args of [['--frente', '1'], ['--lote'], ['--rol', 'explorador', '--lote']]) {
    const sin = correr(dir, vacia, args, '>>> 1\nARCHIVOS: a.mjs\nTAREA: y')
    assert.equal(sin.stdout, '', args.join(' '))
    assert.match(sin.stderr, /^sin el pedido de la corrida \(no está en el transcript\): escribe «PEDIDO: <literal>» en cada parte/, args.join(' '))
    assert.equal(sin.status, 2, args.join(' '))
  }
  for (const [args, input] of [[['--rol', 'malo', '--lote'], '>>> 1\nPEDIDO: x\nÁREA: a\n>>> 2\nÁREA: b'], [['--rol', 'malo', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nPEDIDO: x\nÁREA: b'], [['--frente', '1'], 'ARCHIVOS: a.mjs\nTAREA: y\nPEDIDO: en medio']]) {
    const parcial = correr(dir, vacia, args, input)
    assert.equal(parcial.stdout, '', input)
    assert.match(parcial.stderr, /^sin el pedido de la corrida /, input)
    assert.equal(parcial.status, 2, input)
  }
  const propia = correr(dir, vacia, ['--rol', 'malo', '--lote'], '>>> 1\nPEDIDO: x\nÁREA: a\n>>> 2\n\nPEDIDO: x\nÁREA: b')
  assert.match(propia.stdout, /^>>> 1\nERROR: uso: [^\n]*\n\n>>> 2\nERROR: uso: /)
  assert.equal(propia.status, 0)
  const conComando = corrida('sesion-d', 'aplica plan.md')
  const lotePedido = correr(dir, conComando, ['--rol', 'malo', '--lote'], '>>> 1\nÁREA: a')
  const archivo = path.join(conComando.QCC_IMPL_TMP, 'sesion-d.opencode-pedido.txt')
  assert.match(lotePedido.stdout, /^PEDIDO EN: [^\n]+\n>>> 1\nERROR: uso: /)
  assert.equal(lotePedido.stdout.split('\n')[0], `PEDIDO EN: ${archivo}`)
  assert.equal(fs.readFileSync(archivo, 'utf8'), 'aplica plan.md')
})

test('la opción --entrada lee la entrada de un archivo como por stdin y falla con código 2 si falta o no se puede leer', () => {
  const dir = temporal('cli-entrada')
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  const entradas = temporal('entrada')
  const env = corrida('sesion-e')
  const correr = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, input, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  const lote = '>>> 8\nANTERIOR: x\n>>> 9\nANTERIOR: y'
  const archivoLote = path.join(entradas, 'lote.txt')
  fs.writeFileSync(archivoLote, lote)
  const lotePorStdin = correr(['--lote', '--corregir'], lote)
  const lotePorArchivo = correr(['--lote', '--corregir', '--entrada', archivoLote], '')
  assert.equal(lotePorArchivo.stdout, lotePorStdin.stdout)
  assert.equal(lotePorArchivo.status, lotePorStdin.status)
  const archivoAnterior = path.join(entradas, 'anterior.txt')
  fs.writeFileSync(archivoAnterior, 'ANTERIOR: x')
  const anteriorPorStdin = correr(['--frente', '9'], 'ANTERIOR: x')
  const anteriorPorArchivo = correr(['--frente', '9', '--entrada', archivoAnterior], '')
  assert.match(anteriorPorStdin.stdout, /^ÁRBOL: [0-9a-f]{40}\n/)
  assert.equal(anteriorPorArchivo.stdout, anteriorPorStdin.stdout)
  assert.equal(anteriorPorArchivo.status, 2)
  assert.match(anteriorPorArchivo.stderr, /^sin sesión de opencode de 9/)
  const sinValor = correr(['--frente', '9', '--entrada'], 'ANTERIOR: x')
  assert.equal(sinValor.stdout, '')
  assert.equal(sinValor.stderr, '--entrada: falta la ruta\n')
  assert.equal(sinValor.status, 2)
  const noExiste = path.join(entradas, 'no-existe.txt')
  const ilegible = correr(['--frente', '9', '--entrada', noExiste], 'ANTERIOR: x')
  assert.equal(ilegible.stdout, '')
  assert.equal(ilegible.stderr, `--entrada: no se pudo leer ${noExiste}\n`)
  assert.equal(ilegible.status, 2)
})

test('trabajar.mjs por un junction da el mismo código y mensaje que por su ruta real', () => {
  const enlace = path.join(temporal('enlace'), 'h')
  fs.symlinkSync(path.dirname(SCRIPT), enlace, 'junction')
  const real = spawnSync(process.execPath, [SCRIPT, '--entrada'], { encoding: 'utf8' })
  const porEnlace = spawnSync(process.execPath, [path.join(enlace, 'trabajar.mjs'), '--entrada'], { encoding: 'utf8' })
  assert.equal(porEnlace.status, 2)
  assert.match(porEnlace.stderr, /--entrada: falta la ruta/)
  assert.equal(porEnlace.status, real.status)
  assert.equal(porEnlace.stderr, real.stderr)
})

test('la entrada con un BOM inicial se comporta igual que sin él por stdin y por --entrada', () => {
  const dir = temporal('cli-bom')
  execFileSync('git', ['init', '-q', dir])
  fs.writeFileSync(path.join(dir, 'a.txt'), 'uno\n')
  const entradas = temporal('bom')
  const env = corrida('sesion-bom')
  const correr = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, input, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  const casos = [
    { args: ['--lote'], texto: '>>> 8\nANTERIOR: x\n>>> 9\nANTERIOR: y' },
    { args: ['--frente', '9'], texto: 'ANTERIOR: x' },
  ]
  for (const { args, texto } of casos) {
    for (const via of ['stdin', 'archivo']) {
      const archivo = path.join(entradas, `${args[0].slice(2)}-${via}.txt`)
      const conArgs = (t) => {
        if (via === 'archivo') {
          fs.writeFileSync(archivo, t)
          return [...args, '--entrada', archivo]
        }
        return args
      }
      const sin = correr(conArgs(texto), via === 'archivo' ? '' : texto)
      const con = correr(conArgs(`\uFEFF${texto}`), via === 'archivo' ? '' : `\uFEFF${texto}`)
      assert.deepEqual({ stdout: con.stdout, stderr: con.stderr, status: con.status }, { stdout: sin.stdout, stderr: sin.stderr, status: sin.status })
      if (args[0] === '--lote') {
        assert.equal(sin.status, 0)
        for (const esperado of ['>>> 8', '>>> 9', 'sin sesión de opencode']) assert.ok(sin.stdout.includes(esperado), esperado)
        assert.equal(con.status, 0)
        for (const esperado of ['>>> 8', '>>> 9', 'sin sesión de opencode']) assert.ok(con.stdout.includes(esperado), esperado)
      } else {
        assert.equal(sin.status, 2)
        assert.ok(sin.stdout.startsWith('ÁRBOL: '), sin.stdout)
        assert.ok(sin.stderr.includes('sin sesión de opencode de 9'), sin.stderr)
        assert.equal(con.status, 2)
        assert.ok(con.stdout.startsWith('ÁRBOL: '), con.stdout)
        assert.ok(con.stderr.includes('sin sesión de opencode de 9'), con.stderr)
      }
    }
  }
})

test('corrige: con --corregir, o en un frente con ANTERIOR y sin FRENTE', () => {
  assert.equal(corrige(['--frente', '1'], 'ARCHIVOS: b.mjs\nANTERIOR: sigue rojo'), true)
  assert.equal(corrige(['--frente', '1', '--corregir'], 'FOCO: x'), true)
  assert.equal(corrige(['--rol', 'explorador', '--corregir'], 'FOCO: x'), true)
  assert.equal(corrige(['--frente', '1'], 'FRENTE: 1 · a\nTAREA: y\nANTERIOR: en la TAREA'), false)
  assert.equal(corrige(['--frente', '1'], 'TAREA: y\n  ANTERIOR: citado'), false)
  assert.equal(corrige(['--rol', 'explorador'], 'ANTERIOR: x'), false)
})

test('lote junta correcciones y frentes nuevos: la corrección sigue su sesión sin el pedido y la nueva lo lleva', async () => {
  const env = corrida('sesion-m', 'arregla m.mjs')
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    const llamadas = []
    const ejecutar = async (args) => {
      llamadas.push({ args, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    await trabajar(['--frente', '1'], 'FRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    const salida = await lote(['--lote'], '>>> 1\nARCHIVOS: b.mjs\nANTERIOR: sigue rojo\n>>> 2\nFRENTE: 2 · b\nARCHIVOS: c.mjs\nTAREA: z\nANTERIOR: citado en la TAREA', ejecutar)
    assert.match(salida, /^>>> 1\nESTADO: HECHO\n[\s\S]*\n\n>>> 2\nESTADO: HECHO\n/)
    const correccion = llamadas.slice(1).find((l) => l.args.includes('--session'))
    const nueva = llamadas.slice(1).find((l) => !l.args.includes('--session'))
    assert.equal(correccion.mensaje, `${TIEMPO}\n\nARCHIVOS: b.mjs\nANTERIOR: sigue rojo`)
    assert.deepEqual(correccion.args.slice(-5, -3), ['--session', 'ses_abc'])
    assert.ok(sinInstrucciones(nueva.mensaje).endsWith('\n\nPEDIDO: arregla m.mjs\nFRENTE: 2 · b\nARCHIVOS: c.mjs\nTAREA: z\nANTERIOR: citado en la TAREA'), nueva.mensaje.slice(-160))
    const estado = (id) => JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, `sesion-m.opencode-${id}.json`), 'utf8'))
    assert.deepEqual([estado(1).archivos, estado(1).correcciones], [['a.mjs', 'b.mjs'], 1])
    assert.deepEqual([estado(2).archivos, estado(2).correcciones], [['c.mjs'], 0])
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

test('lote con un --frente ya puesto corre cada parte con su propio id', async () => {
  const env = corrida('sesion-f', 'arregla los dos')
  const configPrevia = process.env.CLAUDE_CONFIG_DIR
  Object.assign(process.env, env)
  try {
    const llamadas = []
    const ejecutar = async (args) => {
      llamadas.push(args[args.indexOf('--file') + 1])
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    const salida = await lote(['--frente', '1', '--lote'], '>>> a\nFRENTE: a · uno\nARCHIVOS: a.mjs\nTAREA: y\n>>> b\nFRENTE: b · dos\nARCHIVOS: b.mjs\nTAREA: z', ejecutar)
    assert.match(salida, /^>>> a\nESTADO: HECHO\n[\s\S]*\n\n>>> b\nESTADO: HECHO\n/)
    assert.deepEqual(llamadas.sort(), ['a', 'b'].map((id) => path.join(env.QCC_IMPL_TMP, `sesion-f.opencode-${id}.md`)))
    const estado = (id) => JSON.parse(fs.readFileSync(path.join(env.QCC_IMPL_TMP, `sesion-f.opencode-${id}.json`), 'utf8'))
    assert.equal(estado('a').frente, 'a')
    assert.equal(estado('b').frente, 'b')
  } finally {
    if (configPrevia === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = configPrevia
  }
})

test('opencode.json, opencode.lectura.json y opencode.cierre.json declaran los esfuerzos low y high de MODELO', () => {
  const [proveedor, modelo] = MODELO.split('/')
  for (const archivo of ['opencode.json', 'opencode.lectura.json', 'opencode.cierre.json']) {
    const { reasoning } = JSON.parse(fs.readFileSync(new URL(`./${archivo}`, import.meta.url), 'utf8')).providers[proveedor].models[modelo].capabilities
    assert.equal(reasoning.supported, true, archivo)
    for (const esfuerzo of ['low', 'high']) assert.ok(reasoning.effort.includes(esfuerzo), `${archivo}: ${esfuerzo}`)
  }
})

test('opencode.json niega toda herramienta salvo las del frente y fija sus pasos; opencode.cierre.json las niega todas', () => {
  const { permission, agents } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8'))
  // En opencode gana la última regla que calza: el deny general va primero.
  assert.equal(Object.keys(permission)[0], '*')
  assert.equal(permission['*'], 'deny')
  for (const h of ['glob', 'grep', 'external_directory']) assert.equal(permission[h], 'allow', h)
  assert.deepEqual(Object.entries(permission.edit), [['*', 'allow'], ['*.env', 'deny'], ['*.env.*', 'deny'], ['.env*', 'deny'], ['*/.env*', 'deny'], ['*.env.example', 'allow']])
  assert.deepEqual(Object.entries(permission.read), [['*', 'allow'], ['*.env', 'deny'], ['*.env.*', 'deny'], ['.env*', 'deny'], ['*/.env*', 'deny'], ['*.env.example', 'allow'], ['*.pem', 'deny'], ['*.key', 'deny'], ['*.p12', 'deny'], ['*.pfx', 'deny'], ['id_rsa*', 'deny'], ['*/id_rsa*', 'deny'], ['id_ed25519*', 'deny'], ['*/id_ed25519*', 'deny'], ['*credentials.json', 'deny'], ['*.git-credentials', 'deny'], ['*.npmrc', 'deny'], ['*.netrc', 'deny'], ['*_netrc', 'deny'], ['*.pypirc', 'deny'], ['*.pgpass', 'deny'], ['*.htpasswd', 'deny'], ['*terraform.tfvars', 'deny'], ['*secrets.json', 'deny'], ['*.p8', 'deny'], ['*.ppk', 'deny'], ['*.jks', 'deny'], ['*.keystore', 'deny'], ['*.kdbx', 'deny'], ['*.tfstate', 'deny'], ['*.tfstate.backup', 'deny'], ['*service-account*.json', 'deny'], ['*service_account*.json', 'deny'], ['*serviceaccount*.json', 'deny'], ['*secrets.yml', 'deny'], ['*secrets.yaml', 'deny']])
  assert.equal(permission.bash['*'], 'allow')
  assert.equal(agents.build.steps, 60)
  assert.match(TIEMPO, /unos 60 pasos/)
  assert.ok(TIEMPO.includes('--config.confirm-modules-purge=false'))
  assert.ok(!TIEMPO_EXPLORADOR.includes('--config.confirm-modules-purge=false'))
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL('./opencode.cierre.json', import.meta.url), 'utf8')).permission, { '*': 'deny' })
})

test('opencode.lectura.json deja a los roles solo read, glob y grep, sin .env*, y fija sus pasos', () => {
  const lectura = JSON.parse(fs.readFileSync(new URL('./opencode.lectura.json', import.meta.url), 'utf8'))
  const frentes = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  assert.deepEqual(lectura.permission, { '*': 'deny', read: frentes.read, glob: 'allow', grep: 'allow', external_directory: 'allow' })
  assert.equal(Object.keys(lectura.permission)[0], '*')
  assert.equal(lectura.agents.build.steps, 30)
  assert.match(TIEMPO_EXPLORADOR, /unos 30 pasos/)
})

test('opencode.json niega los git que escriben de su lista, que prohibido también marca, con las lecturas después de su deny', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const verbo of ['commit', 'add', 'push', 'reset', 'checkout', 'stash', 'restore', 'clean', 'rm', 'mv', 'merge', 'rebase', 'pull', 'switch', 'revert', 'cherry-pick', 'apply', 'am']) {
    assert.equal(prohibido(`git ${verbo}`), true, verbo)
    assert.equal(bash[`git ${verbo}*`], 'deny', verbo)
  }
  // En opencode gana la última regla que calza.
  const reglas = Object.keys(bash)
  for (const [lectura, verbo] of [['git stash list*', 'git stash*'], ['git stash show*', 'git stash*'], ['git merge-base*', 'git merge*'], ['git tag -l*', 'git tag *'], ['git tag --list*', 'git tag *'], ['git worktree list*', 'git worktree *']]) {
    assert.equal(bash[lectura], 'allow', lectura)
    assert.ok(reglas.indexOf(lectura) > reglas.indexOf(verbo), lectura)
  }
  for (const [regla, cmd] of [['git branch -d*', 'git branch -d x'], ['git branch -D*', 'git branch -D x'], ['git branch -m*', 'git branch -m a b'], ['git branch -M*', 'git branch -M a b'], ['git branch --delete*', 'git branch --delete x'], ['git branch --move*', 'git branch --move a b'], ['git branch -f*', 'git branch -f otra HEAD~1'], ['git branch --force*', 'git branch --force otra HEAD~1'], ['git tag *', 'git tag v1'], ['git worktree *', 'git worktree add ../w']]) {
    assert.equal(prohibido(cmd), true, cmd)
    assert.equal(bash[regla], 'deny', regla)
  }
})

// En opencode 2.4.5 el patrón es una regex anclada con flags `si`, el comando se prueba con `\` como `/` y gana la última regla que calza.
const casa = (patron, cmd) => { let p = patron.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'); if (p.endsWith(' .*')) p = `${p.slice(0, -3)}( .*)?`; return new RegExp(`^${p}$`, 'si').test(cmd.replaceAll('\\', '/')) }
const efecto = (bash, cmd) => Object.entries(bash).findLast(([patron]) => casa(patron, cmd))?.[1]

test('los patrones de read niegan las claves y dejan los archivos de código que las nombran', () => {
  const { read } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const c of ['certs/server.pem', 'id_rsa', '/home/x/.ssh/id_rsa', 'config/credentials.json']) assert.equal(efecto(read, c), 'deny', c)
  for (const c of ['src/valid_rsa.ts', 'src/key.ts']) assert.equal(efecto(read, c), 'allow', c)
})

test('read niega .env* y las credenciales en opencode.json y opencode.lectura.json, y deja .env.example', () => {
  const frentes = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  const lectura = JSON.parse(fs.readFileSync(new URL('./opencode.lectura.json', import.meta.url), 'utf8')).permission
  for (const [archivo, read] of [['opencode.json', frentes.read], ['opencode.lectura.json', lectura.read]]) {
    for (const c of ['.envrc', 'apps/web/.envrc', '.env-local', '.npmrc', '/home/x/.netrc', '_netrc', '.pypirc', '.pgpass', '.htpasswd', 'infra/terraform.tfvars', 'config/secrets.json', 'infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'config/service-account.json', 'config/service_account-prod.json', 'AuthKey.p8', 'claves/servidor.ppk', 'android/release.jks', 'android/release.keystore', 'boveda.kdbx', 'config/secrets.yml', 'config/secrets.yaml']) assert.equal(efecto(read, c), 'deny', `${archivo}: ${c}`)
    for (const c of ['.env.example', 'apps/web/.env.example', 'src/secrets.ts', 'src/keystore.ts', 'src/service-account.ts']) assert.equal(efecto(read, c), 'allow', `${archivo}: ${c}`)
  }
  assert.equal(efecto(frentes.edit, '.envrc'), 'deny')
  assert.equal(efecto(frentes.edit, '.env.example'), 'allow')
})

test('los patrones de bash niegan .env y los git que escriben con opciones', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const c of ['cat .env', 'cat apps/web/.env.local', 'grep X .env', 'type .env', 'type apps\\web\\.env', 'cat ".env"', 'cat .ENV', 'cat .env .env.example', 'cp .env .env.example', 'git show HEAD:.env', 'git stash show -p -- .env', 'git -C . stash show -p -- .env']) assert.equal(efecto(bash, c), 'deny', c)
  for (const verbo of ['commit', 'add', 'push', 'reset', 'checkout', 'stash', 'restore', 'clean', 'rm', 'mv', 'merge', 'rebase', 'pull', 'switch', 'revert', 'cherry-pick', 'apply', 'am']) {
    for (const c of [`git -C . ${verbo}`, `git -C ruta ${verbo} x`, `git -c a=b ${verbo} x`, `git --git-dir=x ${verbo} .`]) {
      assert.equal(efecto(bash, c), 'deny', c)
      assert.equal(prohibido(c), true, c)
    }
  }
  for (const c of ['git -C . commit -m "a stash list b"', 'git -C . branch -D x', 'git -C . branch --delete x', 'git -C . branch -f otra HEAD~1', 'git -C . branch --force otra HEAD~1', 'git -C . tag v1', 'git -C . worktree add ../w']) {
    assert.equal(efecto(bash, c), 'deny', c)
    assert.equal(prohibido(c), true, c)
  }
})

test('los patrones de bash dejan los git de lectura con opciones, process.env y .env.example', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const c of ['git -C . status', 'git -C . log', 'git -C . diff', 'git -C . stash list', 'git -C . stash show', 'git -C . merge-base a b', 'git -C . tag -l', 'git -C . tag --list', 'git -C . worktree list', 'git -C . branch', 'git branch --format=x', 'git -C . branch --format=x', 'node -e "console.log(process.env.X)"', 'echo process.env', 'cat .env.example', 'cat apps/web/.env.example', 'node script.mjs', 'ls']) assert.equal(efecto(bash, c), 'allow', c)
})

// Son un límite de los patrones de bash que cubre el control de `prohibido`.
test('límites de los patrones de bash en .env.example y en git que escribe con opciones', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  for (const c of ['git diff -- .env.example', 'git show HEAD:.env.example', 'cat ".env.example"']) {
    assert.equal(efecto(bash, c), 'deny', c)
    assert.equal(prohibido(c), true, c)
  }
  for (const c of ['git -C . tag v1 -m "nota tag -l x"', 'git -C . stash save "a stash list b"']) {
    assert.equal(efecto(bash, c), 'allow', c)
    assert.equal(prohibido(c), true, c)
  }
})

test('los patrones de bash no cubren todas las formas de leer .env; prohibido es la red', () => {
  const { bash } = JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission
  assert.equal(efecto(bash, 'git -C . log --grep commit'), 'deny')
  assert.equal(efecto(bash, 'node --env-file=.env x.js'), 'allow')
  assert.equal(efecto(bash, 'cat $(echo .e)nv'), 'allow')
  assert.equal(prohibido('cat $(echo .env)'), true)
})

test('los allow de lectura de git y .env.example van después de su deny, y los .env de git al final', () => {
  const claves = Object.keys(JSON.parse(fs.readFileSync(new URL('./opencode.json', import.meta.url), 'utf8')).permission.bash)
  for (const [allow, deny] of [['git -* stash list *', 'git -* stash *'], ['git -* stash show *', 'git -* stash *'], ['git -* tag -l *', 'git -* tag *'], ['git -* tag --list *', 'git -* tag *'], ['git -* worktree list *', 'git -* worktree *'], ['* .env.example', '* .env*'], ['*/.env.example', '*/.env*']]) {
    assert.ok(claves.includes(allow) && claves.includes(deny), allow)
    assert.ok(claves.indexOf(allow) > claves.indexOf(deny), allow)
  }
  assert.deepEqual(claves.slice(-5), ['git * .env*', 'git */.env*', 'git *".env*', "git *'.env*", 'git *:.env*'])
})

test('trabajar corre el frente en MODELO con esfuerzo high y opencode.json, también al seguir su sesión', async () => {
  process.env.QCC_IMPL_TMP = temporal('frente')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-p'
  const llamadas = []
  const ejecutar = async (args, tope, config) => {
    llamadas.push({ args, tope, config })
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: sigue rojo', ejecutar)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], `${MODELO}#high`)
  assert.equal(llamadas[1].args[llamadas[1].args.indexOf('--model') + 1], `${MODELO}#high`)
  assert.ok(llamadas[1].args.includes('--session'))
  assert.equal(llamadas[0].tope, 7 * 60_000)
  assert.match(llamadas[0].config, /opencode\.json$/)
})

test('trabajar sigue la sesión de un frente cortado sin herramientas y deja su texto; sin respuesta, el parcial', async () => {
  const tmp = temporal('cierre')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-z'
  const llamadas = []
  // `respuestas`: lo que devuelve cada llamada, en orden.
  const ejecutar = (...respuestas) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida: '', error: '', codigo: 0, vencida: false, ...respuestas.shift() }
  }
  const cortado = { salida: jsonl(herramienta('write', { path: 'src/a.mjs' }), texto('voy por el test'), paso(10, 4, 2, 100, 5, 0.001)), codigo: null, vencida: true }
  const cerro = { salida: jsonl(texto('hice a.mjs\nfalta su test'), paso(1, 2, 3, 50, 0, 0.0005)) }
  const uno = await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar(cortado, cerro), 'x')
  assert.deepEqual(llamadas[1].args, ['run', '--standalone', '--archived', '--format', 'json', '--model', `${MODELO}#low`, '--session', 'ses_abc', '--file', path.join(tmp, 'sesion-z.opencode-1.cierre.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].tope, 75_000)
  assert.match(llamadas[1].config, /opencode\.cierre\.json$/)
  assert.match(llamadas[1].mensaje, /^Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo/)
  assert.match(uno, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n[\s\S]*\nÚLTIMO TEXTO:\n> hice a\.mjs\n> falta su test$/)
  assert.match(uno, /\nTOKENS: entrada 11 · leídos 150 · escritos 5 · salida 11 · costo 0\.0015\n/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-z.opencode-1.json'), 'utf8')).pedidos, 2)

  // El cierre que vence o no responde deja el texto parcial.
  assert.match(await trabajar(['--frente', '2'], 'ARCHIVOS: src/b.mjs\nTAREA: y', ejecutar(cortado, { codigo: null, vencida: true }), 'x'), /\nÚLTIMO TEXTO:\n> voy por el test$/)
  // Una corrección cortada también cierra.
  const antes = llamadas.length
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta el test', ejecutar(cortado, cerro))
  assert.equal(llamadas.length, antes + 2)
  assert.ok(llamadas.at(-1).args.includes('--session') && /cierre\.md$/.test(llamadas.at(-1).args.at(-2)))

  // Sin sesión o sin corte, no hay cierre.
  for (const [argv, respuesta] of [[['--frente', '3'], { codigo: null, vencida: true }], [['--frente', '4'], { salida: jsonl(texto(BLOQUE)) }], [['--rol', 'explorador'], { codigo: null, vencida: true }], [['--rol', 'explorador'], { salida: jsonl(texto('ARCHIVOS\n- ninguno')) }]]) {
    const n = llamadas.length
    await trabajar(argv, 'ARCHIVOS: c.mjs\nTAREA: y', ejecutar(respuesta), 'x')
    assert.equal(llamadas.length, n + 1, argv.join(' '))
  }
})

test('trabajar sigue la sesión de un rol cortado sin herramientas: con su bloque responde con CORTE; sin él, SIN RESPUESTA con el texto parcial', async () => {
  const tmp = temporal('cierre-rol')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-y'
  const llamadas = []
  const ejecutar = (...respuestas) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida: '', error: '', codigo: 0, vencida: false, ...respuestas.shift() }
  }
  const cortado = { salida: jsonl(texto('NOTAS: a.mjs:3 · bug — divide por cero'), herramienta('read', { filePath: 'b.mjs' }), texto('NOTAS: b.mjs:9 · UX — sin mensaje'), paso(10, 4, 2, 100, 5, 0.001)), codigo: null, vencida: true }
  const informe = 'ARCHIVOS\n- a.mjs:1-9 — x\nDUDAS\n- no explorado: c.mjs — se cortó'
  const uno = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { salida: jsonl(texto(informe), paso(1, 2, 3, 50, 0, 0.0005)) }))
  assert.deepEqual(llamadas[1].args, ['run', '--standalone', '--archived', '--format', 'json', '--model', `${MODELO}#low`, '--session', 'ses_abc', '--file', path.join(tmp, 'sesion-y.opencode-explorador1.cierre.md'), 'Sigue las instrucciones del archivo adjunto.'])
  assert.equal(llamadas[1].tope, 180_000)
  assert.match(llamadas[1].config, /opencode\.cierre\.json$/)
  assert.match(llamadas[1].mensaje, /^Se acabó el tiempo de esta corrida y las herramientas están desactivadas: este aviso es legítimo[\s\S]* va en DUDAS, como «no explorado»\.$/)
  assert.equal(uno, `${informe}\nTOKENS: entrada 11 · leídos 150 · escritos 5 · salida 11 · costo 0.0015\nCORTE: se pasó de 6 min y se cortó; respondió sin herramientas con lo que tenía`)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-y.opencode-explorador1.json'), 'utf8')).pedidos, 2)

  // Un cierre sin el bloque del rol, o que no responde, deja SIN RESPUESTA con todo lo que escribió.
  const sinBloque = await trabajar(['--rol', 'explorador', '--frente', '2'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { salida: jsonl(texto('no llegué a nada')) }))
  assert.match(sinBloque, /^SIN RESPUESTA: se pasó de 6 min y se cortó\nTOKENS: [^\n]*\nTEXTO PARCIAL:\n> NOTAS: a\.mjs:3 · bug — divide por cero\n> NOTAS: b\.mjs:9 · UX — sin mensaje\n> no llegué a nada$/)
  assert.doesNotMatch(sinBloque, /CORTE/)
  assert.match(await trabajar(['--rol', 'explorador', '--frente', '3'], 'PEDIDO: x\nÁREA: src/', ejecutar(cortado, { codigo: null, vencida: true })), /\nTEXTO PARCIAL:\n> NOTAS: a\.mjs:3[\s\S]*> NOTAS: b\.mjs:9 · UX — sin mensaje$/)
  assert.equal(reporteRol(analizar(jsonl(texto('x'.repeat(5000))), [], CWD), 'corte').split('TEXTO PARCIAL:\n> ')[1].length, 4000)
})

test('trabajar --rol corre el agente de solo lectura en MODELO con esfuerzo low, la config de lectura y su respuesta tal cual', async () => {
  const tmp = temporal('rol')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-r'
  const llamadas = []
  const ejecutar = (salida, extra = {}) => async (args, tope, config) => {
    llamadas.push({ args, tope, config, mensaje: fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8') })
    return { salida, error: '', codigo: 0, vencida: false, ...extra }
  }
  const informe = 'ARCHIVOS\n- src/a.mjs:1-20 — x\nDUDAS\n- ninguno'
  const uno = await trabajar(['--rol', 'explorador', '--frente', '2'], 'PEDIDO: x\nÁREA: src/', ejecutar(jsonl(texto(`${informe}\r\n`), paso(10, 4, 0, 100, 0, 0.001))))
  assert.equal(uno, `${informe}\nTOKENS: entrada 10 · leídos 100 · escritos 0 · salida 4 · costo 0.001`)
  assert.equal(llamadas[0].args[llamadas[0].args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(llamadas[0].mensaje, /^Eres el \*\*explorador\*\*/)
  assert.ok(sinInstrucciones(llamadas[0].mensaje).endsWith(`\n\n${TIEMPO_EXPLORADOR}\n\nPEDIDO: x\nÁREA: src/`), llamadas[0].mensaje.slice(-600))
  assert.match(llamadas[0].config, /opencode\.lectura\.json$/)
  assert.equal(llamadas[0].tope, 6 * 60_000)
  assert.ok(fs.existsSync(path.join(tmp, 'sesion-r.opencode-explorador2.json')))
  const sucio = await trabajar(['--rol', 'explorador'], 'PEDIDO: x', ejecutar(jsonl(texto(informe), herramienta('write', { path: 'a.mjs' }), herramienta('bash', { command: 'node -e "console.log(1)"' }), herramienta('bash', { command: 'rm b.mjs' }))))
  assert.match(sucio, /\nTOKENS: [^\n]*\nEDITÓ:\n- a\.mjs\nCOMANDOS PROHIBIDOS:\n- node -e "console\.log\(1\)"\n- rm b\.mjs$/)
  await trabajar(['--rol', 'explorador', '--corregir'], 'FOCO: lo de arriba', ejecutar(jsonl(texto(informe))))
  assert.equal(llamadas[2].mensaje, `${TIEMPO_EXPLORADOR}\n\nFOCO: lo de arriba`)
  assert.deepEqual(llamadas[2].args.slice(-5, -3), ['--session', 'ses_abc'])
  assert.equal(llamadas[2].args[llamadas[2].args.indexOf('--model') + 1], `${MODELO}#low`)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar('', { codigo: null, vencida: true })), /^SIN RESPUESTA: se pasó de 6 min y se cortó\nTOKENS: /)
  assert.match(await trabajar(['--rol', 'explorador'], 'x', ejecutar(jsonl(paso(1, 0, 0, 0, 0, 0)))), /^SIN RESPUESTA: opencode no devolvió texto\n/)
  for (const rol of ['trabajador', 'asesor', 'revisor', 'inspector-flujos', 'verificador', 'constructor']) await assert.rejects(trabajar(['--rol', rol], 'x', ejecutar('')), /^Error: uso:/)
  await assert.rejects(trabajar(['--rol', 'explorador', '--frente', '../x'], 'x', ejecutar('')), /^Error: uso:/)
})

test('--rol sin valor da el uso sin correr nada, suelto y en lote', async () => {
  const tmp = temporal('rol-vacio')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-rol-vacio'
  let llamadas = 0
  const ejecutar = async () => {
    llamadas++
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await assert.rejects(trabajar(['--frente', '1', '--rol'], 'PEDIDO: x\nÁREA: a', ejecutar), /^Error: uso:/)
  await assert.rejects(trabajar(['--rol'], 'PEDIDO: x\nÁREA: a', ejecutar), /^Error: uso:/)
  await assert.rejects(trabajar(['--frente', '1', '--rol', ''], 'PEDIDO: x\nÁREA: a', ejecutar), /^Error: uso:/)
  for (const args of [['--lote', '--rol'], ['--rol', '--lote']]) {
    const salida = await lote(args, '>>> 1\nPEDIDO: x\nÁREA: a\n>>> 2\nPEDIDO: x\nÁREA: b', ejecutar)
    assert.match(salida, /^>>> 1\nERROR: uso:/, args.join(' '))
    assert.match(salida, /\n\n>>> 2\nERROR: uso:/, args.join(' '))
  }
  assert.equal(llamadas, 0)
  assert.deepEqual(fs.readdirSync(tmp), [])
})

test('trabajar con la sesión en una subcarpeta cuenta lo editado en el resto de la raíz de git', async () => {
  const repo = repoGit('trabajar-sub')
  const sub = path.join(repo, 'sub')
  fs.mkdirSync(sub, { recursive: true })
  const tmp = temporal('trabajar-sub-tmp')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-sub'
  const previo = process.cwd()
  process.chdir(sub)
  try {
    const ejecutar = (salida, extra = {}) => async () => ({ salida, error: '', codigo: 0, vencida: false, ...extra })
    const edita = herramienta('write', { path: '../otro/b.mjs' })
    const frente = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar(jsonl(edita, texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
    assert.match(frente, /\nFUERA DE FRENTE:\n- \.\.\/otro\/b\.mjs\n/)
    const informe = 'ARCHIVOS\n- ninguno'
    const rol = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: a/', ejecutar(jsonl(edita, texto(informe), paso(1, 1, 0, 0, 0, 0))))
    assert.match(rol, /\nEDITÓ:\n- \.\.\/otro\/b\.mjs$/)
    await trabajar(['--frente', '2'], 'PEDIDO: x\nFRENTE: 2 · a\nARCHIVOS: ../otro/b.mjs\nTAREA: y', ejecutar(jsonl(texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
    const correccion = await trabajar(['--frente', '2', '--corregir'], 'ANTERIOR: falta algo', ejecutar(jsonl(edita, texto(BLOQUE), paso(1, 1, 0, 0, 0, 0))))
    assert.match(correccion, /^ESTADO: HECHO\n/)
    assert.match(correccion, /\nFUERA DE FRENTE: nada\n/)
    const respuestas = [
      { salida: jsonl(edita, texto('voy por el test'), paso(1, 1, 0, 0, 0, 0)), codigo: null, vencida: true },
      { salida: jsonl(texto('hice algo'), paso(1, 1, 0, 0, 0, 0)) },
    ]
    const cortado = await trabajar(['--frente', '3'], 'ARCHIVOS: a.mjs\nTAREA: y', async () => ({ error: '', codigo: 0, vencida: false, ...respuestas.shift() }))
    assert.match(cortado, /\nFUERA DE FRENTE:\n- \.\.\/otro\/b\.mjs\n/)
  } finally {
    process.chdir(previo)
  }
})

test('la sesión nueva suma al final las instrucciones del repo y una corrección no', async () => {
  const previo = process.cwd()
  const conAmbos = temporal('instrucciones-ambos')
  const soloClaude = temporal('instrucciones-claude')
  const sinNinguno = temporal('instrucciones-nada')
  process.env.QCC_IMPL_TMP = temporal('instrucciones-estado')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ins'
  const mensajes = []
  const ejecutar = async (args) => {
    mensajes.push(fs.readFileSync(args[args.indexOf('--file') + 1], 'utf8'))
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  fs.writeFileSync(path.join(conAmbos, 'AGENTS.md'), 'Reglas de AGENTS.\n')
  fs.writeFileSync(path.join(conAmbos, 'CLAUDE.md'), 'Reglas de CLAUDE.\n')
  fs.writeFileSync(path.join(soloClaude, 'CLAUDE.md'), 'Reglas de CLAUDE.\n')
  try {
    process.chdir(conAmbos)
    await trabajar(['--frente', '1'], 'FRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    assert.ok(mensajes[0].endsWith('\n\nINSTRUCCIONES DEL REPO (AGENTS.md):\nReglas de AGENTS.'), mensajes[0].slice(-200))
    await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar)
    assert.ok(mensajes[1].endsWith('\n\nINSTRUCCIONES DEL REPO (AGENTS.md):\nReglas de AGENTS.'), mensajes[1].slice(-200))
    await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: falta x', ejecutar)
    assert.equal(mensajes[2], `${TIEMPO}\n\nANTERIOR: falta x`)
    process.chdir(soloClaude)
    await trabajar(['--frente', '2'], 'FRENTE: 2 · b\nARCHIVOS: b.mjs\nTAREA: y', ejecutar)
    assert.ok(mensajes[3].endsWith('\n\nINSTRUCCIONES DEL REPO (CLAUDE.md):\nReglas de CLAUDE.'), mensajes[3].slice(-200))
    process.chdir(sinNinguno)
    await trabajar(['--frente', '3'], 'FRENTE: 3 · c\nARCHIVOS: c.mjs\nTAREA: y', ejecutar)
    assert.doesNotMatch(mensajes[4], /INSTRUCCIONES DEL REPO/)
  } finally {
    process.chdir(previo)
  }
})

test('entornoDe pasa la config en OPENCODE_CONFIG, apaga la del proyecto y quita CLAUDE_CODE_SESSION_ID', () => {
  assert.deepEqual(entornoDe('/x/opencode.lectura.json'), { OPENCODE_CONFIG: '/x/opencode.lectura.json', OPENCODE_CONFIG_PROJECT_DISABLE: 'true', CLAUDE_CODE_SESSION_ID: undefined })
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: 'sesion-e', ...entornoDe('/x/opencode.json') }
  const r = spawnSync(process.execPath, ['-e', 'console.log(process.env.CLAUDE_CODE_SESSION_ID ?? "sin", process.env.OPENCODE_CONFIG)'], { env, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), 'sin /x/opencode.json')
})

test('reporteRol no copia lo que no hubo', () => {
  assert.equal(reporteRol(analizar(jsonl(texto('CONSEJO: SIGUE')), [], CWD)), 'CONSEJO: SIGUE\nTOKENS: entrada 0 · leídos 0 · escritos 0 · salida 0 · costo 0')
})

test('partesDe parte por «>>> <id>» y lote corre las partes a la vez, hasta LOTE_MAX, en su orden', async () => {
  assert.deepEqual(partesDe('>>> 1\r\nPEDIDO: a\r\n\r\n>>> b2\nPEDIDO: b\n>>>no es cabecera\n'), [{ id: '1', texto: 'PEDIDO: a' }, { id: 'b2', texto: 'PEDIDO: b\n>>>no es cabecera' }])
  assert.deepEqual(partesDe(' \n'), [])
  assert.throws(() => partesDe('sin cabeceras'), /texto antes de la primera cabecera/)
  for (const mala of ['>>> 2 · título', '>>> x/y', '>>>  2', '>>> suma(1, 2)']) {
    assert.throws(() => partesDe(`>>> 1\nA\n${mala}\nB\n`), (e) => e.message.includes(`cabecera inválida: «${mala}»`), mala)
  }
  assert.throws(() => partesDe('>>> 1 · título\nA\n>>> 2\nB\n'), /cabecera inválida: «>>> 1 · título»/)
  assert.deepEqual(partesDe('\n  \n>>> 1\nA'), [{ id: '1', texto: 'A' }])
  for (const vacia of ['>>> 1\nA\n>>> 2', '>>> 1\nA\n>>> 2\n \n', '>>> 2\n>>> 1\nA']) assert.throws(() => partesDe(vacia), /--lote con la parte 2 vacía/, vacia)
  process.env.QCC_IMPL_TMP = temporal('lote')
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-l'
  let corriendo = 0
  let maximo = 0
  const vistos = []
  const ejecutar = async (args) => {
    corriendo++
    maximo = Math.max(maximo, corriendo)
    vistos.push(args[args.indexOf('--model') + 1])
    await new Promise((r) => setTimeout(r, 5))
    corriendo--
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  const partes = (n) => Array.from({ length: n }, (_, i) => `>>> ${i + 1}\nARCHIVOS: src/${i}.mjs\nTAREA: y`).join('\n')
  await assert.rejects(lote(['--lote'], partes(LOTE_MAX + 1), ejecutar), new RegExp(`--lote con ${LOTE_MAX + 1} partes: hasta ${LOTE_MAX}`))
  assert.equal(vistos.length, 0)
  const n = LOTE_MAX
  const salida = await lote(['--lote'], partes(n), ejecutar)
  assert.equal(maximo, LOTE_MAX)
  assert.deepEqual([...salida.matchAll(/^>>> (\d+)\nESTADO: HECHO$/gm)].map((m) => Number(m[1])), Array.from({ length: n }, (_, i) => i + 1))
  assert.ok(vistos.every((m) => m === `${MODELO}#high`))
  const roles = await lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> 2\nÁREA: b', async () => ({ salida: jsonl(texto('ARCHIVOS\n- ninguno')), error: '', codigo: 0, vencida: false }))
  assert.match(roles, /^>>> 1\nARCHIVOS\n- ninguno\nTOKENS: [^\n]*\n\n>>> 2\nARCHIVOS\n- ninguno\nTOKENS: /)
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-l.opencode-explorador1.json'), 'utf8')).rol, 'explorador')
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.QCC_IMPL_TMP, 'sesion-l.opencode-1.json'), 'utf8')).rol, 'frente')
  assert.match(await lote(['--lote'], '>>> 1\nsin ARCHIVOS ni nada', async () => { throw new Error('boom') }), /^>>> 1\nERROR: boom$/)
  await assert.rejects(lote(['--rol', 'explorador', '--lote'], '>>> 1\nÁREA: a\n>>> x/y\nÁREA: b', ejecutar), /cabecera inválida: «>>> x\/y»/)
  await assert.rejects(lote(['--lote'], '>>> 1\na\n>>> 1\nb', ejecutar), /id 1 repetido/)
  await assert.rejects(lote(['--lote'], '', ejecutar), /sin partes/)
  await assert.rejects(lote(['--lote'], 'nada', ejecutar), /texto antes de la primera cabecera/)
  let corridas = 0
  await assert.rejects(lote(['--lote'], '>>> a\nARCHIVOS: a.mjs\nTAREA: y\n>>> A\nARCHIVOS: b.mjs\nTAREA: z', async () => {
    corridas++
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }), /id A repetido/)
  assert.equal(corridas, 0)
})

test('trabajar devuelve el reporte con ESTADO SIN GUARDAR si no puede guardar el estado de un frente', async () => {
  const tmp = temporal('sin-guardar')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ng'
  fs.mkdirSync(path.join(tmp, 'sesion-ng.opencode-1.json'), { recursive: true })
  const ejecutar = async () => ({ salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false })
  const r = await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.match(r, /^ESTADO: HECHO\n/)
  assert.match(r, /SESIÓN: ses_abc/)
  assert.match(r, /\nESTADO SIN GUARDAR: [^\n]+$/)
})

test('trabajar --rol devuelve su informe con ESTADO SIN GUARDAR si no puede guardar el estado', async () => {
  const tmp = temporal('sin-guardar-rol')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ngr'
  fs.mkdirSync(path.join(tmp, 'sesion-ngr.opencode-explorador1.json'), { recursive: true })
  const informe = 'ARCHIVOS\n- src/a.mjs:1 — x\nDUDAS\n- ninguno'
  const ejecutar = async () => ({ salida: jsonl(texto(informe), paso(10, 4, 0, 100, 0, 0.001)), error: '', codigo: 0, vencida: false })
  const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar)
  assert.ok(r.startsWith(`${informe}\nTOKENS: `), r)
  assert.match(r, /\nESTADO SIN GUARDAR: [^\n]+$/)
})

test('un lote devuelve el reporte de cada parte aunque falle guardar el estado de una', async () => {
  const tmp = temporal('sin-guardar-lote')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ngl'
  fs.mkdirSync(path.join(tmp, 'sesion-ngl.opencode-1.json'), { recursive: true })
  const ejecutar = async () => ({ salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false })
  const salida = await lote(['--lote'], '>>> 1\nARCHIVOS: a.mjs\nTAREA: y\n>>> 2\nARCHIVOS: b.mjs\nTAREA: z', ejecutar)
  assert.doesNotMatch(salida, /ERROR:/)
  assert.equal((salida.match(/ESTADO: HECHO/g) ?? []).length, 2)
  const [uno, dos] = salida.split('\n\n>>> 2\n')
  assert.match(uno, /\nESTADO SIN GUARDAR: [^\n]+$/)
  assert.doesNotMatch(dos, /ESTADO SIN GUARDAR/)
})

test('trabajar conserva el parcial y guarda el estado si el cierre no se puede escribir', async () => {
  const tmp = temporal('cierre-carpeta')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-cd'
  fs.mkdirSync(path.join(tmp, 'sesion-cd.opencode-1.cierre.md'), { recursive: true })
  let llamado = 0
  const ejecutar = async () => {
    llamado++
    return { salida: jsonl(herramienta('write', { path: 'src/a.mjs' }), texto('parcial del frente'), paso(10, 4, 2, 100, 5, 0.001)), error: '', codigo: null, vencida: true }
  }
  const r = await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.equal(llamado, 1)
  assert.match(r, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n[\s\S]*\nÚLTIMO TEXTO:\n> parcial del frente$/)
  assert.doesNotMatch(r, /ESTADO SIN GUARDAR/)
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-cd.opencode-1.json'), 'utf8'))
  assert.deepEqual(estado.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 4 + 2 })
  assert.equal(estado.pedidos, 1)
  assert.equal(estado.costo, 0.001)
})

test('trabajar conserva el parcial y guarda el estado si el cierre rechaza', async () => {
  const tmp = temporal('cierre-rechaza')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ce'
  let llamado = 0
  const ejecutar = async () => {
    llamado++
    if (llamado > 1) throw new Error('boom')
    return { salida: jsonl(herramienta('write', { path: 'src/a.mjs' }), texto('parcial del frente'), paso(10, 4, 2, 100, 5, 0.001)), error: '', codigo: null, vencida: true }
  }
  const r = await trabajar(['--frente', '1'], 'ARCHIVOS: src/a.mjs\nTAREA: y', ejecutar)
  assert.equal(llamado, 2)
  assert.match(r, /^ESTADO: PARCIAL\nARCHIVOS:\nsrc\/a\.mjs\n[\s\S]*NOTAS: se pasó de 7 min y se cortó\n[\s\S]*\nÚLTIMO TEXTO:\n> parcial del frente$/)
  assert.doesNotMatch(r, /ESTADO SIN GUARDAR/)
  const estado = JSON.parse(fs.readFileSync(path.join(tmp, 'sesion-ce.opencode-1.json'), 'utf8'))
  assert.deepEqual(estado.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 4 + 2 })
  assert.equal(estado.pedidos, 1)
  assert.equal(estado.costo, 0.001)
})

/** Comprueba que un aviso de preflight ocupa una sola línea y tiene la forma `OPENCODE: no (<motivo>; <qué hacer>)`. */
const assertAvisoPreflight = (r) => {
  assert.match(r, /^OPENCODE: no \(.+; .+\)$/)
  assert.doesNotMatch(r, /\n/)
}

test('preflight pide que opencode corra y liste flash, sin pedir pro', () => {
  const correr = (version, modelos) => (arg) => (arg === '--version' ? version : modelos)
  assert.equal(preflight(correr({ status: 0, stdout: 'opencode v2.4.3\n' }, { status: 0, stdout: `otro/modelo\r\n${MODELO}\r\n` })), `OPENCODE: opencode v2.4.3 · ${MODELO}`)
  const sinLista1 = preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'opencode/deepseek-v4.1-flash-free' }))
  assert.equal(sinLista1, `OPENCODE: no (opencode models no lista ${MODELO}; revisa que la suscripción OpenCode Go esté activa y conectada en opencode)`)
  assertAvisoPreflight(sinLista1)
  const sinLista2 = preflight(correr({ status: 0, stdout: 'opencode v2.4.3' }, { status: 0, stdout: 'deepseek/deepseek-flash\r\nopencode-go/deepseek-v4-pro' }))
  assert.equal(sinLista2, `OPENCODE: no (opencode models no lista ${MODELO}; revisa que la suscripción OpenCode Go esté activa y conectada en opencode)`)
  assertAvisoPreflight(sinLista2)
  const sinVersion = preflight(correr({ status: null, error: new Error('spawn opencode ENOENT') }, {}))
  assert.equal(sinVersion, 'OPENCODE: no (opencode --version no corrió: spawn opencode ENOENT; instala opencode o prueba «opencode --version» en la terminal)')
  assertAvisoPreflight(sinVersion)
})

test('preflight da la causa real cuando opencode models falla o vence', () => {
  const correr = (version, modelos) => (arg) => (arg === '--version' ? version : modelos)
  const bien = { status: 0, stdout: 'opencode v2.4.3' }
  const sinRed = preflight(correr(bien, { status: 1, stdout: '', stderr: 'Error: sin red\n' }))
  assert.equal(sinRed, 'OPENCODE: no (opencode models no corrió: Error: sin red; prueba «opencode models» en la terminal)')
  assertAvisoPreflight(sinRed)
  const vencido = preflight(correr(bien, { status: null, error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) }))
  assert.equal(vencido, 'OPENCODE: no (opencode models no corrió: tardó más de 60 s; prueba «opencode models» en la terminal)')
  assertAvisoPreflight(vencido)
  const sinCausa = preflight(correr(bien, { status: 1, stdout: '', stderr: '' }))
  assert.equal(sinCausa, 'OPENCODE: no (opencode models no corrió; prueba «opencode models» en la terminal)')
  assertAvisoPreflight(sinCausa)
  const recortado = preflight(correr(bien, { status: 1, stdout: '', stderr: 'x'.repeat(300) }))
  assert.equal(recortado, `OPENCODE: no (opencode models no corrió: ${'x'.repeat(200)}; prueba «opencode models» en la terminal)`)
  assertAvisoPreflight(recortado)
})

test('preflight junta en una línea el stderr de --version con dos líneas', () => {
  const correr = (arg) => (arg === '--version' ? { status: 1, stdout: '', stderr: 'primera\nsegunda\n' } : {})
  const r = preflight(correr)
  assert.match(r, /opencode --version no corrió: primera segunda/)
  assert.equal(r, 'OPENCODE: no (opencode --version no corrió: primera segunda; instala opencode o prueba «opencode --version» en la terminal)')
  assertAvisoPreflight(r)
})

test('el vínculo anota la sesión de opencode de un frente apenas llega su primer evento', async () => {
  const leer = registrosNuevos('vinculo-frente')
  process.env.QCC_IMPL_TMP = temporal('vinculo-frente-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-frente'
  try {
    const ejecutar = async (args, ms, config, alTrozo) => {
      assert.equal(typeof alTrozo, 'function')
      alTrozo(jsonl({ type: 'step_start' }))
      const lineas = leer()
      assert.equal(lineas.length, 1)
      assertVinculo(lineas[0], 'claude-frente', 'ses_abc')
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    const r = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    assert.match(r, /^ESTADO: HECHO\n/)
    assert.equal(leer().length, 1)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('el vínculo anota la sesión de opencode de un rol apenas llega su primer evento', async () => {
  const leer = registrosNuevos('vinculo-rol')
  process.env.QCC_IMPL_TMP = temporal('vinculo-rol-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-rol'
  try {
    const ejecutar = async (args, ms, config, alTrozo) => {
      assert.equal(typeof alTrozo, 'function')
      alTrozo(jsonl({ type: 'step_start' }))
      const lineas = leer()
      assert.equal(lineas.length, 1)
      assertVinculo(lineas[0], 'claude-rol', 'ses_abc')
      return { salida: jsonl(texto('ARCHIVOS\n- a.mjs:1 — x')), error: '', codigo: 0, vencida: false }
    }
    const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: a', ejecutar)
    assert.match(r, /^ARCHIVOS\n- a\.mjs:1 — x/)
    assert.equal(leer().length, 1)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('un lote anota una línea íntegra por cada parte con su propio sessionID', async () => {
  const leer = registrosNuevos('vinculo-lote')
  process.env.QCC_IMPL_TMP = temporal('vinculo-lote-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-lote'
  try {
    const ejecutar = async (args, ms, config, alTrozo) => {
      assert.equal(typeof alTrozo, 'function')
      const id = path.basename(args[args.indexOf('--file') + 1]).match(/opencode-(\w+)\.md$/)[1]
      const sessionID = `ses_${id}`
      alTrozo(jsonl({ type: 'step_start', sessionID }))
      assert.equal(leer().filter((l) => l.opencode === sessionID).length, 1)
      await new Promise((r) => setTimeout(r, 20))
      return { salida: jsonl({ type: 'step_start', sessionID }, texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    const salida = await lote(['--lote'], '>>> 1\nPEDIDO: x\nARCHIVOS: a.mjs\nTAREA: y\n>>> 2\nPEDIDO: x\nARCHIVOS: b.mjs\nTAREA: z', ejecutar)
    assert.match(salida, /^>>> 1\nESTADO: HECHO\n[\s\S]*\n\n>>> 2\nESTADO: HECHO\n/)
    const lineas = leer()
    assert.equal(lineas.length, 2)
    assert.deepEqual(lineas.map((l) => l.opencode).sort(), ['ses_1', 'ses_2'])
    for (const linea of lineas) assertVinculo(linea, 'claude-lote', linea.opencode)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('una corrección no repite la línea del vínculo', async () => {
  const leer = registrosNuevos('vinculo-correccion')
  process.env.QCC_IMPL_TMP = temporal('vinculo-correccion-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-correccion'
  try {
    const encargo = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
    const nuevo = async (args, ms, config, alTrozo) => {
      assert.equal(typeof alTrozo, 'function')
      alTrozo(jsonl({ type: 'step_start', sessionID: 'ses_abc' }))
      assert.equal(leer().length, 1)
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    await trabajar(['--frente', '1'], encargo, nuevo)
    const correccion = async (args, ms, config, alTrozo) => {
      alTrozo(jsonl({ type: 'step_start', sessionID: 'ses_abc' }))
      assert.ok(args.includes('--session'))
      return { salida: jsonl({ type: 'step_start', sessionID: 'ses_abc' }, texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    const r = await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: x', correccion)
    assert.match(r, /^ESTADO: HECHO\n/)
    const lineas = leer()
    assert.equal(lineas.length, 1)
    assertVinculo(lineas[0], 'claude-correccion', 'ses_abc')
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('el cierre de un frente cortado no anota otra línea del vínculo', async () => {
  const leer = registrosNuevos('vinculo-cierre')
  process.env.QCC_IMPL_TMP = temporal('vinculo-cierre-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-cierre'
  try {
    const llamadas = []
    const ejecutar = async (args, ms, config, alTrozo) => {
      llamadas.push(args)
      if (llamadas.length === 1) {
        assert.equal(typeof alTrozo, 'function')
        alTrozo(jsonl({ type: 'step_start', sessionID: 'ses_corte' }))
        const lineas = leer()
        assert.equal(lineas.length, 1)
        assertVinculo(lineas[0], 'claude-cierre', 'ses_corte')
        return { salida: jsonl({ type: 'step_start', sessionID: 'ses_corte' }, herramienta('write', { path: 'a.mjs' }), texto('voy por el test'), paso(10, 4, 0, 100, 0, 0.001)), error: '', codigo: null, vencida: true }
      }
      assert.ok(args.includes('--session'))
      assert.equal(alTrozo, undefined)
      return { salida: jsonl(texto('cerré con lo que tenía')), error: '', codigo: 0, vencida: false }
    }
    const r = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    assert.match(r, /^ESTADO: PARCIAL\n/)
    assert.equal(llamadas.length, 2)
    const lineas = leer()
    assert.equal(lineas.length, 1)
    assertVinculo(lineas[0], 'claude-cierre', 'ses_corte')
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('el vínculo junta un evento partido en dos trozos, directo y dentro de trabajar', async () => {
  const leer = registrosNuevos('vinculo-trozos')
  process.env.QCC_IMPL_TMP = temporal('vinculo-trozos-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-trozos'
  try {
    const alTrozo = vinculoDe('c1')
    const [uno, dos] = eventoPartido({ type: 'step_start', sessionID: 'ses_parte' })
    alTrozo(uno)
    assert.equal(fs.existsSync(path.join(process.env.FLUJOS_REGISTROS, 'opencode-sesiones.jsonl')), false)
    alTrozo(`${dos}\r\n`)
    assert.equal(leer().length, 1)
    assertVinculo(leer()[0], 'c1', 'ses_parte')
    alTrozo(jsonl({ type: 'step_start', sessionID: 'ses_otro' }))
    assert.equal(leer().length, 1)
    const leerTrabajo = registrosNuevos('vinculo-trozos-trabajar')
    const ejecutar = async (args, ms, config, alTrozoTrabajo) => {
      assert.equal(typeof alTrozoTrabajo, 'function')
      const [a, b] = eventoPartido({ type: 'step_start', sessionID: 'ses_partido' })
      alTrozoTrabajo(a)
      assert.equal(fs.existsSync(path.join(process.env.FLUJOS_REGISTROS, 'opencode-sesiones.jsonl')), false)
      alTrozoTrabajo(`${b}\n`)
      const lineas = leerTrabajo()
      assert.equal(lineas.length, 1)
      assertVinculo(lineas[0], 'claude-trozos', 'ses_partido')
      return { salida: jsonl({ type: 'step_start', sessionID: 'ses_partido' }, texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    assert.equal(leerTrabajo().length, 1)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('sin CLAUDE_CODE_SESSION_ID no hay vínculo ni se crea la carpeta de registros', async () => {
  const leer = registrosNuevos('vinculo-sin-id')
  const carpeta = process.env.FLUJOS_REGISTROS
  const previo = process.env.CLAUDE_CODE_SESSION_ID
  process.env.QCC_IMPL_TMP = temporal('vinculo-sin-id-tmp')
  try {
    delete process.env.CLAUDE_CODE_SESSION_ID
    assert.equal(vinculoDe(), undefined)
    const ejecutar = async (args, ms, config, alTrozo) => {
      alTrozo(jsonl({ type: 'step_start', sessionID: 'ses_abc' }))
      return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
    }
    await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
    assert.equal(fs.existsSync(carpeta), false)
    assert.deepEqual(leer(), [])
  } finally {
    if (previo === undefined) delete process.env.CLAUDE_CODE_SESSION_ID
    else process.env.CLAUDE_CODE_SESSION_ID = previo
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

const RETRY_LIMITE = { type: 'retry', attempt: 5, error: { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429 } }

test('un frente limitado por el proveedor corta en una llamada con PARCIAL y la indicación', async () => {
  const tmp = temporal('frente-limite')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-fl'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    assert.equal(typeof alTrozo, 'function')
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return { salida: jsonl(RETRY_LIMITE), error: '', codigo: null, vencida: true }
  }
  const r = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
  assert.equal(llamadas, 1)
  assert.match(r, /^ESTADO: PARCIAL\n/)
  assert.match(r, /\nNOTAS: límite del proveedor: Rate limit exceeded \(no se relanza ni escala a Opus: cierra DETENIDO\)\n/)
  assert.doesNotMatch(r, /se pasó de 7 min/)
})

test('un explorador limitado por el proveedor corta en una llamada con SIN RESPUESTA y la indicación', async () => {
  const tmp = temporal('explorador-limite')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-el'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    assert.equal(typeof alTrozo, 'function')
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return { salida: jsonl(RETRY_LIMITE), error: '', codigo: null, vencida: true }
  }
  const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar)
  assert.equal(llamadas, 1)
  assert.match(r, /^SIN RESPUESTA: límite del proveedor: Rate limit exceeded \(no se relanza ni escala a Opus: cierra DETENIDO\)\n/)
})

test('un límite durante el cierre de un explorador cortado por tiempo pasa a ser el motivo', async () => {
  const tmp = temporal('explorador-cierre-limite')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-ecl'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    if (llamadas === 1) return { salida: jsonl(texto('NOTAS: a.mjs:1 · bug — x'), paso(10, 4, 0, 100, 0, 0.001)), error: '', codigo: null, vencida: true }
    assert.equal(typeof alTrozo, 'function')
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return { salida: jsonl(RETRY_LIMITE), error: '', codigo: 0, vencida: false }
  }
  const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar)
  assert.equal(llamadas, 2)
  assert.match(r, /^SIN RESPUESTA: límite del proveedor: Rate limit exceeded \(no se relanza ni escala a Opus: cierra DETENIDO\)\n/)
})

test('un frente cortado por el límite con un ESTADO intermedio no cambia el motivo por el corte', async () => {
  const tmp = temporal('frente-limite-intermedio')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-fli'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return {
      salida: jsonl(texto('Voy por la mitad.\nESTADO: falta el test'), herramienta('write', { path: 'a.mjs' }), RETRY_LIMITE),
      error: '',
      codigo: null,
      vencida: true,
    }
  }
  const r = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
  assert.equal(llamadas, 1)
  assert.match(r, /^ESTADO: PARCIAL\n/)
  assert.match(r, /\nNOTAS: límite del proveedor: Rate limit exceeded \(no se relanza ni escala a Opus: cierra DETENIDO\)\n/)
  assert.doesNotMatch(r, /se pasó de 7 min/)
})

test('un explorador cortado por el límite con ARCHIVOS intermedio no cambia el motivo por el corte', async () => {
  const tmp = temporal('explorador-limite-intermedio')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-eli'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return {
      salida: jsonl(texto('ARCHIVOS que voy a leer: a, b'), RETRY_LIMITE),
      error: '',
      codigo: null,
      vencida: true,
    }
  }
  const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: src/', ejecutar)
  assert.equal(llamadas, 1)
  assert.match(r, /^SIN RESPUESTA: límite del proveedor: Rate limit exceeded \(no se relanza ni escala a Opus: cierra DETENIDO\)\n/)
  assert.doesNotMatch(r, /se pasó de 6 min/)
})

test('un frente que se recupera de un límite y da su bloque HECHO sigue HECHO', async () => {
  const tmp = temporal('frente-recuperado')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-fr'
  let llamadas = 0
  const ejecutar = async (args, ms, config, alTrozo) => {
    llamadas++
    assert.equal(alTrozo(jsonl(RETRY_LIMITE)), true)
    return { salida: jsonl(RETRY_LIMITE, texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  const r = await trabajar(['--frente', '1'], 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y', ejecutar)
  assert.equal(llamadas, 1)
  assert.match(r, /^ESTADO: HECHO\n/)
  assert.doesNotMatch(r, /límite del proveedor/)
})

test('si no se puede escribir el vínculo, la corrida no cambia ni falla', async () => {
  const archivo = path.join(temporal('vinculo-imposible'), 'normal.txt')
  fs.writeFileSync(archivo, 'x')
  const ejecutar = async (args, ms, config, alTrozo) => {
    alTrozo?.(jsonl({ type: 'step_start' }))
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-imposible'
  const entrada = 'PEDIDO: x\nFRENTE: 1 · a\nARCHIVOS: a.mjs\nTAREA: y'
  try {
    const leer = registrosNuevos('vinculo-buena')
    process.env.QCC_IMPL_TMP = temporal('vinculo-buena-tmp')
    const bueno = await trabajar(['--frente', '1'], entrada, ejecutar)
    assert.equal(leer().length, 1)
    process.env.FLUJOS_REGISTROS = path.join(archivo, 'sub')
    process.env.QCC_IMPL_TMP = temporal('vinculo-mala-tmp')
    const malo = await trabajar(['--frente', '1'], entrada, ejecutar)
    assert.equal(malo, bueno)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('opencode() reenvía los trozos reales al vínculo y el rol lo ve antes de terminar', async () => {
  const bin = opencodeFalso()
  const previoPath = process.env.PATH
  const previo = process.env.CLAUDE_CODE_SESSION_ID
  const leer = registrosNuevos('opencode-real-rol')
  process.env.QCC_IMPL_TMP = temporal('opencode-real-rol-tmp')
  process.env.CLAUDE_CODE_SESSION_ID = 'claude-real'
  try {
    process.env.PATH = `${bin}${path.delimiter}${previoPath ?? ''}`
    const r = await trabajar(['--rol', 'explorador', '--frente', '1'], 'PEDIDO: x\nÁREA: a')
    assert.match(r, /vinculo visto/)
    const lineas = leer()
    assert.equal(lineas.length, 1)
    assertVinculo(lineas[0], 'claude-real', 'ses_fake')
  } finally {
    if (previoPath === undefined) delete process.env.PATH
    else process.env.PATH = previoPath
    if (previo === undefined) delete process.env.CLAUDE_CODE_SESSION_ID
    else process.env.CLAUDE_CODE_SESSION_ID = previo
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('analizar ignora líneas que no son objetos y una última truncada, y conserva los eventos sanos', () => {
  const sanos = jsonl({ type: 'step_start' }, texto('hola'), paso(10, 4, 2, 100, 5, 0.001))
  const conRuido = [
    JSON.stringify({ type: 'step_start', sessionID: 'ses_abc' }),
    'null',
    '7',
    'texto suelto',
    JSON.stringify(texto('hola')),
    JSON.stringify({ ...paso(10, 4, 2, 100, 5, 0.001), sessionID: 'ses_abc' }),
    '{"type":"text","sessi',
  ].join('\r\n')
  const r = analizar(conRuido, [], CWD)
  const esperado = analizar(sanos, [], CWD)
  assert.equal(r.sesion, esperado.sesion)
  assert.equal(r.texto, esperado.texto)
  assert.deepEqual(r.tokens, esperado.tokens)
  assert.equal(r.pedidos, esperado.pedidos)
  assert.deepEqual(r.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 6 })
})

test('un frente nuevo tolera un estado previo vacío, null o roto y guarda pedidos y tokens', async () => {
  for (const [i, previo] of ['{}', 'null', '{'].entries()) {
    const tmp = temporal(`estado-corrupto-${i}`)
    const sesion = `sesion-corrupta-${i}`
    process.env.QCC_IMPL_TMP = tmp
    process.env.CLAUDE_CODE_SESSION_ID = sesion
    const archivo = path.join(tmp, `${sesion}.opencode-1.json`)
    fs.writeFileSync(archivo, previo)
    let llamado = 0
    const ejecutar = async () => {
      llamado++
      return { salida: jsonl(texto(BLOQUE), paso(10, 4, 2, 100, 5, 0.001)), error: '', codigo: 0, vencida: false }
    }
    const r = await trabajar(['--frente', '1'], 'FRENTE: 1', ejecutar)
    assert.equal(llamado, 1, previo)
    assert.match(r, /^ESTADO: HECHO\n/, previo)
    const estado = JSON.parse(fs.readFileSync(archivo, 'utf8'))
    assert.equal(estado.pedidos, 1, previo)
    assert.deepEqual(estado.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 6 }, previo)
  }
})

test('--corregir con estado roto rechaza sin sesión y con sesión corre y suma la corrección', async () => {
  const tmp = temporal('corregir-roto')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-croto'
  const archivo = path.join(tmp, 'sesion-croto.opencode-1.json')
  fs.writeFileSync(archivo, '{')
  let llamado = 0
  const ejecutar = async () => {
    llamado++
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await assert.rejects(trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: x', ejecutar), /sin sesión de opencode de 1/)
  assert.equal(llamado, 0)
  fs.writeFileSync(archivo, JSON.stringify({ sesion: 'ses_abc' }))
  const argsVistos = []
  const corregir = async (args) => {
    argsVistos.push(args)
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: x', corregir)
  assert.ok(argsVistos[0].includes('--session'))
  assert.equal(argsVistos[0][argsVistos[0].indexOf('--session') + 1], 'ses_abc')
  assert.equal(JSON.parse(fs.readFileSync(archivo, 'utf8')).correcciones, 1)
})

test('trabajar rechaza una entrada vacía o solo con espacios sin llamar a ejecutar ni escribir archivos', async () => {
  for (const [i, entrada] of ['', ' \n'].entries()) {
    const tmp = temporal(`entrada-vacia-${i}`)
    process.env.QCC_IMPL_TMP = tmp
    process.env.CLAUDE_CODE_SESSION_ID = 'sesion-vacia'
    let llamado = 0
    const ejecutar = async () => {
      llamado++
      return { salida: '', error: '', codigo: 0, vencida: false }
    }
    await assert.rejects(trabajar(['--frente', '1'], entrada, ejecutar, 'pedido x'), (e) => {
      assert.equal(e.message, 'sin encargo: la entrada está vacía')
      return true
    })
    assert.equal(llamado, 0)
    assert.equal(fs.existsSync(path.join(tmp, 'sesion-vacia.opencode-1.md')), false)
    assert.equal(fs.existsSync(path.join(tmp, 'sesion-vacia.opencode-1.json')), false)
  }
})

test('la línea de comandos rechaza --lote con stdin vacío con código 2 y --lote sin partes', () => {
  const dir = temporal('cli-lote-vacio')
  execFileSync('git', ['init', '-q', dir])
  const env = corrida('sesion-lote-vacio')
  const r = spawnSync(process.execPath, [SCRIPT, '--lote'], { cwd: dir, input: '', encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /^--lote sin partes: /)
  assert.equal(r.stdout, '')
})

test('vinculoDe ignora líneas rotas, null e ids sin ses_ y anota el primero válido', () => {
  const leer = registrosNuevos('vinculo-ruido')
  try {
    const alTrozo = vinculoDe('claude-ruido')
    alTrozo(`${'{roto\nnull\n7\n'}${JSON.stringify({ sessionID: 'otro' })}\r\n${JSON.stringify({ sessionID: 42 })}\r\n`)
    assert.equal(fs.existsSync(path.join(process.env.FLUJOS_REGISTROS, 'opencode-sesiones.jsonl')), false)
    alTrozo(`${JSON.stringify({ sessionID: 'ses_uno' })}\n${JSON.stringify({ sessionID: 'ses_dos' })}\n`)
    const lineas = leer()
    assert.equal(lineas.length, 1)
    assertVinculo(lineas[0], 'claude-ruido', 'ses_uno')
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('dos vinculos con trozos intercalados escriben cada uno su linea integra', () => {
  const leer = registrosNuevos('vinculo-intercalado')
  try {
    const [a1, a2] = eventoPartido({ type: 'step_start', sessionID: 'ses_uno' })
    const [b1, b2] = eventoPartido({ type: 'step_start', sessionID: 'ses_dos' })
    const v1 = vinculoDe('claude-uno')
    const v2 = vinculoDe('claude-dos')
    v1(a1)
    v2(b1)
    v1(`${a2}\n`)
    v2(`${b2}\n`)
    const lineas = leer()
    assert.equal(lineas.length, 2)
    assert.deepEqual(lineas.map((l) => [l.claude, l.opencode]).sort(), [['claude-dos', 'ses_dos'], ['claude-uno', 'ses_uno']])
    for (const linea of lineas) assertVinculo(linea, linea.claude, linea.opencode)
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('vinculoDe escribe en su propia linea aunque el archivo termine en una linea truncada sin salto', () => {
  registrosNuevos('vinculo-truncado')
  try {
    const archivo = path.join(process.env.FLUJOS_REGISTROS, 'opencode-sesiones.jsonl')
    fs.mkdirSync(process.env.FLUJOS_REGISTROS, { recursive: true })
    fs.writeFileSync(archivo, '{"v":1,"t":"2026')
    vinculoDe('claude-truncado')(`${JSON.stringify({ sessionID: 'ses_nueva' })}\n`)
    const lineas = fs.readFileSync(archivo, 'utf8').split('\n')
    assert.equal(lineas[0], '{"v":1,"t":"2026')
    assertVinculo(JSON.parse(lineas[1]), 'claude-truncado', 'ses_nueva')
  } finally {
    process.env.FLUJOS_REGISTROS = REGISTROS
  }
})

test('pedidoLiteral de dos sesiones con el mismo QCC_IMPL_TMP deja cada pedido en su archivo', () => {
  const e1 = corrida('sesion-p1', '-p uno')
  const e2 = corrida('sesion-p2', '-p dos')
  const previo = { QCC_IMPL_TMP: process.env.QCC_IMPL_TMP, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }
  try {
    fs.copyFileSync(path.join(e2.QCC_IMPL_TMP, 'sesion-p2.json'), path.join(e1.QCC_IMPL_TMP, 'sesion-p2.json'))
    Object.assign(process.env, e1, { QCC_IMPL_TMP: e1.QCC_IMPL_TMP })
    const uno = pedidoLiteral()
    Object.assign(process.env, e2, { QCC_IMPL_TMP: e1.QCC_IMPL_TMP })
    const dos = pedidoLiteral()
    assert.notEqual(uno.archivo, dos.archivo)
    assert.equal(uno.archivo, path.join(e1.QCC_IMPL_TMP, 'sesion-p1.opencode-pedido.txt'))
    assert.equal(dos.archivo, path.join(e1.QCC_IMPL_TMP, 'sesion-p2.opencode-pedido.txt'))
    assert.equal(fs.readFileSync(uno.archivo, 'utf8'), 'uno')
    assert.equal(fs.readFileSync(dos.archivo, 'utf8'), 'dos')
  } finally {
    for (const k of Object.keys(previo)) {
      if (previo[k] === undefined) delete process.env[k]
      else process.env[k] = previo[k]
    }
  }
})

test('prohibido de un comando vacío es false', () => {
  assert.equal(prohibido(''), false)
})

test('la línea de comandos con --preflight y opencode falso que falla en --version dice que no corrió', () => {
  const bin = opencodeFalso()
  const previoPath = process.env.PATH
  const env = corrida('sesion-preflight')
  try {
    process.env.PATH = `${bin}${path.delimiter}${previoPath ?? ''}`
    const r = spawnSync(process.execPath, [SCRIPT, '--preflight'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
    assert.equal(r.status, 0)
    assert.equal(r.stdout, 'OPENCODE: no (opencode --version no corrió; instala opencode o prueba «opencode --version» en la terminal)\n')
    assert.deepEqual(r.stdout.trimEnd().split('\n'), [r.stdout.trimEnd()])
    assert.match(r.stdout.trimEnd(), /^OPENCODE: no \(.*\)$/)
  } finally {
    if (previoPath === undefined) delete process.env.PATH
    else process.env.PATH = previoPath
  }
})

test('preflight sin stdout en models dice que no lista MODELO', () => {
  const correr = (arg) => (arg === '--version' ? { status: 0, stdout: '1.0' } : {})
  const r = preflight(correr)
  assert.equal(r, `OPENCODE: no (opencode models no lista ${MODELO}; revisa que la suscripción OpenCode Go esté activa y conectada en opencode)`)
  assert.match(r, /^OPENCODE: no \(.*; .*\)$/)
  assert.doesNotMatch(r, /\n/)
})

test('analizar tolera toolCalls, textos y cifras con forma mala y conserva lo sano', () => {
  const r = analizar(jsonl(
    herramienta('write', { path: 'src/a.mjs' }, { metadata: { toolCalls: {} } }),
    herramienta('read', {}, { metadata: { toolCalls: [null, { tool: 'write', state: { status: 'completed', input: { path: 'src/fuera.mjs' } } }] } }),
    texto('sano'),
    texto(7),
    texto(''),
    { type: 'step_finish', part: { tokens: { input: '9' }, cost: 'x' } },
    paso(10, 4, 2, 100, 5, 0.001),
  ), ['src/a.mjs'], CWD)
  assert.equal(r.sesion, 'ses_abc')
  assert.equal(r.texto, 'sano')
  assert.deepEqual(r.textos, ['sano'])
  assert.deepEqual(r.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 6 })
  assert.equal(r.costo, 0.001)
  assert.equal(r.pedidos, 2)
  assert.deepEqual(r.fuera, ['src/fuera.mjs'])
  assert.doesNotThrow(() => reporte(r))
})

test('--corregir con estado previo de campos con forma mala sanea cifras, tokens y archivos', async () => {
  const tmp = temporal('corregir-malo')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-mala'
  const archivo = path.join(tmp, 'sesion-mala.opencode-1.json')
  fs.writeFileSync(archivo, JSON.stringify({
    sesion: 'ses_abc',
    archivos: {},
    pedidos: '2',
    costo: 'x',
    correcciones: null,
    tokens: { entrada: '9', otra: 1 },
  }))
  const ejecutar = async () => ({ salida: jsonl(texto(BLOQUE), paso(10, 4, 2, 100, 5, 0.001)), error: '', codigo: 0, vencida: false })
  await trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: x', ejecutar)
  const estado = JSON.parse(fs.readFileSync(archivo, 'utf8'))
  assert.equal(estado.correcciones, 1)
  assert.equal(estado.pedidos, 1)
  assert.equal(estado.costo, 0.001)
  assert.deepEqual(estado.tokens, { entrada: 10, leidos: 100, escritos: 5, salida: 6 })
  assert.deepEqual(estado.archivos, [])
})

test('--corregir con sesión previa que no es texto se rechaza sin llamar a ejecutar', async () => {
  const tmp = temporal('corregir-sesion-numero')
  process.env.QCC_IMPL_TMP = tmp
  process.env.CLAUDE_CODE_SESSION_ID = 'sesion-cnum'
  const archivo = path.join(tmp, 'sesion-cnum.opencode-1.json')
  fs.writeFileSync(archivo, JSON.stringify({ sesion: 7 }))
  let llamado = 0
  const ejecutar = async () => {
    llamado++
    return { salida: jsonl(texto(BLOQUE)), error: '', codigo: 0, vencida: false }
  }
  await assert.rejects(trabajar(['--frente', '1', '--corregir'], 'ANTERIOR: x', ejecutar), /sin sesión de opencode de 1/)
  assert.equal(llamado, 0)
})

test('pedidoLiteral con pedido.txt vacío lee el pedido del transcript y lo deja en el archivo', () => {
  const env = corrida('sesion-pvacio', '-p pedido del transcript')
  const previo = { QCC_IMPL_TMP: process.env.QCC_IMPL_TMP, CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }
  try {
    Object.assign(process.env, env)
    const archivo = path.join(env.QCC_IMPL_TMP, 'sesion-pvacio.opencode-pedido.txt')
    fs.writeFileSync(archivo, '')
    assert.deepEqual(pedidoLiteral(), { archivo, texto: 'pedido del transcript' })
    assert.equal(fs.readFileSync(archivo, 'utf8'), 'pedido del transcript')
  } finally {
    for (const k of Object.keys(previo)) {
      if (previo[k] === undefined) delete process.env[k]
      else process.env[k] = previo[k]
    }
  }
})

test('analizar ignora las rutas de edición que no son texto', () => {
  const r = analizar(jsonl(
    herramienta('edit', { path: 123 }),
    herramienta('write', { path: { ruta: 'x' } }),
    herramienta('edit', { filePath: true }),
    herramienta('edit', { path: 'src/a.mjs' }),
  ), ['src/a.mjs'], CWD)
  assert.deepEqual(r.editados, ['src/a.mjs'])
  assert.deepEqual(r.fuera, [])
})

test('TOKENS redondea el costo a la millonésima más cercana', () => {
  const r = analizar(jsonl(paso(10, 5, 0, 20, 0, 0.0000017), texto(BLOQUE)), ['src/a.mjs'], CWD)
  assert.match(reporte(r), /^TOKENS: .* · costo 0\.000002$/m)
})

test('preflight reconoce el modelo aunque su línea traiga espacios alrededor', () => {
  const correr = (arg) => ({ status: 0, stdout: arg === '--version' ? 'opencode v2.4.3\n' : `otro/modelo\r\n\t${MODELO}  \r\n` })
  assert.equal(preflight(correr), `OPENCODE: opencode v2.4.3 · ${MODELO}`)
})
