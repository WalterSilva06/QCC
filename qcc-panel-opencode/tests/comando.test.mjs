import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FALLO_DANADA, FALLO_OCUPADA, causaDeFallo, comando, HORAS_REGISTRO, leerDatos } from '../hooks/opencode.ts'

const HORA = 3_600_000
const AHORA = Date.now()
const H0 = Math.floor(AHORA / HORA) * HORA
const MODELO = 'deepseek-v4.1-flash'

function inicioDia(t) {
  const f = new Date(t)

  return new Date(f.getFullYear(), f.getMonth(), f.getDate()).getTime()
}

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-opencode-'))
after(() => fs.rmSync(raiz, { recursive: true, force: true }))

function carpeta(nombre) {
  const dir = path.join(raiz, nombre)
  fs.mkdirSync(dir, { recursive: true })

  return dir
}

function crearBase(dir) {
  const ruta = path.join(dir, 'opencode.db')
  const db = new DatabaseSync(ruta)
  db.exec(`
    CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      title TEXT,
      model TEXT,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL,
      time_idle INTEGER,
      time_busy INTEGER,
      idle_outcome TEXT,
      tokens_input INTEGER NOT NULL DEFAULT 0,
      tokens_output INTEGER NOT NULL DEFAULT 0,
      tokens_reasoning INTEGER NOT NULL DEFAULT 0,
      tokens_cache_read INTEGER NOT NULL DEFAULT 0,
      tokens_cache_write INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE session_message (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0,
      time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL
    );
  `)

  return { db, ruta }
}

