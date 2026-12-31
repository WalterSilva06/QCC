import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PASOS, deducir, lineasDeducidas, lineaOmitidos } from './verificar.mjs'

const LOCK = ['pnpm-lock.yaml']
const NPM = ['package-lock.json']
const cmds = (r) => r.pasos.map((p) => p.cmd)

test('PASOS tiene typecheck, lint, test y build en ese orden', () => {
  assert.deepEqual(PASOS, ['typecheck', 'lint', 'test', 'build'])
})

test('deducir toma typecheck, lint, test y build en orden y nunca dev, start ni preview', () => {
  const r = deducir({ scripts: { dev: 'vp dev', build: 'vp build', start: 'node s.mjs', preview: 'vp preview', test: 'vp test run', lint: 'vp lint .', typecheck: 'tsc --noEmit' } }, LOCK)
  assert.deepEqual(cmds(r), ['pnpm typecheck', 'pnpm lint', 'pnpm test', 'pnpm build'])
})

test('deducir agrega --run a vitest o vp test sin run, y no a los que ya lo traen', () => {
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest' } }, LOCK)), ['pnpm test --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vp test' } }, LOCK)), ['pnpm test --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest --coverage' } }, LOCK)), ['pnpm test --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest run' } }, LOCK)), ['pnpm test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vp test run' } }, LOCK)), ['pnpm test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest --run' } }, LOCK)), ['pnpm test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'node --test' } }, LOCK)), ['pnpm test'])
  // `vitest` detrás de otro script: también watch.
  assert.deepEqual(cmds(deducir({ scripts: { test: 'pnpm test:unit', 'test:unit': 'vitest' } }, LOCK)), ['pnpm test --run'])
})

test('deducir omite scripts peligrosos por texto y por llamar a otro peligroso', () => {
  const r = deducir({ scripts: { test: 'vitest watch', lint: 'eslint . --fix', build: 'pnpm build:web && pnpm deploy:web', 'build:web': 'vite build', 'deploy:web': 'vercel --prod', typecheck: 'tsc --watch' } }, LOCK)
  assert.deepEqual(cmds(r), [])
  assert.deepEqual(r.omitidos, ['typecheck: «--watch»', 'lint: «--fix»', 'test: «watch»', 'build: «deploy»'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'jest --watchAll=false' } }, LOCK)), ['pnpm test'])
  for (const test of ['ng test --watch=false', 'jest --watch=false', 'vitest --watch=false']) {
    assert.deepEqual(cmds(deducir({ scripts: { test } }, LOCK)), ['pnpm test'], test)
  }
  for (const test of ['jest --watch=true', 'jest --watch=false && jest --watch']) {
    const r = deducir({ scripts: { test } }, LOCK)
    assert.deepEqual([cmds(r), r.omitidos], [[], ['test: «--watch»']], test)
  }
  const execWatch = deducir({ scripts: { test: 'npm exec vitest --watch=false' } }, NPM)
  assert.deepEqual([cmds(execWatch), execWatch.omitidos], [[], ['test: vitest sin run con npm exec sin --']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec -- vitest --watch=false' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest', build: 'vite build --mode .env.production', lint: 'pnpm db' , db: 'prisma migrate dev' } }, LOCK)), ['pnpm test --run'])
  assert.deepEqual(deducir({ scripts: { build: 'node --env-file=.env.local build.mjs', test: 'vitest run --env-file=.env' } }, LOCK).omitidos, ['test: «--env-file»', 'build: «--env-file»'])
})

test('deducir sigue los scripts llamados con opciones del gestor', () => {
  for (const test of ['pnpm --silent db', 'npm run -s db', 'pnpm run --silent db', 'pnpm -C . db', 'yarn --silent db']) {
    const r = deducir({ scripts: { test, db: 'prisma migrate dev' } }, LOCK)
    assert.deepEqual([r.pasos, r.omitidos], [[], ['db: «migrate»']], test)
  }
  assert.deepEqual(cmds(deducir({ scripts: { test: 'pnpm --silent unit', unit: 'vitest' } }, LOCK)), ['pnpm test --run'])
  const conPaquete = deducir({ scripts: { test: 'pnpm --filter db build', db: 'prisma migrate dev', build: 'vite build' } }, LOCK)
  assert.deepEqual([cmds(conPaquete), conPaquete.omitidos], [['pnpm test', 'pnpm build'], []])
})

