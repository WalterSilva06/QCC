// Snapshot de límites que lee /impl-d (`qcc-limites.json`). Puro: sin `$`, para poder probarlo solo.

/** `<config>/qcc-limites.json`, el snapshot de límites que lee /impl-d: la carpeta de la cuenta es `configDir` (`CLAUDE_CONFIG_DIR`) o `<home>/.claude`; `null` sin ninguna. */
export function rutaLimites(home: string, configDir?: string): string | null {
  const config = configDir?.trim() ?? ''
  if (config !== '') return [config.replace(/[\\/]+$/, ''), 'qcc-limites.json'].join(config.includes('\\') ? '\\' : '/')

  const base = home.trim()
  if (base === '') return null

  return [base.replace(/[\\/]+$/, ''), '.claude', 'qcc-limites.json'].join(base.includes('\\') ? '\\' : '/')
}

/**
 * El snapshot que lee `corrida.mjs` de /impl-d al empezar y al cerrar cada corrida: `{ t, five_hour?: { pct, resetsAt }, seven_day?: … }`, con `t` en ISO.
 * Cada ventana va solo si la medición la trae; `null` si no trae ninguna (sin suscripción o antes de la 1.ª respuesta).
 */
export function snapshotLimites(limites: readonly { kind: string; percentUsed: number; resetsAt?: string }[], t: number): Record<string, unknown> | null {
  const ventanas = limites.filter(l => (l.kind === 'five_hour' || l.kind === 'seven_day') && Number.isFinite(l.percentUsed))
  if (ventanas.length === 0) return null

  return Object.fromEntries([['t', new Date(t).toISOString()], ...ventanas.map(l => [l.kind, { pct: l.percentUsed, resetsAt: l.resetsAt }])])
}
