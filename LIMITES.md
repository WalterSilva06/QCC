# Límites de uso

En un plan de suscripción lo que se agota es el % de la ventana de 5 horas y el % semanal, no dólares. Este archivo junta qué miden esos límites y cómo anota `/impl` el % que gasta cada corrida: lo da en su cierre y en su fila de `registros/impl.jsonl`; al empezar imprime el % actual y avisa `MARGEN BAJO` desde 85 % de la ventana de 5 h (ver [FLUJOS.md](FLUJOS.md#impl)). Las reglas generales del repo están en [AGENTS.md](AGENTS.md); los flujos, en [FLUJOS.md](FLUJOS.md), y el panel, en [MODS.md](MODS.md).

## 1. Qué miden

### Lo oficial (Anthropic)

- **Ventana de 5 horas:** empieza con el primer mensaje y se reinicia entera 5 horas después.
- **Semanal:** se reinicia en un momento fijo asignado a la cuenta.
- Las dos cuentan todos los modelos juntos: cambiar de modelo no las restablece. Los límites «Opus» y «Sonnet» son pools aparte por familia.
- Lo que más gasta: el largo de la conversación, el modelo, el esfuerzo, las herramientas y conectores, y los subagentes (sus pedidos también cuentan).
- Anthropic no publica una cifra en tokens ni en horas, ni cuánto pesa la caché.
- El dato del % usado llega a la status line por stdin (`rate_limits.five_hour.used_percentage`, `rate_limits.seven_day.used_percentage` y sus `resets_at`, en epoch en segundos). Solo para suscriptores, solo tras la primera respuesta de la API en la sesión, y cada ventana puede faltar por separado.

Fuentes:

- [How do usage and length limits work](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work)
- [Costs (Claude Code)](https://code.claude.com/docs/en/costs)
- [Status line (Claude Code)](https://code.claude.com/docs/en/statusline)
- [Errors (Claude Code)](https://code.claude.com/docs/en/errors.md)

### Estimación de terceros (no oficial)

Una sola persona, con 61 observaciones en 2 días, una cuenta, modelos mezclados y porcentajes enteros (ruidosos): **1 % de la ventana de 5 h ≈ 166k tokens nuevos u 11M de lectura de caché** (la lectura de caché pesaría ~1/67 de un token nuevo). Fuente: [How many tokens is 1% of your Claude Code limit](https://dev.to/samstull9007/how-many-tokens-is-1-of-your-claude-code-limit-232n). Sirve de orden de magnitud, no como regla.

### Lo que no se sabe

- Cuánto pesa cada modelo.
- Si la escritura de caché de 1 h pesa más que la de 5 min.
- Si el pool semanal pondera distinto que la ventana de 5 h.

## 2. Sin dólares

`/impl` no calcula dinero: el plan es de suscripción, el dinero no se gasta por pedido y la tabla de precios de la API no dice cuánto % de ventana consume nada. Su fila anota el % de cada ventana, los minutos y, por rol, agentes, pedidos, tokens y `modelos` (los pedidos por modelo). El `costo` de `roles.opencode` no lo calcula `/impl`: es el que reporta opencode.

## 3. Cómo se registra el % por corrida

### De dónde sale el dato

`corrida.mjs` corre como un proceso Node lanzado por la skill y por Bash: no recibe el JSON de la status line ni el de los hooks. Lo recibe el panel: cada `session.measure` trae `rateLimits` (`five_hour` y `seven_day`, con `percentUsed` y `resetsAt`). Por eso **el panel escribe un snapshot** y `corrida.mjs` lo lee:

- **Archivo:** `<carpeta de la cuenta>/qcc-limites.json`, donde la carpeta de la cuenta es `CLAUDE_CONFIG_DIR` (si la sesión la tiene) o `~/.claude`. Cada cuenta escribe y lee el suyo: los porcentajes son por cuenta. (`QCC_LIMITES` cambia la ruta; lo usan los tests.)
- **Formato:** `{ "t": "<ISO>", "five_hour": { "pct": 23, "resetsAt": "<ISO>" }, "seven_day": { "pct": 61, "resetsAt": "<ISO>" } }`. Cada ventana va solo si la medición la trae.
- **Cuándo:** en cada medición con límites; con los mismos valores, a lo sumo una vez por minuto. Sin límites (sin suscripción o antes de la primera respuesta) no escribe. Según los tipos del motor de plugins, `session.measure` llega «después de cada turno del hilo principal y cuando una ventana se mueve un punto entero», con los límites de «la última respuesta de la API». Una corrida es un solo turno largo, así que mientras corre el snapshot cambia solo cuando una ventana sube un punto entero (ver «Qué no puede decir», más abajo).

El dato no sale de la status line (la de la cuenta es un script propio fuera del repo, y habría que cambiarlo en cada cuenta) ni de `~/.claude` (ningún archivo trae los porcentajes; `.claude.json` solo trae el tier).

### Qué hace `/impl`

1. **`corrida.mjs --inicio`** (al cargar la skill): lee el snapshot, imprime `LÍMITES: 5h 62 % · sem 30 %` (con `MARGEN BAJO` desde 85 % de 5 h; una ventana cuyo reinicio ya pasó sale `s/d`) y guarda la lectura inicial en el temporal del sistema (`qcc-impl/<sesión>.json`). Si no puede escribir esa lectura en el temporal, imprime sus líneas y termina con una última línea `LECTURA: no (<motivo>)` (salida 0); `--fin` responde `(sin lectura inicial)` y no anota fila.
2. **`corrida.mjs --fin`** (en el cierre): toma la lectura final, imprime `LÍMITES: 5h +7 % · sem +1 %` (lo que subió cada ventana) y lo anota en la fila. Con corridas simultáneas en una misma cuenta, el aumento de la ventana es el de todas juntas; la fila anota el total de la cuenta en `limites` y, solo cuando el costo de las demás corridas o sesiones de la cuenta pasa del 5 % del costo total de la cuenta en el intervalo, suma `parte`, el % propio estimado (`parte = aumento de la ventana × costo propio / costo de toda la cuenta en el intervalo`, con el costo de API equivalente de cada transcript, subagentes incluidos, Opus = 2 × Sonnet y Haiku ≈ 1/20, tomando los transcripts de la cuenta por el `accountUuid` de su evento `session-owner`) y la línea `LÍMITES:` del cierre muestra `5h +3,3 % (de +28 % de la cuenta)`; sin eso (o sin dato), la línea es la de siempre, solo el total. El % del panel es entero, así que una corrida corta tiene ±1 punto de error. Sin lectura inicial (otra sesión, o borrada), imprime el resumen con `(sin lectura inicial)` y no anota fila. Si ninguna ventana tiene porcentaje, la línea impresa termina en el motivo entre paréntesis (el de la lectura final, p. ej. `(sin snapshot del panel)`, o el de la inicial, `(al empezar, sin snapshot del panel)`; sin motivo en ninguna, sin sufijo), que no va en la fila: `limites` guarda solo el resumen.

Una lectura es **«sin dato»** si no hay snapshot, si está roto o si tiene más de 10 minutos (el panel no corrió, o la sesión no tuvo respuesta todavía): al empezar sale `LÍMITES: s/d (<motivo>)`. Nunca se rellena con ceros: una ventana que falta en alguna de las dos lecturas sale `s/d` solo en esa ventana. Del snapshot viejo se guarda igual su %: si una de las dos lecturas lo es, el gasto sale con `≈+` (aproximado, porque ese snapshot puede no reflejar lo último), salvo que la ventana se haya reiniciado.

**Hora del snapshot:** la de cada lectura es su `t` menos su `edad`. Si el snapshot final no es posterior al inicio de la corrida y es viejo (p. ej., el mismo snapshot viejo en las dos lecturas), la corrida no se midió y las dos ventanas salen `s/d`. Si es fresco, vale: el panel no lo reescribió porque ninguna ventana subió un punto entero, y el gasto sale `+0 %`; salvo en la ventana cuyo `resetsAt` pasó al cerrar, que sale `s/d` (su % es de antes del reinicio).

**Reinicio de ventana:** la resta no vale para una ventana si el % bajó, si el snapshot final es posterior al `resetsAt` de la inicial o si el `resetsAt` cambió más de un minuto. En ese caso no se inventa un número negativo: si el reinicio cae dentro de la corrida y antes del snapshot final, sale la cota mínima, el % de la lectura final (tras el reinicio se gastó al menos eso), con `≥+`; si cayó antes de empezar, ese % puede ser gasto anterior a la corrida y sale `s/d`. Sin `resetsAt`, la cota mínima vale solo con la lectura inicial fresca.

Límites conocidos: cada lectura es el último snapshot, que puede no reflejar todavía hasta casi un punto ya gastado, y el mensaje final del cierre no entra. El % llega con a lo sumo un decimal (a veces entero): una corrida chica puede salir `+0 %` o `+1 %`.

### Qué no puede decir

1. **Retraso de hasta un punto.** El snapshot no se mueve solo con el hilo principal: según los tipos del motor, `session.measure` también llega cuando una ventana sube un punto entero, con los límites de la última respuesta de la API. Con el hilo principal parado y un solo subagente trabajando, sin otra sesión activa de la cuenta, `qcc-limites.json` sigue subiendo: lo gastado por los subagentes sí llega al snapshot mientras corren. Lo que no está escrito es si la API cuenta el % de los subagentes igual que el del hilo principal; eso no se pudo comprobar aparte. Lo que todavía no sumó un punto entero en el momento de la lectura queda fuera: hasta casi 1 punto por ventana.
2. **Por rol, no.** La fuente da un solo % por ventana para toda la cuenta: la sesión y sus subagentes van juntos. Para el reparto por rol están los tokens por rol de la fila (`roles`, sección 4).
3. **Opencode, no.** El % es solo de Claude: lo que gasta DeepSeek en `/impl-o:o` (frentes y roles en opencode) y en `/auditar-o:o` (los inspectores por área) no entra, y es justo el ahorro que se quiere ver. Sus tokens y su costo van en `roles.opencode`.

### La fila de `impl.jsonl`

`limites` es siempre el total de la cuenta (`"5h +7 % · sem ≥+1 %"`, con `≈+` si una lectura es de un snapshot viejo y `s/d` en la ventana sin dato o sin medir), el mismo texto que calcula `resumen`; la parte propia va solo en `parte` (`{ five_hour, seven_day }`), el % propio estimado por ventana cuando se cumple la condición de arriba (si no, no está en la fila), y la línea `LÍMITES:` impresa al cierre muestra la parte con el total entre paréntesis (`5h +3,3 % (de +28 % de la cuenta)`) en ese caso. La fila también lleva `edad: { inicio, fin }`, los segundos (con milésimas) del snapshot en cada lectura, para ver de dónde sale un `s/d` (falta la de una lectura sin snapshot o rota). La fila lleva siempre `cuenta`, la carpeta de configuración de la cuenta, que empareja sus corridas simultáneas en los registros compartidos, y suma `espera`, los minutos esperando `AskUserQuestion` (dentro de `minutos`), y `colgado`, los minutos de comandos que vencieron su timeout, cada uno solo cuando es mayor que 0 (con 0 no está en la fila, no es «sin dato»). Minutos activos = `minutos` − `espera`. El resto de la fila está en [FLUJOS.md](FLUJOS.md#impl).

## 4. Cómo medir qué rol consume más límite en tu cuenta

El % se mide por corrida, no por rol: la API da un solo porcentaje por ventana. Para atribuirlo:

1. **Junta corridas con dato:** corre varios `/impl-n:n` con el panel abierto (que haya respondido al menos una vez) y mira que `limites` no diga `s/d` en `impl.jsonl`.
2. **Compara con los tokens por rol** que trae cada fila (`roles`: sesión, explorador, asesor, trabajador, revisor y, en `/impl-o:o`, opencode): una corrida con más tokens nuevos de un rol que otra y más `5h +%` apunta a ese rol. Separa tokens nuevos (entrada, escritos y salida) de lectura de caché: según la estimación de terceros de arriba, la lectura pesaría mucho menos.
3. **Aísla un rol** cuando haga falta: dos corridas parecidas que solo difieran en un rol (por ejemplo, con más o menos exploradores) muestran la diferencia de % que pone ese rol.

En `auditar.jsonl`, `modo` separa las corridas de `/auditar-n:n` (`normal`) de las de `/auditar-o:o` (`opencode`): sobre el mismo repo y el mismo pedido, con `--todo` en `/auditar-o:o` para que no omita lo que no cambió, compara su `limites`, sus `hallazgos` y sus `minutos`, y los tokens de `roles.inspector` (Haiku) con los de `roles.opencode.roles.inspector` (DeepSeek).

Con pocas corridas y porcentajes enteros el ruido es grande: conviene mirar promedios de varias corridas y no una suelta.