function sesion(db, campos) {
  db.prepare(`INSERT INTO session_v2 (
    id, parent_id, title, model, time_created, time_updated, time_idle, time_busy, idle_outcome,
    tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    campos.id,
    campos.parent_id ?? null,
    campos.title ?? null,
    campos.model ?? null,
    campos.time_created,
    campos.time_updated ?? campos.time_created,
    campos.time_idle ?? null,
    campos.time_busy ?? null,
    campos.idle_outcome ?? null,
    campos.tokens_input ?? 0,
    campos.tokens_output ?? 0,
    campos.tokens_reasoning ?? 0,
    campos.tokens_cache_read ?? 0,
    campos.tokens_cache_write ?? 0,
  )
}

let contador = 0

function mensaje(db, sessionId, t, type, data) {
  db.prepare('INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)').run(
    `m${++contador}`,
    sessionId,
    type,
    t,
    JSON.stringify(data),
  )
}

function respuesta(db, sessionId, t, modelo, variante, tokens) {
  const model = variante === undefined
    ? { id: modelo, providerID: 'opencode-go' }
    : { id: modelo, providerID: 'opencode-go', variant: variante }
  const data = { model }
  if (tokens !== undefined) {
    const [input, output, reasoning, read, write] = tokens
    data.tokens = { input, output, reasoning, cache: { read, write } }
  }
  mensaje(db, sessionId, t, 'assistant', data)
}

function correr({ ruta, vinculos: archivo, claude, horas = HORAS_REGISTRO, conDias, env = {} }) {
  const [, ...args] = comando(ruta, archivo, claude, horas, conDias)
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env } })

  return { estado: r.status, stdout: r.stdout, stderr: r.stderr, datos: r.status === 0 ? JSON.parse(r.stdout) : null }
}

function correrAsync({ ruta, vinculos: archivo, claude, horas = HORAS_REGISTRO, conDias }) {
  const [, ...args] = comando(ruta, archivo, claude, horas, conDias)

  return new Promise((resolver, rechazar) => {
    const proceso = spawn(process.execPath, args)
    let stdout = ''
    let stderr = ''
    proceso.stdout.setEncoding('utf8')
    proceso.stderr.setEncoding('utf8')
    proceso.stdout.on('data', trozo => { stdout += trozo })
    proceso.stderr.on('data', trozo => { stderr += trozo })
    proceso.on('error', rechazar)
    proceso.on('close', estado => resolver({ estado, stdout, stderr }))
  })
}

function vinculos(dir, lineas) {
  const ruta = path.join(dir, 'opencode-sesiones.jsonl')
  fs.writeFileSync(ruta, lineas.join('\n'))

  return ruta
}

function ordenar(filas) {
  return filas.slice().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}

function armarArbol(nombre) {
  const dir = carpeta(nombre)
  const { db, ruta } = crearBase(dir)
  const inicio = H0 - 5 * HORA
  sesion(db, { id: 'r', time_created: inicio })
  sesion(db, { id: 'c', parent_id: 'r', time_created: inicio + 1 })
  sesion(db, { id: 'g', parent_id: 'c', time_created: inicio + 2 })
  sesion(db, { id: 'x', time_created: inicio - HORA })
  sesion(db, { id: 'z', parent_id: 'x', time_created: inicio - HORA + 1 })
  const hora = H0 - HORA
  respuesta(db, 'r', hora + 1, MODELO, 'low', [1, 1, 1, 1, 1])
  respuesta(db, 'c', hora + 2, MODELO, 'low', [2, 2, 2, 2, 2])
  respuesta(db, 'g', hora + 3, MODELO, 'low', [4, 4, 4, 4, 4])
  respuesta(db, 'x', hora + 4, MODELO, 'low', [8, 8, 8, 8, 8])
  respuesta(db, 'z', hora + 5, MODELO, 'low', [16, 16, 16, 16, 16])
  db.close()
  const archivo = vinculos(dir, [
    JSON.stringify({ t: 1, claude: 'c1', opencode: 'r' }),
    JSON.stringify({ t: 2, claude: 'otra', opencode: 'x' }),
  ])

  return { ruta, vinculos: archivo, claude: 'c1' }
}

test('registro: varias horas, modelos y esfuerzos, sumados en SQL', () => {
  const dir = carpeta('registro')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's1', time_created: H0 - 3 * HORA })
  const hora = H0 - 2 * HORA
  respuesta(db, 's1', hora + 600000, MODELO, 'low', [10, 20, 5, 30, 40])
  respuesta(db, 's1', hora + 900000, MODELO, 'low', [1, 2, 3, 4, 5])
  respuesta(db, 's1', hora + 1000, MODELO, 'high', [100, 200, 0, 300, 400])
  respuesta(db, 's1', H0 - HORA + 5, 'glm-5.3-flash', undefined, [7, 8, 9, 10, 11])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  const esperado = ordenar([
    [hora, MODELO, 'low', 11, 30, 34, 45],
    [hora, MODELO, 'high', 100, 200, 300, 400],
    [H0 - HORA, 'glm-5.3-flash', null, 7, 17, 10, 11],
  ])
  assert.deepEqual(ordenar(r.datos.registro), esperado)
  assert.deepEqual(r.datos.sesion, [])
  assert.deepEqual(r.datos.agentes, [])
})

test('registro: una respuesta sin tokens, un mensaje de otro tipo y lo más viejo de 15 días no suman', () => {
  const dir = carpeta('filtros')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's1', time_created: H0 - 3 * HORA })
  const hora = H0 - HORA
  respuesta(db, 's1', hora + 1, MODELO, 'low', [1, 2, 3, 4, 5])
  respuesta(db, 's1', hora + 2, MODELO, 'high', undefined)
  mensaje(db, 's1', hora + 3, 'user', { time: {} })
  respuesta(db, 's1', AHORA - (HORAS_REGISTRO + 5) * HORA, MODELO, 'high', [100, 100, 100, 100, 100])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.registro, [[hora, MODELO, 'low', 1, 5, 4, 5]])
})

test('conDias false trae en porDia solo ayer y hoy y deja registro, sesion y agentes iguales', () => {
  const caso = armarArbol('sin-dias')
  const completa = correr(caso)
  const parcial = correr({ ...caso, conDias: false })
  assert.equal(completa.estado, 0)
  assert.equal(parcial.estado, 0)
  assert.equal('porDia' in completa.datos, true)
  assert.equal('porDia' in parcial.datos, true)
  assert.deepEqual(parcial.datos.porDia, completa.datos.porDia)
  assert.deepEqual(parcial.datos.registro, completa.datos.registro)
  assert.deepEqual(parcial.datos.sesion, completa.datos.sesion)
  assert.deepEqual(parcial.datos.agentes, completa.datos.agentes)
})

test('conDias false trae en porDia hoy y ayer con su día local y no los días viejos', () => {
  const dir = carpeta('recientes')
  const { db, ruta } = crearBase(dir)
  const hoy = new Date(inicioDia(AHORA))
  const ayer = new Date(AHORA)
  ayer.setDate(ayer.getDate() - 1)
  ayer.setHours(0, 0, 0, 0)
  const mediodiaAyer = new Date(AHORA)
  mediodiaAyer.setDate(mediodiaAyer.getDate() - 1)
  mediodiaAyer.setHours(12, 0, 0, 0)
  const viejo = new Date(AHORA)
  viejo.setDate(viejo.getDate() - 20)
  viejo.setHours(0, 0, 0, 0)
  const mediodiaViejo = new Date(AHORA)
  mediodiaViejo.setDate(mediodiaViejo.getDate() - 20)
  mediodiaViejo.setHours(12, 0, 0, 0)
  sesion(db, { id: 's1', time_created: viejo.getTime() - HORA })
  respuesta(db, 's1', hoy.getTime(), MODELO, 'low', [2, 2, 2, 2, 2])
  respuesta(db, 's1', mediodiaAyer.getTime(), MODELO, 'low', [1, 1, 1, 1, 1])
  respuesta(db, 's1', mediodiaViejo.getTime(), MODELO, 'low', [4, 4, 4, 4, 4])
  db.close()
  const sinVinculos = path.join(dir, 'no-existe.jsonl')
  const completa = correr({ ruta, vinculos: sinVinculos, claude: 'c1' })
  const rapida = correr({ ruta, vinculos: sinVinculos, claude: 'c1', conDias: false })
  assert.equal(completa.estado, 0)
  assert.equal(rapida.estado, 0)
  assert.deepEqual(ordenar(rapida.datos.porDia), ordenar([
    [hoy.getTime(), MODELO, 'low', 2, 4, 2, 2],
    [ayer.getTime(), MODELO, 'low', 1, 2, 1, 1],
  ]))
  assert.deepEqual(ordenar(completa.datos.porDia), ordenar([
    [hoy.getTime(), MODELO, 'low', 2, 4, 2, 2],
    [ayer.getTime(), MODELO, 'low', 1, 2, 1, 1],
    [viejo.getTime(), MODELO, 'low', 4, 8, 4, 4],
  ]))
})

test('conDias false: con el cambio de hora a medianoche, ayer entra completo', () => {
  const TZ = 'America/Santiago'
  const ahora = Date.UTC(2026, 8, 6, 15, 0)
  const dir = carpeta('cambio-hora-medianoche')
  const { db, ruta } = crearBase(dir)
  const madrugada = Date.UTC(2026, 8, 5, 4, 0)
  sesion(db, { id: 's1', time_created: madrugada })
  respuesta(db, 's1', madrugada, MODELO, 'low', [10, 10, 10, 10, 10])
  respuesta(db, 's1', Date.UTC(2026, 8, 5, 4, 30), MODELO, 'low', [100, 100, 100, 100, 100])
  respuesta(db, 's1', Date.UTC(2026, 8, 5, 19, 0), MODELO, 'low', [1000, 1000, 1000, 1000, 1000])
  db.close()
  const sinVinculos = path.join(dir, 'no-existe.jsonl')
  const correrReloj = conDias => {
    const [, ...args] = comando(ruta, sinVinculos, 'c1', HORAS_REGISTRO, conDias)
    args[1] = `Date.now = () => ${ahora};\n${args[1]}`
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, TZ } })

    return { estado: r.status, datos: r.status === 0 ? JSON.parse(r.stdout) : null }
  }
  const esperado = [[Date.UTC(2026, 8, 5, 4, 0), MODELO, 'low', 1110, 2220, 1110, 1110]]
  const completa = correrReloj(true)
  const rapida = correrReloj(false)
  assert.equal(completa.estado, 0)
  assert.equal(rapida.estado, 0)
  assert.deepEqual(completa.datos.porDia, esperado)
  assert.deepEqual(rapida.datos.porDia, esperado)
})

test('porDia: varias horas del mismo día local suman por modelo y variante', () => {
  const dir = carpeta('por-dia-horas')
  const { db, ruta } = crearBase(dir)
  const dia = inicioDia(AHORA)
  sesion(db, { id: 's1', time_created: dia })
  respuesta(db, 's1', dia + HORA + 1, MODELO, 'low', [10, 20, 5, 30, 40])
  respuesta(db, 's1', dia + 5 * HORA + 2, MODELO, 'low', [1, 2, 3, 4, 5])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.porDia, [[dia, MODELO, 'low', 11, 30, 34, 45]])
  assert.deepEqual(ordenar(r.datos.registro), ordenar([
    [dia + HORA, MODELO, 'low', 10, 25, 30, 40],
    [dia + 5 * HORA, MODELO, 'low', 1, 5, 4, 5],
  ]))
})

test('porDia: días distintos dan claves distintas con el inicio del día local', () => {
  const dir = carpeta('por-dia-dias')
  const { db, ruta } = crearBase(dir)
  const hoy = inicioDia(AHORA)
  const ayer = inicioDia(AHORA - 24 * HORA)
  sesion(db, { id: 's1', time_created: ayer })
  respuesta(db, 's1', ayer + HORA + 1, MODELO, 'low', [1, 1, 1, 1, 1])
  respuesta(db, 's1', hoy + HORA + 1, MODELO, 'low', [2, 2, 2, 2, 2])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(ordenar(r.datos.porDia), ordenar([
    [ayer, MODELO, 'low', 1, 2, 1, 1],
    [hoy, MODELO, 'low', 2, 4, 2, 2],
  ]))
})

test('porDia: modelos y variantes quedan separados el mismo día', () => {
  const dir = carpeta('por-dia-modelos')
  const { db, ruta } = crearBase(dir)
  const dia = inicioDia(AHORA)
  sesion(db, { id: 's1', time_created: dia })
  respuesta(db, 's1', dia + 1000, MODELO, 'low', [1, 2, 3, 4, 5])
  respuesta(db, 's1', dia + 2000, MODELO, 'high', [10, 20, 30, 40, 50])
  respuesta(db, 's1', dia + 3000, 'glm-5.3-flash', undefined, [100, 200, 300, 400, 500])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(ordenar(r.datos.porDia), ordenar([
    [dia, MODELO, 'low', 1, 5, 4, 5],
    [dia, MODELO, 'high', 10, 50, 40, 50],
    [dia, 'glm-5.3-flash', null, 100, 500, 400, 500],
  ]))
})

test('porDia: lo de más de 15 días entra en porDia y no en registro', () => {
  const dir = carpeta('por-dia-viejo')
  const { db, ruta } = crearBase(dir)
  const viejo = inicioDia(AHORA - 20 * 24 * HORA)
  sesion(db, { id: 's1', time_created: viejo - HORA })
  respuesta(db, 's1', viejo + HORA + 1, MODELO, 'low', [5, 6, 7, 8, 9])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.registro, [])
  assert.deepEqual(r.datos.porDia, [[viejo, MODELO, 'low', 5, 13, 8, 9]])
})

test('porDia: cada mensaje cae en su día local con el desfase de su fecha, con horario de verano y con zonas de media hora', () => {
  const casos = [
    // Santiago: UTC-4 en julio y UTC-3 en enero.
    { TZ: 'America/Santiago', mensaje: '2026-07-14T22:30:00Z', dia: '2026-07-14T04:00:00Z' },
    { TZ: 'America/Santiago', mensaje: '2026-07-14T03:30:00Z', dia: '2026-07-13T04:00:00Z' },
    { TZ: 'America/Santiago', mensaje: '2026-01-11T02:30:00Z', dia: '2026-01-10T03:00:00Z' },
    { TZ: 'America/Santiago', mensaje: '2026-01-11T03:30:00Z', dia: '2026-01-11T03:00:00Z' },
    // Kolkata: UTC+5:30, la medianoche local parte una hora UTC en dos días.
    { TZ: 'Asia/Kolkata', mensaje: '2026-07-14T18:15:00Z', dia: '2026-07-13T18:30:00Z' },
    { TZ: 'Asia/Kolkata', mensaje: '2026-07-14T18:45:00Z', dia: '2026-07-14T18:30:00Z' },
  ]
  for (const TZ of new Set(casos.map(c => c.TZ))) {
    const dir = carpeta(`por-dia-${TZ.replace('/', '-')}`)
    const { db, ruta } = crearBase(dir)
    const propios = casos.filter(c => c.TZ === TZ)
    for (const c of propios) respuesta(db, 's1', Date.parse(c.mensaje), MODELO, 'low', [1, 1, 1, 1, 1])
    db.close()
    const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1', env: { TZ } })
    assert.equal(r.estado, 0)
    assert.deepEqual(ordenar(r.datos.porDia), ordenar(propios.map(c => [Date.parse(c.dia), MODELO, 'low', 1, 2, 1, 1])))
  }
})

test('modelo sin variant y con default quedan como filas aparte', () => {
  const dir = carpeta('variantes')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's1', time_created: H0 - 3 * HORA })
  const hora = H0 - HORA
  respuesta(db, 's1', hora + 1, MODELO, undefined, [1, 1, 1, 1, 1])
  respuesta(db, 's1', hora + 2, MODELO, 'default', [2, 2, 2, 2, 2])
  db.close()
  const r = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(r.estado, 0)
  const esperado = ordenar([
    [hora, MODELO, null, 1, 2, 1, 1],
    [hora, MODELO, 'default', 2, 4, 2, 2],
  ])
  assert.deepEqual(ordenar(r.datos.registro), esperado)
})

test('sesión hija y nieta: sesion y agentes salen del árbol vinculado; registro cuenta todo', () => {
  const caso = armarArbol('arbol')
  const r = correr(caso)
  assert.equal(r.estado, 0)
  const hora = H0 - HORA
  assert.deepEqual(r.datos.sesion, [[hora, MODELO, 'low', 7, 14, 7, 7]])
  assert.deepEqual(r.datos.agentes.map(a => a.id), ['r', 'c', 'g'])
  assert.deepEqual(r.datos.registro, [[hora, MODELO, 'low', 31, 62, 31, 31]])
})

test('estados: listo, corriendo, fallo e interrumpida', () => {
  const dir = carpeta('estados')
  const { db, ruta } = crearBase(dir)
  const base = AHORA - 6 * HORA
  sesion(db, {
    id: 'a',
    time_created: base,
    time_updated: base + 1000,
    time_idle: base + 2000,
    idle_outcome: 'succeeded',
    tokens_input: 100,
    tokens_output: 20,
    tokens_reasoning: 5,
    tokens_cache_read: 1000,
    tokens_cache_write: 50,
  })
  sesion(db, {
    id: 'b',
    time_created: base + 1000,
    time_updated: AHORA - 60000,
    time_idle: null,
    idle_outcome: null,
  })
  sesion(db, {
    id: 'c',
    time_created: base + 2000,
    time_updated: base + 2000,
    time_idle: base + 3000,
    idle_outcome: 'failed',
  })
  sesion(db, {
    id: 'd',
    time_created: base + 3000,
    time_updated: base + 4000,
    time_idle: null,
    idle_outcome: 'interrupted',
  })
  const viejo = AHORA - 2 * HORA
  sesion(db, {
    id: 'e',
    time_created: base + 4000,
    time_updated: viejo,
    time_idle: null,
    idle_outcome: null,
  })
  db.close()
  const archivo = vinculos(dir, ['a', 'b', 'c', 'd', 'e'].map((id, i) => JSON.stringify({ t: i + 1, claude: 'c1', opencode: id })))
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.a.estado, 'listo')
  assert.equal(porId.a.fin, base + 2000)
  assert.equal(porId.a.salida, 25)
  assert.equal(porId.a.total, 1175)
  assert.equal(porId.b.estado, 'corriendo')
  assert.equal(porId.b.fin, null)
  assert.equal(porId.c.estado, 'fallo')
  assert.equal(porId.c.fin, base + 3000)
  assert.equal(porId.d.estado, 'fallo')
  assert.equal(porId.d.fin, base + 4000)
  assert.equal(porId.e.estado, 'fallo')
  assert.equal(porId.e.fin, viejo)
})

test('agente sin título ni modelo: los toma de su última respuesta', () => {
  const dir = carpeta('titulos')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', title: null, model: null, time_created: H0 - 4 * HORA })
  sesion(db, { id: 't', title: null, model: null, time_created: H0 - 3 * HORA })
  sesion(db, {
    id: 'u',
    title: 'Título',
    model: JSON.stringify({ id: MODELO, variant: 'max' }),
    time_created: H0 - 2 * HORA,
  })
  respuesta(db, 's', H0 - 2 * HORA, 'm-viejo', 'low', [1, 1, 1, 1, 1])
  respuesta(db, 's', H0 - HORA, 'm-nuevo', 'high', [1, 1, 1, 1, 1])
  db.close()
  const archivo = vinculos(dir, ['s', 't', 'u'].map((id, i) => JSON.stringify({ t: i + 1, claude: 'c1', opencode: id })))
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.s.titulo, '')
  assert.equal(porId.s.modelo, 'm-nuevo')
  assert.equal(porId.s.variante, 'high')
  assert.equal(porId.t.titulo, '')
  assert.equal(porId.t.modelo, '')
  assert.equal(porId.t.variante, null)
  assert.equal(porId.u.titulo, 'Título')
  assert.equal(porId.u.modelo, MODELO)
  assert.equal(porId.u.variante, 'max')
})

test('líneas rotas, repetidas o ajenas del archivo de vínculos', () => {
  const dir = carpeta('vinculos')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 'r', time_created: H0 - 4 * HORA })
  sesion(db, { id: 'x', time_created: H0 - 3 * HORA })
  db.close()
  const archivo = vinculos(dir, [
    'no es json',
    '{"t":1,"claude":"c1","opencode":"r"}',
    'null',
    '[1]',
    '',
    '{"t":2,"claude":"c1","opencode":"r"}',
    '{"claude":"otra","opencode":"x"}',
    '{"claude":"c1","opencode":5}',
  ])
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.agentes.map(a => a.id), ['r'])
})

test('sin archivo de vínculos o sin id de Claude: sesion {} y agentes []', () => {
  const dir = carpeta('sin-vinculos')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', time_created: H0 - 4 * HORA })
  respuesta(db, 's', H0 - HORA, MODELO, 'low', [1, 2, 3, 4, 5])
  db.close()
  const esperado = [[H0 - HORA, MODELO, 'low', 1, 5, 4, 5]]
  const sinArchivo = correr({ ruta, vinculos: path.join(dir, 'no-existe.jsonl'), claude: 'c1' })
  assert.equal(sinArchivo.estado, 0)
  assert.ok(!sinArchivo.stderr.includes('vinculos-ilegibles'))
  assert.deepEqual(sinArchivo.datos.sesion, [])
  assert.deepEqual(sinArchivo.datos.agentes, [])
  assert.deepEqual(sinArchivo.datos.registro, esperado)
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 's' })])
  const sinClaude = correr({ ruta, vinculos: archivo, claude: '' })
  assert.equal(sinClaude.estado, 0)
  assert.deepEqual(sinClaude.datos.sesion, [])
  assert.deepEqual(sinClaude.datos.agentes, [])
  assert.deepEqual(sinClaude.datos.registro, esperado)
})

test('archivo de vínculos ilegible (una carpeta): sale igual pero avisa en stderr', () => {
  const dir = carpeta('vinculos-carpeta')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', time_created: H0 - 4 * HORA })
  respuesta(db, 's', H0 - HORA, MODELO, 'low', [1, 2, 3, 4, 5])
  db.close()
  const vinculosCarpeta = path.join(dir, 'opencode-sesiones.jsonl')
  fs.mkdirSync(vinculosCarpeta)
  const esperado = [[H0 - HORA, MODELO, 'low', 1, 5, 4, 5]]
  const esperadoDia = [[inicioDia(H0 - HORA), MODELO, 'low', 1, 5, 4, 5]]
  const r = correr({ ruta, vinculos: vinculosCarpeta, claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.registro, esperado)
  assert.deepEqual(r.datos.porDia, esperadoDia)
  assert.deepEqual(r.datos.sesion, [])
  assert.deepEqual(r.datos.agentes, [])
  assert.ok(r.stderr.includes('vinculos-ilegibles'))
})

test('base ausente o sin tablas: sale con error y sin salida', () => {
  const dir = carpeta('errores')
  const ausente = correr({ ruta: path.join(dir, 'ausente.db'), vinculos: path.join(dir, 'nada.jsonl'), claude: 'c1' })
  assert.notEqual(ausente.estado, 0)
  assert.equal(ausente.stdout, '')
  assert.equal(ausente.stderr.includes('unable to open database file'), true)

  const vaciaRuta = path.join(dir, 'vacia.db')
  const vacia = new DatabaseSync(vaciaRuta)
  vacia.close()
  const rVacia = correr({ ruta: vaciaRuta, vinculos: path.join(dir, 'nada.jsonl'), claude: 'c1' })
  assert.notEqual(rVacia.estado, 0)
  assert.equal(rVacia.stdout, '')

  const parcialRuta = path.join(dir, 'parcial.db')
  const parcial = new DatabaseSync(parcialRuta)
  parcial.exec(`CREATE TABLE session_message (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL
  )`)
  parcial.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'r' })])
  const rParcial = correr({ ruta: parcialRuta, vinculos: archivo, claude: 'c1' })
  assert.notEqual(rParcial.estado, 0)
  assert.equal(rParcial.stdout, '')
})

test('no escribe en la base ni crea archivos', () => {
  const dir = carpeta('solo-lectura')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', time_created: H0 - 4 * HORA })
  respuesta(db, 's', H0 - HORA, MODELO, 'low', [1, 2, 3, 4, 5])
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 's' })])
  const antes = fs.readFileSync(ruta)
  const nombres = fs.readdirSync(dir).slice().sort()
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.equal(fs.readFileSync(ruta).equals(antes), true)
  assert.deepEqual(fs.readdirSync(dir).slice().sort(), nombres)
})

test('los valores van como argumentos, no pegados al código', () => {
  const dir = carpeta('argumentos')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 'r', time_created: H0 - 4 * HORA })
  db.close()
  const claude = `c'1"; DROP TABLE session_v2; --`
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude, opencode: 'r' })])
  const r = correr({ ruta, vinculos: archivo, claude })
  assert.equal(r.estado, 0)
  assert.deepEqual(r.datos.agentes.map(a => a.id), ['r'])
  const lectura = new DatabaseSync(ruta, { readOnly: true })
  const fila = lectura.prepare('SELECT count(*) AS n FROM session_v2').get()
  lectura.close()
  assert.equal(fila.n, 1)
})

