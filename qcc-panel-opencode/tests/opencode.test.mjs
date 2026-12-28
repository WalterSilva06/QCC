import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CODIGO, FALLO_DANADA, FALLO_ESQUEMA, FALLO_LECTURA, FALLO_OCUPADA, FALLO_VINCULOS, HORAS_REGISTRO, avisoDeVinculos, causaDeFallo, comando, leerDatos, nombreEsfuerzo, nombreModelo, rutaBase, rutaVinculos } from '../hooks/opencode.ts'

test('HORAS_REGISTRO vale 360', () => {
  assert.equal(HORAS_REGISTRO, 360)
})

test('causaDeFallo explica un Node sin node:sqlite', () => {
  const stderr = "Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite"
  assert.equal(causaDeFallo(stderr), 'opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)')
  assert.equal(causaDeFallo('No such built-in module: node:sqlite'), 'opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)')
})

test('causaDeFallo explica un Node sin db.function', () => {
  assert.equal(
    causaDeFallo('TypeError: db.function is not a function'),
    'opencode: necesita Node 22.13 o posterior (en la rama 23, 23.5)',
  )
})

test('causaDeFallo explica una base ocupada por otro proceso', () => {
  assert.equal(causaDeFallo('Error: database is locked'), FALLO_OCUPADA)
  assert.equal(causaDeFallo('Error: database table is locked'), FALLO_OCUPADA)
  assert.equal(FALLO_OCUPADA, 'opencode: su base está ocupada por otro proceso; se reintenta cada minuto')
})

test('causaDeFallo explica una base dañada', () => {
  assert.equal(causaDeFallo('SqliteError: database disk image is malformed'), FALLO_DANADA)
  assert.equal(causaDeFallo('SqliteError: file is not a database'), FALLO_DANADA)
  assert.equal(FALLO_DANADA, 'opencode: su base está dañada; ciérralo y ábrelo de nuevo, y si sigue, restaura opencode.db de una copia')
})

test('causaDeFallo explica una base que no se puede abrir', () => {
  assert.equal(
    causaDeFallo('SqliteError: unable to open database file'),
    'opencode: no se pudo abrir ~/.local/share/opencode/opencode.db; abre opencode una vez para crearla',
  )
})

test('causaDeFallo explica una base con otro esquema', () => {
  assert.equal(causaDeFallo('SqliteError: no such table: session_v2'), FALLO_ESQUEMA)
  assert.equal(causaDeFallo('SqliteError: no such column: idle_outcome'), FALLO_ESQUEMA)
  assert.equal(FALLO_ESQUEMA, 'opencode: su base no tiene el formato esperado; actualiza opencode y panel-opencode')
})

test('causaDeFallo usa FALLO_LECTURA para cualquier otro error', () => {
  assert.equal(causaDeFallo('otro error cualquiera'), FALLO_LECTURA)
  assert.equal(FALLO_LECTURA, 'opencode: no se pudo leer su base; se reintenta cada minuto')
})

test('avisoDeVinculos reconoce la marca y devuelve FALLO_VINCULOS', () => {
  assert.equal(avisoDeVinculos('vinculos-ilegibles'), FALLO_VINCULOS)
  assert.equal(avisoDeVinculos('(node:1) ExperimentalWarning: x\nvinculos-ilegibles\n'), FALLO_VINCULOS)
  assert.equal(FALLO_VINCULOS, 'opencode: no se pudo leer opencode-sesiones.jsonl; faltan sus agentes en esta sesión; revisa los permisos del archivo')
})

test('avisoDeVinculos da null sin la marca', () => {
  assert.equal(avisoDeVinculos(''), null)
  assert.equal(avisoDeVinculos('(node:1) ExperimentalWarning: SQLite is an experimental feature'), null)
})

test('nombreModelo usa los nombres propios y deja el id en el resto', () => {
  assert.equal(nombreModelo('deepseek-v4.1-flash'), 'DeepSeek 4.1')
  assert.equal(nombreModelo('glm-5.3-flash'), 'GLM 5.3')
  assert.equal(nombreModelo('muse-spark-1.3-contributor'), 'Muse 1.3')
  assert.equal(nombreModelo('muse-spark-1.3'), 'muse-spark-1.3')
  assert.equal(nombreModelo('constructor'), 'constructor')
  assert.equal(nombreModelo(''), '')
})

