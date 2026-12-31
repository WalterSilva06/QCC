import { describe, expect, mock, test } from 'claude-code/testing'
import { avisoCarpeta, comandoCarpeta, tipoDeRuta } from '../hooks/carpeta'
import { AHORA, WINDOWS, motorCarpeta, motorMide, motorUsa } from './comun'

describe('carpeta', () => {
  test('carpeta: tipo de ruta y programa por sistema', async () => {
    expect(tipoDeRuta('D:\\GitHub-Personal\\mods-claude')).toBe('windows')
    expect(tipoDeRuta('D:/x')).toBe('windows')
    expect(tipoDeRuta('\\\\srv\\p')).toBe('windows')
    expect(tipoDeRuta('/home/x/p')).toBe('posix')
    for (const mala of ['', 'proyecto', '-x', 'D:proyecto', '/home/x\n']) expect(tipoDeRuta(mala)).toBeNull()
    expect(comandoCarpeta('windows')).toEqual(WINDOWS)
    expect(comandoCarpeta('mac')).toEqual(['open', '.'])
    expect(comandoCarpeta('otro')).toEqual(['xdg-open', '.'])
  })

  test('carpeta: el aviso de fallo deja la ruta y, sin xdg-open, qué instalar', async () => {
    expect(avisoCarpeta('/r', 'xdg-open', 3)).toBe('No se pudo abrir la carpeta (xdg-open terminó con 3). Ábrela a mano: /r')
    expect(avisoCarpeta('/r', 'xdg-open', null)).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /r')
    expect(avisoCarpeta('/r', 'open', null)).toBe('No se pudo abrir la carpeta. Ábrela a mano: /r')
  })

  test('/panel carpeta abre la raíz en el Explorador', async ($, on) => {
    const root = 'D:\\GitHub-Personal\\mods-claude'
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const salidas: Record<string, { exitCode: number }> = {}
    const { corridas, avisos } = motorCarpeta(on, root, salidas)

    expect(corridas).toEqual([])
    const abierto = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(abierto.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([{ argv: WINDOWS, cwd: root }])
    expect(avisos).toEqual([])

    // PowerShell sí informa el fallo: la salida ≠ 0 avisa.
    salidas['powershell.exe'] = { exitCode: 1 }
    const fallo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(fallo.text).toBe(`No se pudo abrir la carpeta (powershell.exe terminó con 1). Ábrela a mano: ${root}`)
    expect(avisos).toEqual([`No se pudo abrir la carpeta (powershell.exe terminó con 1). Ábrela a mano: ${root}`])
  })

  test('/panel carpeta en macOS y Linux: uname decide el programa', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const root = '/home/x/proyecto'
    const salidas = { uname: { exitCode: 0, stdout: 'Linux\n' } }
    const { corridas, avisos } = motorCarpeta(on, root, salidas)

    const linux = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(linux.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([
      { argv: ['uname', '-s'], cwd: undefined },
      { argv: ['xdg-open', '.'], cwd: root },
    ])

    corridas.length = 0
    salidas.uname.stdout = 'Darwin\n'
    const mac = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(mac.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([
      { argv: ['uname', '-s'], cwd: undefined },
      { argv: ['open', '.'], cwd: root },
    ])
    expect(avisos).toEqual([])
  })

  test('/panel carpeta: ruta no absoluta, salida ≠ 0 o proceso negado avisan y no rompen', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const { corridas, avisos, estado } = motorCarpeta(on, 'proyecto', {
      uname: { exitCode: 0, stdout: 'Linux\n' },
      'xdg-open': { exitCode: 3 },
    })

    const malo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(malo.text).toBe('No se pudo abrir la carpeta: la ruta de la sesión no es válida.')
    expect(corridas).toEqual([])
    expect(avisos).toEqual(['No se pudo abrir la carpeta: la ruta de la sesión no es válida.'])

    estado.root = '/home/x/proyecto'
    const fallo = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(fallo.text).toBe('No se pudo abrir la carpeta (xdg-open terminó con 3). Ábrela a mano: /home/x/proyecto')
    expect(corridas.map(c => c.argv)).toEqual([['uname', '-s'], ['xdg-open', '.']])
    expect(avisos).toHaveLength(2)

    estado.negar = true
    const negado = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(negado.text).toBe('No se pudo abrir la carpeta. Ábrela a mano: /home/x/proyecto')
    expect(avisos).toHaveLength(3)

    estado.negar = 'xdg-open'
    const sinXdg = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(sinXdg.text).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /home/x/proyecto')
    expect(avisos[avisos.length - 1]).toBe('No se pudo abrir la carpeta: falta xdg-open (instala xdg-utils). Ábrela a mano: /home/x/proyecto')
    expect(avisos).toHaveLength(4)
  })

  test('/panel carpeta: sin raíz de sesión avisa y no corre nada', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const { corridas, avisos, estado } = motorCarpeta(on, 'proyecto')
    estado.negarRoot = true

    const r = await $.command.run({ command: 'panel', args: 'carpeta' })
    expect(r.text).toBe('No se pudo abrir la carpeta.')
    expect(avisos).toEqual(['No se pudo abrir la carpeta.'])
    expect(corridas).toEqual([])
  })

  test('/panel con un argumento desconocido no abre el panel y lista las opciones', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    const { corridas } = motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: 'recupera' })
    expect(r.text).toBe('No conozco «recupera». Usa /panel, /panel inicio, /panel consumo, /panel flujos, /panel agentes, /panel carpeta o /panel recuperar. Consumo y flujos aceptan un periodo: hoy, semana, mes, año o todo.')
    expect(abiertos).toEqual([])
    expect(corridas).toEqual([])
  })

  test('/panel Carpeta abre la carpeta igual que /panel carpeta', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const root = 'D:\\GitHub-Personal\\mods-claude'
    const { corridas, avisos } = motorCarpeta(on, root)

    const r = await $.command.run({ command: 'panel', args: ' Carpeta ' })
    expect(r.text).toBe(`Carpeta abierta: ${root}`)
    expect(corridas).toEqual([{ argv: WINDOWS, cwd: root }])
    expect(avisos).toEqual([])
  })

  test('/panel sin argumento abre el panel', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(abiertos).toEqual(['qcc-panel'])
    expect(r.text).toBe('Panel de uso abierto.')
  })

  test('/panel dice que no se pudo abrir si el motor rechaza', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    on('ui.open', () => {
      throw new Error('sin panel')
    })
    motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: '' })
    expect(r).toEqual({ text: 'No se pudo abrir el panel de uso. Vuelve a escribir /panel.' })
  })

  test('/panel RECUPERAR toma la rama de recuperar sin abrir el panel', async ($, on) => {
    mock.clock(on, { now: AHORA })
    motorMide(on)
    motorUsa(on)
    const abiertos: unknown[] = []
    on('ui.open', (_$, e) => {
      abiertos.push(e.id)

      return { value: { isPlaced: true } }
    })
    mock.store(on)
    on('session.id', () => ({ value: 's1' }))
    on('env.get', () => ({ value: 'C:\\Users\\x\\.claude' }))
    on('fs.write', () => ({ value: undefined }))
    const { corridas } = motorCarpeta(on, 'D:\\GitHub-Personal\\mods-claude')

    const r = await $.command.run({ command: 'panel', args: 'RECUPERAR' })
    expect(r.text).toBe('No se pudo recuperar el consumo: node no terminó de leer los transcripts (tope de 2 min). Comprueba que «node» funcione en la terminal y repite /panel recuperar.')
    expect(abiertos).toEqual([])
    expect(corridas).toEqual([])
  })
})
