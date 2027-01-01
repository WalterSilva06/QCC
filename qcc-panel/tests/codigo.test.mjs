import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

registerHooks({
  resolve(especificador, contexto, siguiente) {
    if ((especificador.startsWith('./') || especificador.startsWith('../')) && path.extname(especificador) === '') {
      return siguiente(`${especificador}.ts`, contexto)
    }

    return siguiente(especificador, contexto)
  },
})

const { comando: comandoRecuperar } = await import('../hooks/recuperar.ts')
const { comando: comandoFlujos } = await import('../hooks/flujos.ts')

const HORA = 3_600_000
const T = 1_700_000_000_000
const H0 = Math.floor(T / HORA) * HORA

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-codigo-'))
after(() => fs.rmSync(raiz, { recursive: true, force: true }))

function carpeta(nombre) {
  const dir = path.join(raiz, nombre)
  fs.mkdirSync(dir, { recursive: true })

  return dir
}

function escribir(ruta, lineas) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true })
  fs.writeFileSync(ruta, lineas.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'))
}

function correr(cmd) {
  return execFileSync(cmd[0], cmd.slice(1), { encoding: 'utf8' })
}

function entrada({ id, sesion = 's1', modelo = 'claude-opus-4', t, uso }) {
  return {
    type: 'assistant',
    sessionId: sesion,
    timestamp: new Date(t).toISOString(),
    message: {
      id,
      model: modelo,
      usage: {
        input_tokens: uso[0],
        output_tokens: uso[1],
        cache_read_input_tokens: uso[2],
        cache_creation_input_tokens: uso[3],
      },
    },
  }
}

function conocidas(nombre, lista) {
  const ruta = path.join(raiz, nombre)
  fs.writeFileSync(ruta, JSON.stringify(lista))

  return ruta
}