test('nombreEsfuerzo vacía lo ausente o default y recorta el resto', () => {
  for (const valor of [undefined, null, 3, '', '  ', 'default', ' default ']) {
    assert.equal(nombreEsfuerzo(valor), '')
  }
  assert.equal(nombreEsfuerzo('high'), 'high')
  assert.equal(nombreEsfuerzo(' max '), 'max')
})

test('rutaBase arma la ruta de la base local de opencode', () => {
  assert.equal(rutaBase('C:\\Users\\x'), 'C:\\Users\\x\\.local\\share\\opencode\\opencode.db')
  assert.equal(rutaBase('/home/x/'), '/home/x/.local/share/opencode/opencode.db')
  assert.equal(rutaBase(''), null)
  assert.equal(rutaBase('  '), null)
})

test('rutaBase usa XDG_DATA_HOME absoluta e ignora vacía, con espacios o relativa', () => {
  assert.equal(rutaBase('/home/x', '/datos/'), '/datos/opencode/opencode.db')
  assert.equal(rutaBase('C:\\Users\\x', 'D:\\datos'), 'D:\\datos\\opencode\\opencode.db')
  for (const datos of ['', '   ', 'datos']) {
    assert.equal(rutaBase('/home/x', datos), rutaBase('/home/x'))
  }
  assert.equal(rutaBase('', '/datos'), '/datos/opencode/opencode.db')
})

test('causaDeFallo nombra la ruta de la base que no se pudo abrir', () => {
  assert.equal(
    causaDeFallo('unable to open database file', '/datos/opencode/opencode.db'),
    'opencode: no se pudo abrir /datos/opencode/opencode.db; abre opencode una vez para crearla',
  )
})

test('rutaVinculos prefiere FLUJOS_REGISTROS y si no usa home', () => {
  assert.equal(rutaVinculos('C:\\Users\\x', 'D:\\reg\\'), 'D:\\reg\\opencode-sesiones.jsonl')
  assert.equal(rutaVinculos('C:\\Users\\x'), 'C:\\Users\\x\\.claude\\flujos\\registros\\opencode-sesiones.jsonl')
  assert.equal(rutaVinculos('', '/tmp/r'), '/tmp/r/opencode-sesiones.jsonl')
  assert.equal(rutaVinculos('', undefined), null)
  assert.equal(rutaVinculos('/h', '  '), '/h/.claude/flujos/registros/opencode-sesiones.jsonl')
})

test('comando pasa los valores como argumentos y no los pega al código', () => {
  assert.deepEqual(comando('b', 'v', 'c', 360), ['node', '-e', CODIGO, 'b', 'v', 'c', '360', '1'])
  assert.equal(comando('b', 'v', 'c', 360, false).at(-1), '0')
  assert.equal(CODIGO.includes('process.argv.slice(1)'), true)
  assert.equal(CODIGO.includes('readOnly: true'), true)
  assert.equal(CODIGO.includes('busy_timeout'), true)
  assert.equal(CODIGO.includes('"b"'), false)
})

test('leerDatos valida y convierte un resultado correcto', () => {
  const salida = JSON.stringify({
    registro: [
      [3600000, 'deepseek-v4.1-flash', 'low', 10, 20, 30, 40],
      [3600000, 'deepseek-v4.1-flash', 'default', 1, 2, 3, 4],
      [3600000, 'deepseek-v4.1-flash', null, 5, 6, 7, 8],
      [7200000, 'glm-5.3-flash', 'high', 1, 1, 1, 1],
    ],
    sesion: [[3600000, 'x-modelo', null, 1, 2, 3, 4]],
    porDia: [[86400000, 'deepseek-v4.1-flash', 'low', 9, 10, 11, 12]],
    agentes: [
      { id: 'ses_a', titulo: 'Uno', modelo: 'deepseek-v4.1-flash', variante: 'low', desde: 100, fin: 200, estado: 'listo', salida: 5, total: 50 },
      { id: 'ses_b', titulo: '', modelo: '', variante: null, desde: 300, fin: null, estado: 'corriendo', salida: 0, total: 0 },
    ],
  })
  const datos = leerDatos(salida)
  assert.deepEqual(datos, {
    registro: {
      3600000: {
        'DeepSeek 4.1|low': [10, 20, 30, 40],
        'DeepSeek 4.1|': [6, 8, 10, 12],
      },
      7200000: { 'GLM 5.3|high': [1, 1, 1, 1] },
    },
    sesion: { 3600000: { 'x-modelo|': [1, 2, 3, 4] } },
    porDia: { 86400000: { 'DeepSeek 4.1|low': [9, 10, 11, 12] } },
    agentes: [
      { id: 'ses_a', titulo: 'Uno', modelo: 'DeepSeek 4.1', esfuerzo: 'low', desde: 100, fin: 200, estado: 'listo', salida: 5, total: 50 },
      { id: 'ses_b', titulo: '', modelo: '', esfuerzo: '', desde: 300, estado: 'corriendo', salida: 0, total: 0 },
    ],
    horas: HORAS_REGISTRO,
  })
  assert.equal('fin' in datos.agentes[1], false)
})