test('deducir conserva rutas y argumentos con dev o start y descarta llamadas a dev, start o preview', () => {
  const seguro = deducir({ scripts: { test: 'node --test test/dev.test.mjs', lint: 'eslint src/start', build: 'vitest run --project dev' } }, LOCK)
  assert.deepEqual([cmds(seguro), seguro.omitidos], [['pnpm lint', 'pnpm test', 'pnpm build'], []])
  assert.deepEqual(deducir({ scripts: { build: 'pnpm run dev' } }, LOCK).omitidos, ['build: «dev»'])
  assert.deepEqual(deducir({ scripts: { test: 'npm run start', lint: 'yarn preview' } }, LOCK).omitidos, ['lint: «preview»', 'test: «start»'])
  assert.deepEqual(deducir({ scripts: { build: 'vite build', preview: 'vite preview' } }, LOCK).omitidos, [])
  for (const test of ['pnpm -r dev', 'pnpm -r --parallel run dev', 'pnpm --filter x dev', 'pnpm --filter=x dev', 'pnpm -F x run dev', 'pnpm run -r dev', 'pnpm -C web dev', 'pnpm --filter dev dev', 'pnpm --filter-prod x dev', 'pnpm -r --workspace-concurrency 1 dev']) {
    assert.deepEqual(deducir({ scripts: { test } }, LOCK).omitidos, ['test: «dev»'], test)
  }
  for (const test of ['pnpm --filter dev build', 'pnpm --filter-prod dev build', 'pnpm -F start run build', 'pnpm -C dev build', 'pnpm -r build', 'pnpm --filter x test -- dev']) {
    assert.deepEqual([cmds(deducir({ scripts: { test } }, LOCK)), deducir({ scripts: { test } }, LOCK).omitidos], [['pnpm test'], []], test)
  }
})

test('deducir omite servidores, deploys, publicaciones, migraciones y servidores de desarrollo directos', () => {
  const casos = [
    [{ build: 'vite build && gh-pages -d dist' }, 'build: «gh-pages»'],
    [{ build: 'tsc && npm publish' }, 'build: «publish»'],
    [{ build: 'prisma db push && next build' }, 'build: «db push»'],
    [{ build: 'vite build && vite preview' }, 'build: «vite preview»'],
    [{ test: 'serve dist' }, 'test: «serve»'],
    [{ test: 'next dev' }, 'test: «next dev»'],
    [{ test: 'next start' }, 'test: «next start»'],
    [{ test: 'vite dev' }, 'test: «vite dev»'],
    [{ test: 'astro dev' }, 'test: «astro dev»'],
    [{ test: 'astro preview' }, 'test: «astro preview»'],
    [{ test: 'nuxt dev' }, 'test: «nuxt dev»'],
    [{ build: 'semantic-release' }, 'build: «release»'],
    [{ test: 'firebase emulators:start' }, 'test: «firebase»'],
    [{ build: 'wrangler pages functions build' }, 'build: «wrangler»'],
    [{ build: 'netlify build' }, 'build: «netlify»'],
    [{ typecheck: 'tsc -w' }, 'typecheck: «-w»'],
    [{ test: 'jest --watchAll' }, 'test: «--watchAll»'],
    [{ test: 'jest --watchAll=true' }, 'test: «--watchAll»'],
  ]
  for (const [scripts, motivo] of casos) {
    const r = deducir({ scripts }, LOCK)
    assert.deepEqual([r.pasos, r.omitidos], [[], [motivo]])
  }
})

test('deducir no toma por peligroso el nombre de un archivo de test, y sí el comando que lo corre', () => {
  for (const test of ['node --test test/serve.test.mjs', 'node --test "test/deploy/*.test.mjs"', 'vitest run src/watch.spec.tsx', 'node --test release.test.js migrate.spec.ts']) {
    assert.deepEqual([cmds(deducir({ scripts: { test } }, LOCK)), deducir({ scripts: { test } }, LOCK).omitidos], [['pnpm test'], []], test)
  }
  for (const [test, motivo] of [['serve test/a.test.mjs', 'serve'], ['tsx watch a.test.ts', 'watch'], ['serve *.spec.ts', 'serve'], ['node --test --watch serve.test.mjs', '--watch'], ['node --env-file=.env.test.js a.mjs', '--env-file']]) {
    assert.deepEqual(deducir({ scripts: { test } }, LOCK).omitidos, [`test: «${motivo}»`], test)
  }
})

