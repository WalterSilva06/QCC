import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PASOS, deducir, lineasDeducidas, lineaOmitidos } from './verificar.mjs'

const LOCK = ['pnpm-lock.yaml']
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

test('sin pnpm-lock.yaml no se deducen pasos y se avisa', () => {
  const npm = deducir({ scripts: { build: 'vite build' } }, ['package-lock.json'])
  assert.deepEqual([npm.pasos, npm.avisos], [[], ['lockfile package-lock.json sin pnpm-lock.yaml: no se deduce']])
  const nada = deducir({ scripts: { build: 'vite build' } })
  assert.deepEqual([nada.pasos, nada.omitidos, nada.avisos], [[], [], ['sin pnpm-lock.yaml: no se deduce']])
  const yarn = deducir({ scripts: { test: 'vitest' } }, ['yarn.lock'])
  assert.deepEqual([yarn.pasos, yarn.avisos], [[], ['lockfile yarn.lock sin pnpm-lock.yaml: no se deduce']])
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
  assert.deepEqual(lineasDeducidas(deducir({ scripts: { build: 'vp build' } }, ['package-lock.json'])), [])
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