test('leerDatos convierte el vacío a colecciones vacías', () => {
  assert.deepEqual(
    leerDatos(JSON.stringify({ registro: [], sesion: [], agentes: [], porDia: [] })),
    { registro: {}, sesion: {}, agentes: [], porDia: {}, horas: HORAS_REGISTRO },
  )
})

test('leerDatos tolera una salida sin porDia y da porDia vacío', () => {
  assert.deepEqual(
    leerDatos(JSON.stringify({ registro: [[3600000, 'm', null, 1, 2, 3, 4]], sesion: [], agentes: [] })),
    { registro: { 3600000: { 'm|': [1, 2, 3, 4] } }, sesion: {}, agentes: [], porDia: {}, horas: HORAS_REGISTRO },
  )
})

test('leerDatos descarta un porDia con fila corta o hora inválida igual que registro', () => {
  const base = { registro: [], sesion: [], agentes: [] }
  const invalidos = [
    { ...base, porDia: [[86400000, 'm', null, 1, 2, 3]] },
    { ...base, porDia: [['86400000', 'm', null, 1, 2, 3, 4]] },
    { ...base, porDia: [[86400000, 3, null, 1, 2, 3, 4]] },
    { ...base, porDia: 'no es un arreglo' },
  ]
  for (const salida of invalidos) {
    assert.equal(leerDatos(JSON.stringify(salida)), null)
  }
})

test('leerDatos devuelve null con cualquier forma inválida', () => {
  const agenteValido = { id: 'ses_a', titulo: 'Uno', modelo: 'm', variante: null, desde: 1, fin: null, estado: 'listo', salida: 0, total: 0 }
  const invalidas = [
    '',
    'no es json',
    '[]',
    'null',
    '{}',
    JSON.stringify({ registro: [], sesion: [] }),
    JSON.stringify({ registro: [[3600000, 'm', null, 1, 2, 3]], sesion: [], agentes: [] }),
    JSON.stringify({ registro: [['3600000', 'm', null, 1, 2, 3, 4]], sesion: [], agentes: [] }),
    JSON.stringify({ registro: [[3600000, 3, null, 1, 2, 3, 4]], sesion: [], agentes: [] }),
    JSON.stringify({ registro: [], sesion: [], agentes: [{ ...agenteValido, estado: 'raro' }] }),
    JSON.stringify({ registro: [], sesion: [], agentes: [{ ...agenteValido, id: '' }] }),
    JSON.stringify({ registro: [], sesion: [], agentes: [{ ...agenteValido, total: undefined }] }),
    JSON.stringify({ registro: [], sesion: [], agentes: [{ ...agenteValido, desde: '1' }] }),
  ]
  for (const salida of invalidas) {
    assert.equal(leerDatos(salida), null, salida)
  }
})

test('leerDatos rechaza una fila si solo leídos o solo escritos no es número', () => {
  const con = (leida, escrita) => leerDatos(JSON.stringify({ registro: [[3600000, 'm', null, 1, 2, leida, escrita]], sesion: [], agentes: [] }))
  assert.notEqual(con(3, 4), null)
  for (const malo of ['3', null]) {
    assert.equal(con(malo, 4), null)
    assert.equal(con(3, malo), null)
  }
})
