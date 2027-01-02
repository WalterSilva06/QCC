/** Tests de corrida.mjs: --cambios, su alcance en --archivos y lo mirado que anota --fin. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { miradosDe, partirInspeccion } from './corrida.mjs'
import { SCRIPT, auditoria, temporal } from './corrida.comun.mjs'

/** Una corrida de /auditar-o:o con `src/a.js` y `src/b.js`, además del `a.txt` y el `suelto.txt` de `repo`. */
function preparar(nombre) {
  const a = auditoria(nombre, '-p los permisos', 'auditar-o')
  const escribir = (ruta, texto) => {
    fs.mkdirSync(path.dirname(path.join(a.dir, ruta)), { recursive: true })
    fs.writeFileSync(path.join(a.dir, ruta), texto)
  }
  escribir('src/a.js', 'a\n')
  escribir('src/b.js', 'b\n')
  const transcript = path.join(a.carpeta, 'config', 'projects', path.resolve(a.dir).replace(/[^a-zA-Z0-9]/g, '-'), 'sesion-a.jsonl')
  /** Empieza una corrida con `args` y devuelve lo que imprime `--cambios`. */
  const empezar = (args = '-p los permisos', ...opciones) => {
    a.iniciar()
    fs.writeFileSync(transcript, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: `<command-name>/auditar-o:o</command-name>\n<command-args>${args}</command-args>` } }))
    return a.correr(['--cambios', ...opciones])
  }
  /** Cierra la corrida con las áreas `hechas` de la cola, cada una con el estado de su inspector. */
  const cerrar = (areas, resultado = 'COMPLETO') => {
    const hechas = areas.map(({ respuesta, ...h }, i) => ({ ...h, id: `${i + 1}` }))
    areas.forEach((h, i) => fs.writeFileSync(path.join(a.tmp, `sesion-a.opencode-inspector${i + 1}.json`), JSON.stringify({ frente: `${i + 1}`, rol: 'inspector', respuesta: 'respuesta' in h ? h.respuesta : 'SOSPECHAS\nninguna\nNO MIRADO\nnada' })))
    fs.writeFileSync(path.join(a.tmp, 'sesion-a.opencode-cola.estado'), JSON.stringify({ pid: 1, hechas, fin: {} }))
    return a.correr(['--fin', '--resultado', resultado])
  }
  const vistos = path.join(a.carpeta, 'auditorias', path.basename(a.dir), 'vistos.jsonl')
  return { ...a, escribir, transcript, empezar, cerrar, vistos }
}
const hecha = (area, noMirado = []) => ({ id: '1', area, sospechas: 0, noMirado, avisos: [] })