test('leerDatos convierte la salida real', () => {
  const caso = armarArbol('salida-real')
  const r = correr(caso)
  assert.equal(r.estado, 0)
  const datos = leerDatos(r.stdout)
  assert.notEqual(datos, null)
  assert.deepEqual(datos.agentes.map(a => a.modelo), ['DeepSeek 4.1', 'DeepSeek 4.1', 'DeepSeek 4.1'])
  assert.deepEqual(datos.sesion, { [String(H0 - HORA)]: { 'DeepSeek 4.1|low': [7, 14, 7, 7] } })
  assert.deepEqual(datos.porDia, { [String(inicioDia(H0 - HORA))]: { 'DeepSeek 4.1|low': [31, 62, 31, 31] } })
})

test('reanudada: un turno nuevo empezado la deja corriendo aunque su resultado anterior sea listo o fallo', () => {
  const dir = carpeta('reanudadas')
  const { db, ruta } = crearBase(dir)
  const tiempos = { time_idle: AHORA - 10 * 60000, time_busy: AHORA - 60000, time_updated: AHORA - 5000 }
  sesion(db, { id: 'p', idle_outcome: 'succeeded', time_created: AHORA - 2 * HORA, ...tiempos })
  sesion(db, { id: 'q', idle_outcome: 'failed', time_created: AHORA - 2 * HORA, ...tiempos })
  db.close()
  const archivo = vinculos(dir, ['p', 'q'].map((id, i) => JSON.stringify({ t: i + 1, claude: 'c1', opencode: id })))
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.p.estado, 'corriendo')
  assert.equal(porId.p.fin, null)
  assert.equal(porId.q.estado, 'corriendo')
  assert.equal(porId.q.fin, null)
})