test('deducir omite el test por defecto de npm sin tests especificados', () => {
  const r = deducir({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }, LOCK)
  assert.deepEqual([r.pasos, r.omitidos], [[], ['test: «no test specified»']])
  assert.deepEqual(deducir({ scripts: { test: 'vitest run' } }, LOCK).omitidos, [])
})

test('deducir omite vitest sin run encadenado en cualquier orden', () => {
  const primero = deducir({ scripts: { test: 'vitest && node otro.mjs' } }, LOCK)
  assert.deepEqual([cmds(primero), primero.omitidos], [[], ['test: vitest sin run encadenado']])
  const ultimo = deducir({ scripts: { test: 'tsc --noEmit && vitest' } }, LOCK)
  assert.deepEqual([cmds(ultimo), ultimo.omitidos], [[], ['test: vitest sin run encadenado']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest run && node otro.mjs' } }, LOCK)), ['pnpm test'])
})

test('deducir no se cuelga con scripts que se llaman en ciclo', () => {
  assert.deepEqual(cmds(deducir({ scripts: { build: 'pnpm run build', test: 'pnpm a', a: 'pnpm test' } }, LOCK)), ['pnpm test', 'pnpm build'])
})

test('sin gestor deducido no se deducen pasos y se avisa', () => {
  const nada = deducir({ scripts: { build: 'vite build' } })
  assert.deepEqual([nada.pasos, nada.omitidos, nada.avisos], [[], [], ['sin pnpm-lock.yaml: no se deduce']])
  const yarn = deducir({ scripts: { test: 'vitest' } }, ['yarn.lock'])
  assert.deepEqual([yarn.pasos, yarn.avisos], [[], ['lockfile yarn.lock sin pnpm-lock.yaml: no se deduce']])
})

test('deducir con npm deduce los pasos en orden con npm run y sin avisos', () => {
  const r = deducir({ scripts: { dev: 'vp dev', build: 'vp build', start: 'node s.mjs', preview: 'vp preview', test: 'node --test', lint: 'vp lint .', typecheck: 'tsc --noEmit' } }, NPM)
  assert.deepEqual(cmds(r), ['npm run typecheck', 'npm run lint', 'npm run test', 'npm run build'])
  assert.deepEqual([r.omitidos, r.avisos], [[], []])
})

test('deducir con npm agrega -- --run a vitest o vp test directo sin run', () => {
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vp test' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest --coverage' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vp test run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest --run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'node --test' } }, NPM)), ['npm run test'])
})

test('deducir con npm reconoce vitest o vp test llamados por otro gestor como binarios', () => {
  assert.deepEqual(cmds(deducir({ scripts: { test: 'yarn vitest' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'pnpm vitest' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'pnpm vp test' } }, NPM)), ['npm run test -- --run'])
  const encadenado = deducir({ scripts: { test: 'tsc && yarn vitest' } }, NPM)
  assert.deepEqual([cmds(encadenado), encadenado.omitidos], [[], ['test: vitest sin run encadenado']])
})

test('deducir con npm omite vitest sin run con npm exec sin --', () => {
  const exec = deducir({ scripts: { test: 'npm exec vitest' } }, NPM)
  assert.deepEqual([cmds(exec), exec.omitidos], [[], ['test: vitest sin run con npm exec sin --']])
  const x = deducir({ scripts: { test: 'npm x vitest' } }, NPM)
  assert.deepEqual([cmds(x), x.omitidos], [[], ['test: vitest sin run con npm exec sin --']])
  const vp = deducir({ scripts: { test: 'npm exec vp test' } }, NPM)
  assert.deepEqual([cmds(vp), vp.omitidos], [[], ['test: vitest sin run con npm exec sin --']])
  for (const test of ['npm --silent exec vitest', 'npm -s exec vitest', 'npm --prefix web exec vitest', 'npm --no-install x vitest', 'npm exec --yes vitest']) {
    const r = deducir({ scripts: { test } }, NPM)
    assert.deepEqual([cmds(r), r.omitidos], [[], ['test: vitest sin run con npm exec sin --']], test)
  }
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec -- vitest' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm --silent exec -- vitest' } }, NPM)), ['npm run test -- --run'])
})