test('recuperar: dedupe por message.id entre dos carpetas y gana el de más tokens, llegue antes o después', () => {
  const a = carpeta('rec-a')
  const b = carpeta('rec-b')
  escribir(path.join(a, 'x.jsonl'), [
    entrada({ id: 'm1', t: H0 + 10, uso: [1, 0, 0, 0] }),
    entrada({ id: 'm2', sesion: 's2', t: H0 + 10, uso: [7, 1, 0, 0] }),
  ])
  escribir(path.join(b, 'y.jsonl'), [
    entrada({ id: 'm1', t: H0 + 20, uso: [5, 1, 0, 0] }),
    entrada({ id: 'm2', sesion: 's2', t: H0 + 20, uso: [2, 0, 0, 0] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([a, b], conocidas('rec-dedupe.json', []))))
  assert.deepEqual(datos, {
    s1: { [String(H0)]: { 'claude-opus-4|': [5, 1, 0, 0] } },
    s2: { [String(H0)]: { 'claude-opus-4|': [7, 1, 0, 0] } },
  })
})

test('recuperar: ignora <synthetic> y suma subagents/ en la clave modelo||sub', () => {
  const dir = carpeta('rec-sub')
  escribir(path.join(dir, 'sintetica.jsonl'), [
    entrada({ id: 'm-sint', modelo: '<synthetic>', t: H0 + 1, uso: [99, 0, 0, 0] }),
  ])
  escribir(path.join(dir, 'principal.jsonl'), [
    entrada({ id: 'm-main', sesion: 's1', t: H0 + 2, uso: [1, 2, 3, 4] }),
  ])
  escribir(path.join(dir, 'subagents', 'sub.jsonl'), [
    entrada({ id: 'm-sub', sesion: 's2', t: H0 + 3, uso: [10, 20, 30, 40] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-sub.json', []))))
  assert.deepEqual(datos, {
    s1: { [String(H0)]: { 'claude-opus-4|': [1, 2, 3, 4] } },
    s2: { [String(H0)]: { 'claude-opus-4||sub': [10, 20, 30, 40] } },
  })
})

test('recuperar: una carpeta llamada subagents en la raíz no marca subagentes', () => {
  const dir = carpeta(path.join('subagents', 'cuenta', 'projects'))
  escribir(path.join(dir, 'principal.jsonl'), [
    entrada({ id: 'm-main', sesion: 's1', t: H0 + 2, uso: [1, 2, 3, 4] }),
  ])
  escribir(path.join(dir, 'subagents', 'sub.jsonl'), [
    entrada({ id: 'm-sub', sesion: 's2', t: H0 + 3, uso: [10, 20, 30, 40] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-raiz-sub.json', []))))
  assert.deepEqual(datos, {
    s1: { [String(H0)]: { 'claude-opus-4|': [1, 2, 3, 4] } },
    s2: { [String(H0)]: { 'claude-opus-4||sub': [10, 20, 30, 40] } },
  })
})

test('recuperar: una sesión conocida no sale y sus message.id copiados en otra tampoco', () => {
  const dir = carpeta('rec-conocida')
  const lista = conocidas('rec-conocida.json', ['conocida'])
  escribir(path.join(dir, 'a.jsonl'), [
    entrada({ id: 'm-k', sesion: 'conocida', t: H0 + 1, uso: [1, 2, 3, 4] }),
    entrada({ id: 'm-ok', sesion: 'otra', t: H0 + 2, uso: [5, 0, 0, 0] }),
  ])
  escribir(path.join(dir, 'b.jsonl'), [
    entrada({ id: 'm-k', sesion: 'otra', t: H0 + 3, uso: [100, 0, 0, 0] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], lista)))
  assert.deepEqual(datos, { otra: { [String(H0)]: { 'claude-opus-4|': [5, 0, 0, 0] } } })
})

test('recuperar: isSidechain fuera de subagents/ va a la clave de subagente y las líneas incompletas se descartan', () => {
  const dir = carpeta('rec-guardas')
  const base = entrada({ id: 'm-base', t: H0 + 2, uso: [9, 9, 9, 9] })
  escribir(path.join(dir, 'principal.jsonl'), [
    { ...entrada({ id: 'm-lado', t: H0 + 1, uso: [1, 2, 3, 4] }), isSidechain: true },
    { ...entrada({ id: 'm-fecha', t: H0 + 2, uso: [5, 5, 5, 5] }), timestamp: 'x' },
    { ...entrada({ id: 'm-sesion', t: H0 + 3, uso: [6, 6, 6, 6] }), sessionId: undefined },
    { ...base, message: { ...base.message, id: undefined } },
    entrada({ id: '', t: H0 + 4, uso: [7, 7, 7, 7] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-guardas.json', []))))
  assert.deepEqual(datos, { s1: { [String(H0)]: { 'claude-opus-4||sub': [1, 2, 3, 4] } } })
})

test('recuperar: lee una carpeta enlazada una sola vez y un enlace al padre no lo deja en ciclo', () => {
  const dir = carpeta('rec-enlaces')
  const externa = carpeta('rec-enlaces-externa')
  escribir(path.join(dir, 'propio.jsonl'), [
    entrada({ id: 'm-propio', sesion: 's1', t: H0 + 1, uso: [1, 0, 0, 0] }),
  ])
  escribir(path.join(dir, 'sub', 'dentro.jsonl'), [
    entrada({ id: 'm-dentro', sesion: 's2', t: H0 + 2, uso: [2, 0, 0, 0] }),
  ])
  escribir(path.join(externa, 'fuera.jsonl'), [
    entrada({ id: 'm-fuera', sesion: 's3', t: H0 + 3, uso: [4, 0, 0, 0] }),
  ])
  fs.symlinkSync(externa, path.join(dir, 'externo'), 'junction')
  fs.symlinkSync(path.join(dir, 'sub'), path.join(dir, 'repetida'), 'junction')
  fs.symlinkSync(dir, path.join(dir, 'sub', 'arriba'), 'junction')
  const cmd = comandoRecuperar([dir], conocidas('rec-enlaces.json', []))
  const datos = JSON.parse(
    execFileSync(cmd[0], cmd.slice(1), { encoding: 'utf8', timeout: 10_000 }),
  )
  assert.deepEqual(datos, {
    s1: { [String(H0)]: { 'claude-opus-4|': [1, 0, 0, 0] } },
    s2: { [String(H0)]: { 'claude-opus-4|': [2, 0, 0, 0] } },
    s3: { [String(H0)]: { 'claude-opus-4|': [4, 0, 0, 0] } },
  })
})

test('recuperar: un transcript ilegible se cuenta por stderr y no corta a los demás', () => {
  const dir = carpeta('rec-ilegible')
  escribir(path.join(dir, 'ilegible.jsonl'), [
    entrada({ id: 'm-ilegible', sesion: 's-ilegible', t: H0 + 1, uso: [9, 0, 0, 0] }),
  ])
  escribir(path.join(dir, 'otro.jsonl'), [
    entrada({ id: 'm-otro', sesion: 's-otro', t: H0 + 2, uso: [5, 1, 2, 3] }),
  ])
  const preload = path.join(raiz, 'preload-ilegible.cjs')
  fs.writeFileSync(preload, `const fs = require('node:fs')
const original = fs.readFileSync
fs.readFileSync = function (ruta, ...resto) {
  if (String(ruta).endsWith('ilegible.jsonl')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
  return original.call(this, ruta, ...resto)
}
`)
  const argv = comandoRecuperar([dir], conocidas('rec-ilegible.json', []))
  const r = spawnSync(argv[0], argv.slice(1), {
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: `--require "${preload.replaceAll('\\', '/')}"` },
  })
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '1')
  assert.deepEqual(JSON.parse(r.stdout), {
    's-otro': { [String(H0)]: { 'claude-opus-4|': [5, 1, 2, 3] } },
  })
})

test('recuperar: sin ilegibles y con una carpeta inexistente, stderr queda vacío', () => {
  const dir = carpeta('rec-normal')
  escribir(path.join(dir, 'normal.jsonl'), [
    entrada({ id: 'm-normal', sesion: 's-normal', t: H0 + 1, uso: [2, 0, 0, 0] }),
  ])
  const argv = comandoRecuperar([dir, path.join(dir, 'no-existe')], conocidas('rec-normal.json', []))
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '')
  assert.deepEqual(JSON.parse(r.stdout), {
    's-normal': { [String(H0)]: { 'claude-opus-4|': [2, 0, 0, 0] } },
  })
})

function filaImpl(extra = {}) {
  return { t: new Date(H0 + 1000).toISOString(), modo: 'normal', minutos: 10, resultado: 'HECHO', veredictos: ['APROBADO'], roles: {}, ...extra }
}

test('flujos: impl, auditar y commit; línea rota y archivo ausente se saltan', () => {
  const dir = carpeta('flujos')
  escribir(path.join(dir, 'impl.jsonl'), [
    filaImpl({
      modo: 'normal',
      veredictos: ['frente 1 APROBADO', 'integración APROBADO'],
      roles: { principal: { tokens: { entrada: 1, leidos: 2, escritos: 3, salida: 4 }, sub: { tokens: { entrada: 1000, leidos: 1000, escritos: 1000, salida: 1000 } } }, extra: { tokens: { entrada: 5 } } },
    }),
    '{rota',
    filaImpl({ modo: 'opencode', veredictos: ['RECHAZADO'], resultado: 'DETENIDO por corte' }),
    filaImpl({ modo: 'solo-opencode' }),
    filaImpl({ modo: undefined }),
  ])
  escribir(path.join(dir, 'auditar.jsonl'), [
    { t: new Date(H0 + 2000).toISOString(), minutos: 4, resultado: 'HECHO', roles: { verificador: { tokens: { entrada: 7, salida: 3 } } } },
    'no es json',
    { t: new Date(H0 + 2000).toISOString(), modo: 'normal', minutos: 4, resultado: 'COMPLETO', roles: {} },
    { t: new Date(H0 + 2000).toISOString(), modo: 'opencode', minutos: 4, resultado: 'DETENIDO', roles: { opencode: { tokens: { entrada: 20, salida: 5 } } } },
  ])
  escribir(path.join(dir, 'commit.jsonl'), [
    { t: new Date(H0 + 3000).toISOString(), minutos: 2, commits: 3, codigo: 0, roles: {} },
    { t: new Date(H0 + 4000).toISOString(), minutos: 1, commits: 0, codigo: 1, roles: {} },
  ])
  const corridas = JSON.parse(correr(comandoFlujos(dir)))
  assert.equal(corridas.length, 9)

  const impls = corridas.filter(c => c.flujo.startsWith('impl'))
  assert.deepEqual(impls.map(c => c.flujo), ['impl-n', 'impl-o', 'impl-d', 'impl'])
  assert.equal(impls[0].tokens, 15)
  assert.equal(impls[0].aprobado, true)
  assert.equal(impls[0].error, false)
  assert.equal(impls[0].minutos, 10)
  assert.equal(impls[1].aprobado, false)
  assert.equal(impls[1].error, true)
  assert.equal(impls[2].aprobado, true)

  const auditadas = corridas.filter(c => c.flujo === 'auditar')
  assert.equal(auditadas.length, 1)
  assert.equal(auditadas[0].tokens, 10)
  assert.equal(auditadas[0].aprobado, null)
  assert.equal(auditadas[0].error, false)
  const porModo = corridas.filter(c => c.flujo.startsWith('auditar-'))
  assert.deepEqual(porModo.map(c => [c.flujo, c.tokens, c.error]), [['auditar-n', 0, false], ['auditar-o', 25, true]])

  const commits = corridas.filter(c => c.flujo === 'commit')
  assert.equal(commits.length, 2)
  assert.equal(commits[0].commits, 3)
  assert.equal(commits[0].error, false)
  assert.equal(commits[1].commits, 0)
  assert.equal(commits[1].error, true)
})

test('flujos: carpeta vacía o sin archivos da una lista vacía', () => {
  const dir = carpeta('flujos-vacio')
  assert.deepEqual(JSON.parse(correr(comandoFlujos(dir))), [])
  assert.deepEqual(JSON.parse(correr(comandoFlujos(path.join(dir, 'no-existe')))), [])
})

test('flujos: un registro que existe y no se puede leer termina con error', () => {
  const dir = carpeta('flujos-ilegible')
  fs.mkdirSync(path.join(dir, 'impl.jsonl'))
  const [node, ...args] = comandoFlujos(dir)
  const r = spawnSync(node, args, { encoding: 'utf8' })
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /Error: registro-ilegible impl\.jsonl EISDIR/)
})

const codigoHijo = `
const [url, fecha] = process.argv.slice(1)
const [y, m, d] = JSON.parse(fecha)
const { resumir } = await import(url)
const marcas = Array.from({ length: 7 }, (_, i) => new Date(y, m, d + i, 12).getTime())
const registro = Object.fromEntries(marcas.map(m => [String(m), { 'claude-opus-4|': [10, 0, 0, 0] }]))
const tramos = resumir([registro], 0).tramos
const uno = { [String(marcas[0])]: { 'claude-opus-4|': [10, 0, 0, 0] } }
const hueco = resumir([uno], 0, marcas[6]).tramos
const esperados = Array.from({ length: 7 }, (_, i) => new Date(y, m, d + i).getTime())
const desfases = [new Date(marcas[0]).getTimezoneOffset(), new Date(marcas[6]).getTimezoneOffset()]
process.stdout.write(JSON.stringify({ tramos, hueco, esperados, desfases }))
`

test('consumo: 7 días que cruzan el cambio de hora son 7 inicios locales distintos, en cualquier zona', () => {
  const url = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../hooks/consumo.ts')).href
  const casos = [
    { TZ: 'America/Santiago', desde: [2026, 3, 2] },
    { TZ: 'America/Santiago', desde: [2026, 8, 3] },
    { TZ: 'Australia/Lord_Howe', desde: [2026, 3, 2] },
    { TZ: 'Australia/Lord_Howe', desde: [2026, 9, 1] },
  ]
  for (const { TZ, desde } of casos) {
    const salida = execFileSync(
      'node',
      ['--input-type=module', '-e', codigoHijo, url, JSON.stringify(desde)],
      { encoding: 'utf8', env: { ...process.env, TZ } },
    )
    const { tramos, hueco, esperados, desfases } = JSON.parse(salida)
    const mensaje = `${TZ} ${JSON.stringify(desde)}`
    assert.notEqual(desfases[0], desfases[1], `la zona y el cambio de hora se aplican: ${mensaje}`)
    assert.deepEqual(tramos, esperados.map(inicio => ({ inicio, total: 10 })), mensaje)
    assert.equal(new Set(tramos.map(t => t.inicio)).size, 7, mensaje)
    assert.deepEqual(hueco, esperados.map((inicio, i) => ({ inicio, total: i === 0 ? 10 : 0 })), mensaje)
  }
})

const codigoHoy = `
const [url, fecha] = process.argv.slice(1)
const [y, m, d] = JSON.parse(fecha)
const { rangoPeriodo, resumir } = await import(url)
const ahora = new Date(y, m, d, 23, 59).getTime()
const r = rangoPeriodo('hoy', [], ahora, null)
const registro = {}
for (let h = Math.floor(r.desde / 3600000) * 3600000; h <= ahora; h += 3600000) {
  registro[String(h)] = { 'claude-opus-4|': [10, 0, 0, 0] }
}
const res = resumir([registro], r.desde, ahora, { unidad: r.unidad, desde: r.tramoDesde, hasta: r.tramoHasta })
process.stdout.write(JSON.stringify({
  tramos: res.tramos,
  total: res.total,
  desde: r.desde,
  minutos: res.tramos.map(t => new Date(t.inicio).getMinutes()),
}))
`

test('consumo: Hoy en zonas de media hora empieza a medianoche local y sus tramos suman el total', () => {
  const url = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../hooks/consumo.ts')).href
  const casos = [
    { TZ: 'Asia/Kolkata', fecha: [2026, 5, 17], tramos: 24 },
    { TZ: 'Australia/Lord_Howe', fecha: [2026, 9, 4], tramos: 24 },
    { TZ: 'Australia/Lord_Howe', fecha: [2026, 3, 5], tramos: 25 },
    { TZ: 'America/Santiago', fecha: [2026, 5, 17], tramos: 24 },
  ]
  for (const { TZ, fecha, tramos: cuantos } of casos) {
    const salida = execFileSync(
      'node',
      ['--input-type=module', '-e', codigoHoy, url, JSON.stringify(fecha)],
      { encoding: 'utf8', env: { ...process.env, TZ } },
    )
    const { tramos, total, desde, minutos } = JSON.parse(salida)
    const mensaje = `${TZ} ${JSON.stringify(fecha)}`
    assert.equal(tramos.length, cuantos, mensaje)
    assert.equal(tramos[0].inicio, desde, mensaje)
    assert.equal(tramos.reduce((s, t) => s + t.total, 0), total, mensaje)
    if (TZ === 'Asia/Kolkata') {
      assert.ok(minutos.every(m => m === 0), mensaje)
      assert.equal(tramos[0].total, 20, mensaje)
    }
  }
})

test('recuperar: un consumo no finito cuenta como cero y no anula la suma', () => {
  const dir = carpeta('rec-no-finito')
  // JSON.parse lee 1e999 como Infinity.
  const raro = JSON.stringify(entrada({ id: 'm-raro', t: H0 + 1, uso: ['INF', 0, 0, 'INF'] })).replaceAll('"INF"', '1e999')
  escribir(path.join(dir, 'a.jsonl'), [raro, entrada({ id: 'm-normal', t: H0 + 2, uso: [1, 2, 3, 4] })])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-no-finito.json', []))))
  assert.deepEqual(datos, { s1: { [String(H0)]: { 'claude-opus-4|': [1, 2, 3, 4] } } })
})

test('recuperar: salta un usage null y los modelos vacíos, ausentes o que no son texto', () => {
  const dir = carpeta('rec-raras')
  const nulo = entrada({ id: 'm-nulo', t: H0 + 1, uso: [9, 9, 9, 9] })
  nulo.message.usage = null
  const ausente = entrada({ id: 'm-ausente', t: H0 + 2, uso: [9, 9, 9, 9] })
  delete ausente.message.model
  escribir(path.join(dir, 'a.jsonl'), [
    nulo,
    ausente,
    entrada({ id: 'm-vacio', modelo: '', t: H0 + 3, uso: [9, 9, 9, 9] }),
    entrada({ id: 'm-numero', modelo: 42, t: H0 + 4, uso: [9, 9, 9, 9] }),
    entrada({ id: 'm-valido', t: H0 + 5, uso: [1, 2, 3, 4] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-raras.json', []))))
  assert.deepEqual(datos, { s1: { [String(H0)]: { 'claude-opus-4|': [1, 2, 3, 4] } } })
})

test('recuperar: un mensaje que aparece antes en otra sesión y después en una conocida no se cuenta', () => {
  const dir = carpeta('rec-conocida-despues')
  escribir(path.join(dir, 'a.jsonl'), [
    entrada({ id: 'm-k', sesion: 'otra', t: H0 + 1, uso: [100, 0, 0, 0] }),
    entrada({ id: 'm-k', sesion: 'conocida', t: H0 + 2, uso: [1, 2, 3, 4] }),
    entrada({ id: 'm-ok', sesion: 'otra', t: H0 + 3, uso: [5, 0, 0, 0] }),
  ])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-conocida-despues.json', ['conocida']))))
  assert.deepEqual(datos, { otra: { [String(H0)]: { 'claude-opus-4|': [5, 0, 0, 0] } } })
})

test('recuperar: ignora un archivo que no termina en .jsonl aunque tenga líneas de uso', () => {
  const dir = carpeta('rec-extension')
  escribir(path.join(dir, 'notas.txt'), [entrada({ id: 'm1', t: H0 + 1, uso: [9, 9, 9, 9] })])
  escribir(path.join(dir, 'valido.jsonl'), [entrada({ id: 'm2', t: H0 + 2, uso: [5, 6, 7, 8] })])
  const datos = JSON.parse(correr(comandoRecuperar([dir], conocidas('rec-extension.json', []))))
  assert.deepEqual(datos, { s1: { [String(H0)]: { 'claude-opus-4|': [5, 6, 7, 8] } } })
})

test('flujos: un rol con tokens nulos se salta y el veredicto ignora los espacios que lo rodean', () => {
  const dir = carpeta('flujos-raros')
  const fila = (veredictos, roles = {}) => ({ t: '2026-12-26T10:00:00.000Z', modo: 'normal', minutos: 1, resultado: 'HECHO', veredictos, roles })
  escribir(path.join(dir, 'impl.jsonl'), [
    fila(['APROBADO  '], { roto: { tokens: null }, sesion: { tokens: { entrada: 1, leidos: 2, escritos: 3, salida: 4 } } }),
    fila(['APROBADO', 'RECHAZADO \t']),
  ])
  const corridas = JSON.parse(correr(comandoFlujos(dir)))
  assert.deepEqual(corridas.map(c => [c.tokens, c.aprobado]), [[10, true], [0, false]])
})