test('una reanudada abandonada queda en fallo', () => {
  const dir = carpeta('abandonada')
  const { db, ruta } = crearBase(dir)
  const time_updated = AHORA - 2 * HORA
  sesion(db, {
    id: 'r',
    idle_outcome: 'succeeded',
    time_idle: AHORA - 3 * HORA,
    time_busy: AHORA - 2 * HORA,
    time_updated,
    time_created: AHORA - 4 * HORA,
  })
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'r' })])
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  assert.equal(r.datos.agentes[0].estado, 'fallo')
  assert.equal(r.datos.agentes[0].fin, time_updated)
})

test('un padre que espera a una hija sigue corriendo aunque su último paso pase de 15 min', () => {
  const dir = carpeta('espera-hija')
  const { db, ruta } = crearBase(dir)
  sesion(db, {
    id: 'pa',
    parent_id: null,
    idle_outcome: null,
    time_busy: AHORA - 20 * 60000,
    time_updated: AHORA - 16 * 60000,
    time_created: AHORA - 3 * HORA,
  })
  sesion(db, {
    id: 'hi',
    parent_id: 'pa',
    idle_outcome: null,
    time_updated: AHORA - 5000,
    time_created: AHORA - 2 * HORA,
  })
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'pa' })])
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.pa.estado, 'corriendo')
  assert.equal(porId.pa.fin, null)
  assert.equal(porId.hi.estado, 'corriendo')

  const dirNieta = carpeta('espera-nieta')
  const nieta = crearBase(dirNieta)
  sesion(nieta.db, {
    id: 'pa',
    parent_id: null,
    idle_outcome: null,
    time_busy: AHORA - 20 * 60000,
    time_updated: AHORA - 16 * 60000,
    time_created: AHORA - 3 * HORA,
  })
  sesion(nieta.db, {
    id: 'hi',
    parent_id: 'pa',
    idle_outcome: null,
    time_updated: AHORA - 16 * 60000,
    time_created: AHORA - 2 * HORA,
  })
  sesion(nieta.db, {
    id: 'ni',
    parent_id: 'hi',
    idle_outcome: null,
    time_updated: AHORA - 5000,
    time_created: AHORA - HORA,
  })
  nieta.db.close()
  const archivoNieta = vinculos(dirNieta, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'pa' })])
  const rNieta = correr({ ruta: nieta.ruta, vinculos: archivoNieta, claude: 'c1' })
  assert.equal(rNieta.estado, 0)
  const porIdNieta = Object.fromEntries(rNieta.datos.agentes.map(a => [a.id, a]))
  assert.equal(porIdNieta.pa.estado, 'corriendo')
  assert.equal(porIdNieta.hi.estado, 'corriendo')
  assert.equal(porIdNieta.pa.fin, null)
  assert.equal(porIdNieta.hi.fin, null)
})