test('deducir con npm omite vitest sin run llamado desde otro script', () => {
  const directo = deducir({ scripts: { test: 'npm run unit', unit: 'vitest' } }, NPM)
  assert.deepEqual([cmds(directo), directo.omitidos], [[], ['test: vitest sin run llamado desde otro script']])
  const vp = deducir({ scripts: { test: 'npm run unit', unit: 'vp test' } }, NPM)
  assert.deepEqual([cmds(vp), vp.omitidos], [[], ['test: vitest sin run llamado desde otro script']])
  const dos = deducir({ scripts: { test: 'npm run a', a: 'npm run b', b: 'vitest' } }, NPM)
  assert.deepEqual([cmds(dos), dos.omitidos], [[], ['test: vitest sin run llamado desde otro script']])
  const ciclo = deducir({ scripts: { test: 'npm run a', a: 'npm run b', b: 'npm run a' } }, NPM)
  assert.deepEqual([cmds(ciclo), ciclo.omitidos], [['npm run test'], []])
  const conRun = deducir({ scripts: { test: 'npm run unit', unit: 'vitest run' } }, NPM)
  assert.deepEqual([cmds(conRun), conRun.omitidos], [['npm run test'], []])
})

test('deducir con npm no confunde el nombre de un script llamado con vitest', () => {
  const conRun = deducir({ scripts: { test: 'npm run test:vitest', 'test:vitest': 'vitest run' } }, NPM)
  assert.deepEqual([cmds(conRun), conRun.omitidos], [['npm run test'], []])
  const sinRun = deducir({ scripts: { test: 'npm run test:vitest', 'test:vitest': 'vitest' } }, NPM)
  assert.deepEqual([cmds(sinRun), sinRun.omitidos], [[], ['test: vitest sin run llamado desde otro script']])
})

test('deducir con npm omite vitest sin run encadenado', () => {
  const primero = deducir({ scripts: { test: 'vitest && echo x' } }, NPM)
  assert.deepEqual([cmds(primero), primero.omitidos], [[], ['test: vitest sin run encadenado']])
  const ultimo = deducir({ scripts: { test: 'tsc --noEmit && vitest' } }, NPM)
  assert.deepEqual([cmds(ultimo), ultimo.omitidos], [[], ['test: vitest sin run encadenado']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'vitest run && node x' } }, NPM)), ['npm run test'])
})

test('deducir salta el valor de --loglevel del gestor como opción con valor', () => {
  for (const test of ['npm --loglevel silent run unit', 'npm run --loglevel silent unit']) {
    const r = deducir({ scripts: { test, unit: 'vitest' } }, NPM)
    assert.deepEqual([cmds(r), r.omitidos], [[], ['test: vitest sin run llamado desde otro script']], test)
  }
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm --loglevel silent run unit', unit: 'vitest run' } }, NPM)), ['npm run test'])
  const exec = deducir({ scripts: { test: 'npm --loglevel silent exec vitest' } }, NPM)
  assert.deepEqual([cmds(exec), exec.omitidos], [[], ['test: vitest sin run con npm exec sin --']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm --loglevel silent exec -- vitest' } }, NPM)), ['npm run test -- --run'])
  const conDb = deducir({ scripts: { test: 'pnpm --loglevel silent db', db: 'migrate' } }, LOCK)
  assert.deepEqual([conDb.pasos, conDb.omitidos], [[], ['db: «migrate»']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'pnpm --loglevel silent unit', unit: 'vitest' } }, LOCK)), ['pnpm test --run'])
  const npmDev = deducir({ scripts: { test: 'npm --loglevel silent run dev' } }, NPM)
  assert.deepEqual([cmds(npmDev), npmDev.omitidos], [[], ['test: «dev»']])
})