test('--cambios da todo la primera vez y después solo lo que cambió o no se miró', () => {
  const { dir, empezar, cerrar, correr, escribir } = preparar('cambios')
  assert.match(empezar(), /^CAMBIOS: 2 de 2 archivos \(ninguna auditoría anterior de este pedido: van todos\)\nFUERA: documentos 2\nMAPA: 2 líneas/)
  cerrar([hecha('src/')])
  assert.equal(empezar(), 'CAMBIOS: ninguno de 2 archivos (2 sin cambios desde que otra auditoría de este pedido los miró)\nFUERA: documentos 2')
  assert.equal(correr(['--archivos']), 'ARCHIVOS: ninguno')
  escribir('src/b.js', 'b\notra\n')
  escribir('src/c.js', 'c\n')
  assert.match(empezar(), /^CAMBIOS: 2 de 3 archivos \(1 sin cambios /)
  assert.equal(correr(['--archivos']), '2 src/b.js\n1 src/c.js')
  // Lo mirado antes sigue valiendo si el archivo vuelve a ese contenido.
  cerrar([hecha('src/b.js, src/c.js')])
  escribir('src/b.js', 'b\n')
  assert.match(empezar(), /^CAMBIOS: ninguno de 3 /)
  fs.rmSync(path.join(dir, 'src', 'a.js'))
  assert.match(empezar(), /^CAMBIOS: ninguno de 2 /)
})

test('--cambios con --todo o con otro pedido da todo', () => {
  const { empezar, cerrar } = preparar('cambios-todo')
  empezar()
  cerrar([hecha('src/')])
  assert.match(empezar('-p --todo los permisos'), /^CAMBIOS: 2 de 2 archivos \(--todo: van todos\)/)
  // Lo que mira una corrida con `--todo` cuenta para la siguiente sin él.
  cerrar([hecha('src/')])
  assert.match(empezar('--a-la-vez 3 los permisos'), /^CAMBIOS: ninguno /)
  assert.match(empezar('el rendimiento'), /^CAMBIOS: 2 de 2 archivos \(ninguna auditoría anterior de este pedido/)
})

test('--fin no anota como mirado lo que quedó sin respuesta ni nada de una corrida DETENIDO', () => {
  const { empezar, cerrar, correr, vistos } = preparar('cambios-parcial')
  empezar()
  cerrar([hecha('src/')], 'DETENIDO (verificador sin respuesta)')
  assert.equal(fs.existsSync(vistos), false)
  empezar()
  cerrar([hecha('src/a.js'), { ...hecha('src/b.js'), motivo: 'límite del proveedor: cuota' }])
  assert.match(empezar(), /^CAMBIOS: 1 de 2 /)
  assert.equal(correr(['--archivos']), '1 src/b.js')
})

test('--cambios deja fuera tests, documentos, estilos y especificaciones, salvo las clases de --con', () => {
  const { empezar, correr, escribir } = preparar('cambios-clases')
  for (const r of ['src/latest.js', 'src/a.test.js', 'tests/datos.json', 'src/contest/x.js', 'web.css', 'logo.svg', 'api.yaml', 'GUIA.md']) escribir(r, 'x\n')
  const fueraDe = (salida) => salida.split('\n')[1].replace('FUERA: ', '').split(' · ').sort()
  const salida = empezar()
  assert.match(salida, /^CAMBIOS: 4 de 4 /)
  assert.deepEqual(fueraDe(salida), ['documentos 3', 'especificaciones 1', 'estilos 2', 'tests 2'])
  assert.deepEqual(correr(['--archivos']).split('\n').map((l) => l.slice(2)), ['src/a.js', 'src/b.js', 'src/contest/x.js', 'src/latest.js'])
  assert.deepEqual(fueraDe(correr(['--cambios', '--con', 'estilos,tests'])), ['documentos 3', 'especificaciones 1'])
  assert.equal(correr(['--archivos', './*']), '1 logo.svg\n1 web.css')
  assert.match(correr(['--archivos', 'tests/']), /tests\/datos\.json/)
  // Un `.spec.yaml` o `.spec.json` es una especificación, no un test.
  for (const r of ['api.spec.yaml', 'api.spec.json', 'src/b.spec.ts']) escribir(r, 'x\n')
  assert.deepEqual(fueraDe(empezar()), ['documentos 3', 'especificaciones 3', 'estilos 2', 'tests 3'])
  assert.deepEqual(fueraDe(correr(['--cambios', '--con', 'especificaciones'])), ['documentos 3', 'estilos 2', 'tests 3'])
  assert.equal(correr(['--archivos', './*']), '1 api.spec.json\n1 api.spec.yaml\n1 api.yaml')
})

test('--cambios con una clase desconocida falla con las que hay', () => {
  for (const args of [['--con', 'css'], ['--con']]) {
    const r = spawnSync(process.execPath, [SCRIPT, '--cambios', ...args], { cwd: temporal('cambios-clase'), encoding: 'utf8' })
    assert.equal(r.status, 2)
    assert.match(r.stderr, /tests, documentos, estilos, especificaciones/)
  }
})

test('--cambios sin el pedido en el transcript da todo y --fin no anota lo mirado', () => {
  const { empezar, cerrar, correr, transcript, vistos } = preparar('cambios-sin-pedido')
  empezar()
  fs.writeFileSync(transcript, '')
  assert.match(correr(['--cambios']), /^CAMBIOS: 2 de 2 archivos \(sin el pedido en el transcript: van todos\)/)
  cerrar([hecha('src/')])
  assert.equal(fs.existsSync(vistos), false)
})

test('--cambios sin lectura inicial o sin git da s/d', () => {
  const { correr, iniciar, tmp } = preparar('cambios-sd')
  assert.equal(correr(['--cambios']), 'CAMBIOS: s/d (sin lectura inicial)')
  iniciar()
  const archivo = path.join(tmp, 'sesion-a.json')
  fs.writeFileSync(archivo, JSON.stringify({ ...JSON.parse(fs.readFileSync(archivo, 'utf8')), base: null }))
  assert.equal(correr(['--cambios']), 'CAMBIOS: s/d (sin git)')
})

test('--cambios ignora filas rotas de vistos.jsonl', () => {
  const { empezar, cerrar, vistos } = preparar('cambios-rotas')
  empezar()
  cerrar([hecha('src/')])
  fs.appendFileSync(vistos, '{"pedido":"los permisos"}\n{"pedido":"los permisos","archivos":7}\n{"pedi')
  assert.match(empezar(), /^CAMBIOS: ninguno de 2 /)
})

test('miradosDe solo cuenta áreas con respuesta y rutas exactas, y rangos que cubren el archivo', () => {
  const filas = [['a.js', 10], ['src/b.js', 2000], ['src/sub/c.js', 5], ['src/sub/$id.tsx', 5]].map(([ruta, lineas]) => ({ ruta, lineas }))
  const de = (...hechas) => miradosDe(hechas, filas).sort()
  assert.deepEqual(de(hecha('./*, src/sub/')), ['a.js', 'src/sub/$id.tsx', 'src/sub/c.js'])
  assert.deepEqual(de(hecha('src/*')), ['src/b.js'])
  // Con texto, llaves o una ruta que no existe, el área no cuenta.
  for (const area of ['src/sub/ sin c.js', 'src/sub/: c.js', 'src/sub/{c,d}.js', 'a.js, no-esta.js', '']) assert.deepEqual(de(hecha(area)), [], area)
  assert.deepEqual(de(hecha('src/b.js:1-1000')), [])
  assert.deepEqual(de(hecha('src/b.js:1001-2000'), hecha('a.js, src/b.js:1-1000')), ['a.js', 'src/b.js'])
  assert.deepEqual(de(hecha('src/b.js:1-900'), hecha('src/b.js:1001-2000')), [])
  // Un rango que empieza en 0 es un rango, no el archivo entero.
  assert.deepEqual(de(hecha('src/b.js:0-900')), [])
  assert.deepEqual(de(hecha('src/b.js:0-900'), hecha('src/b.js:901-2000')), ['src/b.js'])
  assert.deepEqual(de({ ...hecha('a.js'), motivo: 'x' }), [])
})

test('miradosDe no cuenta un área con cualquier línea en NO MIRADO, sin tocar las demás', () => {
  const filas = ['a.js', 'src/b.js', 'src/c.js'].map((ruta) => ({ ruta, lineas: 10 }))
  const de = (...hechas) => miradosDe(hechas, filas).sort()
  const con = (area, lineas) => hecha(area, partirInspeccion(`SOSPECHAS\nninguna\nNO MIRADO\n${lineas}`).noMirado)
  for (const lineas of [
    '- src/b.js — sin tiempo', '- `src/b.js:1-3` — largo', '- src/ — no alcancé', '- src/*.js — sin pasos', '- la mitad del área', 'sin tests',
    '- no-esta.js — no existe', '- src/b.js — sin tiempo\n  - src/c.js — largo', '- src/b.js — sin tiempo; tampoco a.js',
  ]) assert.deepEqual(de(con('src/', lineas), hecha('a.js')), ['a.js'], lineas)
  for (const lineas of ['', 'nada', '- ninguno.']) assert.deepEqual(de(con('src/', lineas)), ['src/b.js', 'src/c.js'], lineas)
  // Lo que miró otra área cuenta aunque esta lo nombre.
  assert.deepEqual(de(hecha('src/b.js'), con('src/', '- src/b.js — sin tiempo')), ['src/b.js'])
  // Un rango de un área que no cuenta no ayuda a cubrir el archivo.
  assert.deepEqual(de(hecha('a.js:1-5'), con('a.js:6-10', '- a.js:9-10 — largo')), [])
})

test('--cambios vuelve a dar el área entera que dejó algo en NO MIRADO', () => {
  const { empezar, cerrar, correr, escribir } = preparar('cambios-no-mirado')
  escribir('c.js', 'c\n')
  empezar()
  cerrar([hecha('src/', ['src/b.js — sin tiempo']), hecha('c.js')])
  assert.match(empezar(), /^CAMBIOS: 2 de 3 /)
  assert.equal(correr(['--archivos']), '1 src/a.js\n1 src/b.js')
})

test('--fin no anota como mirada el área de una respuesta sin la sección NO MIRADO', () => {
  const { empezar, cerrar, vistos } = preparar('cambios-cortada')
  for (const respuesta of ['SOSPECHAS\n- src/a.js:3 · bug — se cort', 'SOSPECHAS\n- src/a.js:3 · bug — cita NO MIRADO — y', undefined]) {
    empezar()
    cerrar([{ ...hecha('src/'), respuesta }])
    assert.equal(fs.existsSync(vistos), false, respuesta)
  }
  empezar()
  cerrar([{ ...hecha('src/'), respuesta: 'SOSPECHAS\nninguna\nNO MIRADO: nada' }])
  assert.match(empezar(), /^CAMBIOS: ninguno /)
})