test('un padre sin cerrar y sin actividad en el árbol queda en fallo', () => {
  const dir = carpeta('sin-actividad')
  const { db, ruta } = crearBase(dir)
  const dosHoras = AHORA - 2 * HORA
  sesion(db, { id: 'pb', idle_outcome: null, time_updated: dosHoras, time_created: AHORA - 4 * HORA })
  sesion(db, {
    id: 'hb',
    parent_id: 'pb',
    idle_outcome: 'succeeded',
    time_idle: dosHoras,
    time_updated: dosHoras,
    time_created: AHORA - 3 * HORA,
  })
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'pb' })])
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.pb.estado, 'fallo')
  assert.equal(porId.pb.fin, dosHoras)
  assert.equal(porId.hb.estado, 'listo')
})

test('una terminada no se vuelve corriendo porque otra sesión del árbol escribe', () => {
  const dir = carpeta('terminada')
  const { db, ruta } = crearBase(dir)
  const haceUnaHora = AHORA - HORA
  sesion(db, {
    id: 'pc',
    idle_outcome: 'succeeded',
    time_busy: haceUnaHora,
    time_idle: haceUnaHora,
    time_updated: haceUnaHora,
    time_created: AHORA - 3 * HORA,
  })
  sesion(db, {
    id: 'hc',
    parent_id: 'pc',
    idle_outcome: null,
    time_updated: AHORA - 1000,
    time_created: AHORA - 2 * HORA,
  })
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 'pc' })])
  const r = correr({ ruta, vinculos: archivo, claude: 'c1' })
  assert.equal(r.estado, 0)
  const porId = Object.fromEntries(r.datos.agentes.map(a => [a.id, a]))
  assert.equal(porId.pc.estado, 'listo')
  assert.equal(porId.hc.estado, 'corriendo')
})