test('deducir con npm exec sin -- no cuenta el --run que se queda npm', () => {
  for (const test of ['npm exec vitest --run', 'npm x vitest --run', 'npm exec vp test --run', 'npm --loglevel silent exec vitest --run']) {
    const r = deducir({ scripts: { test } }, NPM)
    assert.deepEqual([cmds(r), r.omitidos], [[], ['test: vitest sin run con npm exec sin --']], test)
  }
  const llamado = deducir({ scripts: { test: 'npm run unit', unit: 'npm exec vitest --run' } }, NPM)
  assert.deepEqual([cmds(llamado), llamado.omitidos], [[], ['test: vitest sin run llamado desde otro script']])
  const encadenado = deducir({ scripts: { test: 'npm exec vitest --run && node x' } }, NPM)
  assert.deepEqual([cmds(encadenado), encadenado.omitidos], [[], ['test: vitest sin run encadenado']])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec vitest run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec -- vitest --run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec vitest -- --run' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec vitest --run -- --coverage' } }, NPM)), ['npm run test -- --run'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec -c "vitest --run"' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npx vitest --run' } }, NPM)), ['npm run test'])
})

test('deducir con npm exec sin -- descarta --run con valor o entre comillas que se queda npm', () => {
  for (const test of ['npm exec vitest --run=true', 'npm exec vitest "--run"', "npm x vitest '--run'"]) {
    const r = deducir({ scripts: { test } }, NPM)
    assert.deepEqual([cmds(r), r.omitidos], [[], ['test: vitest sin run con npm exec sin --']], test)
  }
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec -c "vitest --run"' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'npm exec vitest -- "--run"' } }, NPM)), ['npm run test'])
})

test('deducir con npm omite scripts peligrosos por texto y por llamar a otro peligroso', () => {
  const r = deducir({ scripts: { test: 'vitest watch', lint: 'eslint . --fix', build: 'npm run build:web && npm run deploy:web', 'build:web': 'vite build', 'deploy:web': 'vercel --prod', typecheck: 'tsc --watch' } }, NPM)
  assert.deepEqual(cmds(r), [])
  assert.deepEqual(r.omitidos, ['typecheck: «--watch»', 'lint: «--fix»', 'test: «watch»', 'build: «deploy»'])
})

test('deducir con npm acepta package-lock.json, npm-shrinkwrap.json y packageManager npm', () => {
  assert.deepEqual(cmds(deducir({ scripts: { test: 'node --test' } }, NPM)), ['npm run test'])
  assert.deepEqual(cmds(deducir({ scripts: { test: 'node --test' } }, ['npm-shrinkwrap.json'])), ['npm run test'])
  const pm = deducir({ scripts: { test: 'node --test' }, packageManager: 'npm@10.9.0' }, NPM)
  assert.deepEqual([cmds(pm), pm.avisos], [['npm run test'], []])
})

test('deducir no elige npm con lockfiles mezclados ni packageManager de otro gestor', () => {
  const mezcla = deducir({ scripts: { test: 'vitest' } }, ['package-lock.json', 'yarn.lock'])
  assert.deepEqual([mezcla.pasos, mezcla.avisos], [[], ['lockfile package-lock.json, yarn.lock sin pnpm-lock.yaml: no se deduce']])
  const yarn = deducir({ scripts: { test: 'vitest' }, packageManager: 'yarn@4' }, NPM)
  assert.deepEqual([yarn.pasos, yarn.avisos], [[], ['lockfile package-lock.json sin pnpm-lock.yaml: no se deduce', 'packageManager yarn@4']])
  const bun = deducir({ scripts: { test: 'vitest' } }, ['package-lock.json', 'bun.lock'])
  assert.deepEqual([bun.pasos, bun.avisos], [[], ['lockfile package-lock.json, bun.lock sin pnpm-lock.yaml: no se deduce']])
  const bl = deducir({ scripts: { test: 'vitest' } }, ['package-lock.json', 'bun.lockb'])
  assert.deepEqual([bl.pasos, bl.avisos], [[], ['lockfile package-lock.json, bun.lockb sin pnpm-lock.yaml: no se deduce']])
})

test('deducir con pnpm-lock.yaml y package-lock.json sigue con pnpm', () => {
  const r = deducir({ scripts: { test: 'vitest' } }, ['pnpm-lock.yaml', 'package-lock.json'])
  assert.deepEqual([cmds(r), r.avisos], [['pnpm test --run'], ['lockfile package-lock.json junto a pnpm-lock.yaml']])
  const pm = deducir({ scripts: { test: 'node --test' }, packageManager: 'npm@10' }, ['pnpm-lock.yaml'])
  assert.deepEqual([cmds(pm), pm.avisos], [['pnpm test'], ['packageManager npm@10']])
})

test('deducir avisa lockfiles ajenos junto a pnpm-lock.yaml y packageManager ajeno', () => {
  assert.deepEqual(deducir({ scripts: {}, packageManager: 'yarn@4.1.0' }, ['yarn.lock', 'pnpm-lock.yaml']).avisos, ['lockfile yarn.lock junto a pnpm-lock.yaml', 'packageManager yarn@4.1.0'])
  assert.deepEqual(deducir(undefined, LOCK).pasos, [])
})

test('sin scripts utiles no hay pasos y no se avisa nada juntos a pnpm-lock.yaml', () => {
  const r = deducir({ scripts: { dev: 'vp dev', start: 'node s.mjs', preview: 'vp preview' } }, LOCK)
  assert.deepEqual([r.pasos, r.omitidos, r.avisos], [[], [], []])
  assert.deepEqual(deducir({ scripts: { test: 'vitest run' } }, LOCK).pasos, [{ nombre: 'test', cmd: 'pnpm test' }])
})

test('deducir ignora nombres heredados y scripts llamados que no son texto', () => {
  for (const scripts of [{ test: 'pnpm toString' }, { test: 'pnpm constructor' }, { test: 'pnpm x', x: 7 }]) {
    const r = deducir({ scripts }, LOCK)
    assert.deepEqual([cmds(r), r.omitidos, r.avisos], [['pnpm test'], [], []])
  }
})

test('deducir no avisa ni lanza con packageManager que no es texto', () => {
  const objeto = deducir({ scripts: { test: 'vitest run' }, packageManager: {} }, LOCK)
  assert.deepEqual([cmds(objeto), objeto.avisos], [['pnpm test'], []])
  assert.deepEqual(deducir({ scripts: {}, packageManager: '' }, LOCK).avisos, [])
  assert.deepEqual(deducir({ scripts: {}, packageManager: 7 }, LOCK).avisos, [])
})

test('deducir da sin pasos con scripts null o pkg null', () => {
  assert.deepEqual(deducir({ scripts: null }, LOCK).pasos, [])
  assert.deepEqual(deducir(null, LOCK).pasos, [])
})

test('deducir salta los pasos cuyo script no es texto y conserva los demás', () => {
  const r = deducir({ scripts: { lint: 7, test: 'vitest run' } }, LOCK)
  assert.deepEqual([cmds(r), r.omitidos], [['pnpm test'], []])
})

test('lineasDeducidas imprime los pasos con su formato y devuelve vacio sin pasos', () => {
  assert.deepEqual(lineasDeducidas(deducir({ scripts: { test: 'vitest', build: 'vp build' } }, LOCK)), [
    'VERIFICAR (deducido de package.json):',
    '- test: `pnpm test --run`',
    '- build: `pnpm build`',
    'y los del CLAUDE.md o AGENTS.md',
  ])
  assert.deepEqual(lineasDeducidas(deducir({ scripts: { dev: 'vp dev' } }, LOCK)), [])
  assert.deepEqual(lineasDeducidas(deducir({ scripts: { build: 'vp build' } }, ['yarn.lock'])), [])
  assert.deepEqual(lineasDeducidas(deducir({ scripts: { test: 'node --test' } }, NPM)), [
    'VERIFICAR (deducido de package.json):',
    '- test: `npm run test`',
    'y los del CLAUDE.md o AGENTS.md',
  ])
})

test('lineaOmitidos da vacio sin nada y una sola linea con avisos y omitidos sin comillas invertidas', () => {
  assert.deepEqual(lineaOmitidos({ omitidos: [], avisos: [] }), [])
  assert.deepEqual(lineaOmitidos({ omitidos: ['build: «--watch»'], avisos: ['sin pnpm-lock.yaml: no se deduce'] }), [
    'SIN DEDUCIR (package.json): sin pnpm-lock.yaml: no se deduce · build: «--watch»',
  ])
  assert.deepEqual(lineaOmitidos({ omitidos: ['test: `a`'], avisos: ['uno\ndos'] }), [
    'SIN DEDUCIR (package.json): uno dos · test: a',
  ])
})

test('deducir no avisa por un packageManager de pnpm con versión', () => {
  const r = deducir({ scripts: { test: 'vitest run' }, packageManager: 'pnpm@9.15.0' }, LOCK)
  assert.deepEqual([cmds(r), r.avisos], [['pnpm test'], []])
})