test('base ocupada un instante: la lectura espera y termina bien', async () => {
  const dir = carpeta('ocupada-momento')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', time_created: H0 - 4 * HORA })
  respuesta(db, 's', H0 - HORA, MODELO, 'low', [1, 2, 3, 4, 5])
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 's' })])
  const bloqueo = new DatabaseSync(ruta)
  let temporizador
  try {
    bloqueo.exec('PRAGMA journal_mode = DELETE')
    bloqueo.exec('BEGIN EXCLUSIVE')
    const lectura = correrAsync({ ruta, vinculos: archivo, claude: 'c1' })
    temporizador = setTimeout(() => bloqueo.exec('COMMIT'), 1000)
    const r = await lectura
    assert.equal(r.estado, 0)
    const datos = JSON.parse(r.stdout)
    assert.deepEqual(datos.registro, [[H0 - HORA, MODELO, 'low', 1, 5, 4, 5]])
  } finally {
    clearTimeout(temporizador)
    bloqueo.close()
  }
})

test('base ocupada hasta el fin: la lectura sale con error y FALLO_OCUPADA', async () => {
  const dir = carpeta('ocupada-siempre')
  const { db, ruta } = crearBase(dir)
  sesion(db, { id: 's', time_created: H0 - 4 * HORA })
  db.close()
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 's' })])
  const bloqueo = new DatabaseSync(ruta)
  try {
    bloqueo.exec('PRAGMA journal_mode = DELETE')
    bloqueo.exec('BEGIN EXCLUSIVE')
    const r = await correrAsync({ ruta, vinculos: archivo, claude: 'c1' })
    assert.notEqual(r.estado, 0)
    assert.equal(causaDeFallo(r.stderr), FALLO_OCUPADA)
  } finally {
    bloqueo.close()
  }
})

test('archivo que no es una base: la lectura sale con error y FALLO_DANADA', async () => {
  const dir = carpeta('danada')
  const ruta = path.join(dir, 'opencode.db')
  fs.writeFileSync(ruta, 'x'.repeat(4096))
  const archivo = vinculos(dir, [JSON.stringify({ t: 1, claude: 'c1', opencode: 's' })])
  const r = await correrAsync({ ruta, vinculos: archivo, claude: 'c1' })
  assert.notEqual(r.estado, 0)
  assert.equal(causaDeFallo(r.stderr), FALLO_DANADA)
})
