# QCC (Quorum Claude Code)

Herramientas personales para Claude Code, en plugins de un marketplace (`qcc`, en `.claude-plugin/marketplace.json`; se instalan con `claude plugin install <plugin>@qcc`). Los plugins y sus comandos tienen nombre corto, pero las carpetas conservan el largo. `commit` lleva `.claude-plugin/plugin.json`, `skills/`, `agents/`, `herramientas/` y `hooks/hooks.json`; `panel`, `.claude-plugin/plugin.json`, `hooks/`, `tests/` y `types/`; `panel-opencode`, extensión opcional de `panel`, `.claude-plugin/plugin.json`, `hooks/`, `tests/` y `types/`; la carpeta `qcc-flujos/` sirve a los cuatro plugins con `source: ./qcc-flujos`, los dos impl y los dos auditar:

- **`panel`** (carpeta `qcc-panel/`): mod con un panel lateral que muestra el contexto de la sesión, los límites de uso, el esfuerzo, el consumo de tokens y la vista de flujos. Comando `/panel`. Ver [MODS.md](MODS.md).
- **`panel-opencode`** (carpeta `qcc-panel-opencode/`): extensión opcional del plugin `panel`; se instala con `claude plugin install panel-opencode@qcc` y se quita con `claude plugin uninstall panel-opencode@qcc`. Lee la base local de opencode en solo lectura, necesita Node 22.13 o posterior (en la rama 23, 23.5 o posterior) y el panel 0.42.0 o posterior, y deja el resultado en su `$.state`; el panel lo lee y lo suma a «Consumo» (todo lo corrido en opencode, también a mano), «Esta sesión» (solo lo vinculado por `qcc-flujos`) y la pestaña «Agentes». La base de opencode es una sola para todas las cuentas de Claude. Ver [MODS.md](MODS.md).
- **`impl-n` e `impl-o`** (carpeta `qcc-flujos/`, compartida): se instalan por separado y cada uno trae un modo. Su manifiesto es su entrada en `marketplace.json`, que lista su skill de `impl/modos/` y sus agentes de `impl/roles/` (nombres que Claude Code no escanea solo, para que cada plugin cargue únicamente lo suyo); los dos comparten `herramientas/`; la `version` es la misma en las cuatro entradas de `qcc-flujos/`. `/impl-n:n`, el flujo principal y el recomendado, sin plan ni aprobación y con el esfuerzo de `/effort`, y su modo opencode (`/impl-o:o`, experimental y más barato en Claude: la sesión no explora ni edita; en opencode explora y hace los frentes `deepseek-v4.1-flash` (build 1214), el único modelo de DeepSeek que usa, con un asesor Opus antes del primer frente, Opus de escalada y un revisor Opus al final); las skills, su explorador, su asesor, su trabajador, su revisor, `corrida.mjs` (lo que la skill inyecta al empezar, el diff contra el estado inicial, el % de los límites que gastó y la fila de `registros/impl.jsonl`) y `trabajar.mjs` (lo que `/impl-o:o` corre en opencode), sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md#impl).
- **`auditar-n`** (carpeta `qcc-flujos/`, `source: ./qcc-flujos`): el flujo `/auditar-n:n`, que audita el repo o lo que se le pida sin editar nada. La sesión, en Opus, reparte el mapa del repo entre inspectores `auditar-n:qcc-inspector` (Haiku medium, de solo lectura) y, con dos áreas o más, suma un `auditar-n:qcc-inspector-flujos` (Opus medium, de solo lectura) que sigue los flujos críticos entre archivos; devuelven sospechas con `ruta:línea` y cómo demostrarlas; un verificador `auditar-n:qcc-verificador` (Opus high, de solo lectura) abre cada una y la marca CONFIRMADA, SIN CONFIRMAR o DESCARTADA, y une las repetidas. El informe queda en `~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md`, fuera del repo, y la corrida anota su fila en `registros/auditar.jsonl`, aparte de `impl.jsonl`; `corrida.mjs` da las líneas de cada archivo para el reparto (`--archivos`), junta las sospechas para el verificador (`--sospechas`), escribe el informe con su respuesta y guarda sus descartes (`--informe --areas`) y da los de auditorías anteriores que siguen valiendo (`--inicio --descartes`). Sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md).
- **`auditar-o`** (carpeta `qcc-flujos/`, `source: ./qcc-flujos`): `/auditar-o:o`, `/auditar-n:n` con los inspectores por área en opencode (`deepseek-v4.1-flash` en high, de solo lectura), para gastar menos de Claude: audita solo lo que cambió desde la última auditoría del mismo pedido (`corrida.mjs --cambios`, con lo mirado en `auditorias/<proyecto>/vistos.jsonl`; `--todo`, entero), sin documentos, estilos ni especificaciones si el pedido no los nombra, en áreas de ~1.000 líneas sin máximo de áreas y hasta 8 sospechas en cada una. `trabajar.mjs --cola` los corre en un proceso aparte, 12 a la vez (hasta 24 con `--a-la-vez`), y la sesión lo espera con `--cola --esperar`. El inspector de flujos y el verificador son los mismos agentes, registrados como `auditar-o:qcc-inspector-flujos` y `auditar-o:qcc-verificador`. Su fila de `registros/auditar.jsonl` lleva `modo: "opencode"` y los tokens de DeepSeek en `roles.opencode`. Manda el código del repo a OpenCode Go. Ver [FLUJOS.md](FLUJOS.md#auditar).
- **`commit`** (carpeta `qcc-commit/`): el flujo `/commit`, con su agente, su guardia `solo-git` y `commitear.mjs`, que hace los commits y el push con la respuesta del agente y anota cada corrida en `registros/commit.jsonl`; con `--anidados`, commitea además en cada repo git anidado con cambios (una carpeta con su propio `.git`, ignorada o dentro de una ignorada), y la guardia admite `git -C` de lectura solo a repos anidados, con o sin cambios. Ver [FLUJOS.md](FLUJOS.md).

Los flujos corren como plugins: sus herramientas se llaman con `${CLAUDE_PLUGIN_ROOT}/herramientas/…`, y la guardia de `commit` va en su `hooks/hooks.json` y decide por el `agent_type` del evento (`commit:qcc-generador-commit`), porque los agentes de un plugin ignoran `hooks:` en su frontmatter. Los `subagent_type` llevan el prefijo del plugin (`impl-n:`, `impl-o:`, `auditar-n:`, `auditar-o:`, `commit:`); los agentes conservan su nombre `qcc-…`. Los registros de los flujos (`impl.jsonl`, `auditar.jsonl`, `commit.jsonl`) y el vínculo entre sesiones de Claude y de opencode (`opencode-sesiones.jsonl`, que escribe `trabajar.mjs`) están en `~/.claude/flujos/registros`, compartidos entre cuentas. Los plugins se leen desde este repo.

[README.md](README.md) es la entrada al repo: requisitos, instalación, cómo se usa cada plugin, con sus diagramas, y enlaces a todo.

## Estructura

```
README.md                         entrada al repo: instalación, uso de cada plugin e índice
LICENSE                           licencia MIT
docs/img/                         imágenes SVG del README: mapa, panel, panel-pestanas, flujos (/impl), auditar, commit y limites
AGENTS.md                         reglas generales (este archivo)
MODS.md                           documentación del mod panel (carpeta qcc-panel)
FLUJOS.md                         documentación de los flujos
LIMITES.md                        límites de uso (5 h y semanal) y el % que /impl anota por corrida
.claude/qcc-implementador.json    pasos de verificación de /impl
.claude/qcc-implementador/        reglas de /impl para este repo (un archivo por rol)
.claude-plugin/marketplace.json   marketplace «qcc» con los plugins y la extensión panel-opencode (panel, panel-opencode, commit, impl-n, impl-o, auditar-n, auditar-o)
qcc-flujos/                       plugins impl-n, impl-o, auditar-n y auditar-o (su manifiesto es su entrada en marketplace.json)
  herramientas/                   corrida.mjs (--inicio: límites, base, mapa, verificación, reglas y memoria, con verificar.mjs, y guarda cuenta; con --descartes, además los descartes previos de /auditar; --arbol y --diff; --cambios: el mapa de lo que /auditar-o:o no ha mirado, que --fin anota en vistos.jsonl; --archivos: las líneas de cada archivo; --sospechas: junta las de los inspectores de /auditar, de Claude y de opencode; --informe: imprime la ruta de su informe y, con --areas, lo escribe y guarda sus descartes; --fin: % de 5 h y semanal y la fila de impl.jsonl o auditar.jsonl según el flujo, con cuenta, parte, espera, colgado y los modelos de cada rol, repartido con costosDeCuenta y partesDe, con compartido.mjs y espera.mjs), trabajar.mjs (lo de /impl-o:o y /auditar-o:o en opencode: corre frentes y exploradores, uno o en lote a la vez, y los inspectores en una cola, --cola y --cola --esperar, les copia el pedido de la corrida, imprime el árbol antes de una corrección, marca lo que editaron fuera de su frente o corrieron de más y deja su estado para --fin; --entrada <ruta>, la entrada desde un archivo en vez de stdin), opencode.json, opencode.lectura.json y opencode.cierre.json (los permisos y el tope de pasos de frentes, los de exploradores e inspectores, los del cierre de un frente o un rol cortado y los esfuerzos de razonamiento de flash), verificar.mjs (deduce VERIFICAR de package.json; lo usa verificacionDe en --inicio), compartido.mjs (parte y costo por transcript para repartir el % de límites entre corridas simultáneas) y espera.mjs (minutos de espera de AskUserQuestion y de comandos colgados), cada uno con su test, los de corrida.mjs (repartidos en corrida-*.test.mjs para que corran en paralelo, con sus funciones comunes en corrida.comun.mjs) y trabajar.mjs (los de la cola, en trabajar-cola.test.mjs) y trabajar.humo.mjs (la prueba de humo de /impl-o:o y de los inspectores de /auditar-o:o, con opencode de verdad)
  impl/                           los dos plugins impl (impl-n e impl-o)
    modos/n/SKILL.md              /impl-n:n, el modo normal
    modos/o/SKILL.md              /impl-o:o, el modo opencode, con su propio flujo: la sesión en Sonnet high no explora ni edita; con trabajar.mjs, flash explora y hace cada frente; un asesor Opus high revisa el enfoque antes del primer frente y cierra un revisor Opus high
    roles/qcc-explorador.md       explorador Haiku low de /impl-n:n; su cuerpo es también el prompt del explorador flash de /impl-o:o
    roles/qcc-asesor.md           asesor Opus high de /impl: revisa el enfoque antes de editar (en /impl-o:o, antes del primer frente)
    roles/qcc-trabajador.md       trabajador Opus medium de respaldo de /impl-o:o: implementa un frente y sus correcciones; su cuerpo es también el mensaje de flash
    roles/qcc-revisor.md          revisor Opus high de /impl: revisa el cambio contra el pedido literal
  auditar/                        los dos plugins auditar (auditar-n y auditar-o)
    modos/n/SKILL.md              /auditar-n:n, la auditoría sin editar: inspectores Haiku medium por área del mapa, uno Opus medium de flujos críticos y un verificador Opus high; el informe va a ~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md y la fila a registros/auditar.jsonl
    modos/o/SKILL.md              /auditar-o:o, la misma auditoría con los inspectores por área en opencode (flash high, por trabajar.mjs --cola)
    roles/qcc-inspector.md        inspector Haiku medium de /auditar-n:n, de solo lectura: hasta 8 sospechas de su área, ya filtradas, con ruta:línea, tipo (bug, seguridad, riesgo, test faltante, rendimiento, velocidad, UX, sobrante) y cómo demostrarlas; su cuerpo es también el prompt del inspector flash de /auditar-o:o
    roles/qcc-inspector-flujos.md inspector Opus medium de /auditar, de solo lectura: sigue hasta 5 flujos críticos de un archivo a otro y da hasta 8 sospechas con la misma forma
    roles/qcc-verificador.md      verificador Opus high de /auditar, de solo lectura: abre cada sospecha y la marca CONFIRMADA, SIN CONFIRMAR o DESCARTADA, y de cada confirmada da el problema, el arreglo mínimo y qué pasa si no se arregla
qcc-commit/                       plugin commit
  .claude-plugin/plugin.json      manifiesto
  hooks/hooks.json                solo-git.mjs en PreToolUse (Bash, PowerShell)
  skills/commit/SKILL.md          /commit, en un fork del agente (context: fork)
  agents/qcc-generador-commit.md  agente Haiku high de /commit: agrupa los cambios y pasa su respuesta a commitear.mjs
  herramientas/                   solo-git.mjs (git de lectura y la llamada del agente a commitear.mjs; reposAnidados, que commitear.mjs importa, define qué es un repo anidado: una carpeta con su propio .git, ignorada o dentro de una ignorada; esPrincipal y esNombreSecreto, que también importa), commitear.mjs (hace los commits y el push de /commit con la respuesta del agente y anota la corrida en registros/commit.jsonl; --anidados lista o recorre los repos anidados con cambios y --repo commitea en uno) y sus tests, repartidos en varios archivos para que corran en paralelo: los de commitear.mjs, en commitear.test.mjs y commitear-*.test.mjs, con sus funciones comunes en commitear.comun.mjs, y los de la guardia, en solo-git.test.mjs y solo-git-hook*.test.mjs, con las suyas en solo-git.comun.mjs
qcc-panel/                        plugin panel
  .claude-plugin/plugin.json      manifiesto (nombre, versión, types)
  hooks/hooks.json                { "modules": ["./register.tsx"] }
  hooks/register.tsx              hooks, estado (atoms), clics y armado de las pestañas
  hooks/store.ts                  anota el consumo y los metadatos en $.store y archiva lo viejo; con $ y sin atoms
  hooks/recuperacion.ts           corre /panel recuperar; con $ y sin atoms
  hooks/marco.tsx                 dibujo: la vista en línea, la cabecera, los botones de pestañas y periodos y los límites
  hooks/pestana-inicio.tsx        dibujo de la pestaña Inicio
  hooks/pestana-consumo.tsx       dibujo de la pestaña Consumo
  hooks/pestanas.tsx              dibujo de las pestañas Agentes y Flujos
  hooks/piezas.tsx                dibujo: las barras, tarjetas y leyenda que comparten las pestañas
  hooks/consumo.ts                puro: registro de tokens por hora, tramos por periodo, archivo mensual y resumen por modelo·esfuerzo
  hooks/formato.ts                puro: barras, columnas, cifras, tiempos, desglose del contexto
  hooks/evolucion.ts              puro: la evolución en el tiempo (columnas `▁…█` y eje de cada tramo, el máximo y el tramo actual)
  hooks/graficos.ts               puro: la cabecera del periodo (con su comparación con el periodo anterior), la composición por origen y por tipo de token y `origenes`
  hooks/carpeta.ts                puro: validar la ruta y elegir el comando que abre la carpeta
  hooks/limites.ts                puro: el snapshot de límites (qcc-limites.json) que lee /impl
  hooks/agentes.ts                puro: anotar los subagentes y los archivos tocados de la pestaña Agentes
  hooks/cache.ts                  puro: la cuenta regresiva del caché del prompt y su % de aciertos; los avisos de contexto
  hooks/historial.ts              puro: metadatos por sesión (cuenta, proyecto, respuestas y límites)
  hooks/recuperar.ts              puro: el script que lee los transcripts para /panel recuperar
  hooks/flujos.ts                 puro: el script y el resumen de los registros de los flujos
  types/index.d.ts                tipos y contrato de $.state (PluginState['panel'])
  tests/comun.tsx                 ayudas comunes de los tests: el motor simulado y sus datos
  tests/comun-opencode.tsx        ayudas de los tests de opencode en el panel
  tests/panel.test.tsx            tests del panel entero (motor simulado)
  tests/panel-*.test.tsx          tests del panel por tema: actividad, caché, cierre de sesión, comando, consumo, contexto, agentes de opencode, Precisar y tramos
  tests/limites.test.tsx          tests de los límites y de su snapshot
  tests/carpeta.test.tsx          tests de /panel carpeta
  tests/registro.test.tsx         tests del registro de tokens y sus tramos
  tests/actividad.test.tsx        tests de la actividad de cada fila
  tests/agentes.test.tsx          tests de los subagentes y los archivos tocados
  tests/cache.test.tsx            tests del caché del prompt y los avisos de contexto
  tests/consumo.test.tsx          tests de los tramos y el resumen del consumo
  tests/formato*.test.tsx         tests de las barras, columnas y cifras
  tests/evolucion.test.tsx        tests de la evolución en el tiempo
  tests/graficos.test.tsx         tests de la cabecera del periodo, la composición y `origenes`
  tests/opencode-consumo.test.tsx tests del consumo con los datos de panel-opencode
  tests/opencode-agentes.test.tsx tests de la lógica pura de los agentes de opencode
  tests/historial.test.tsx        tests de los metadatos por sesión
  tests/recuperar.test.tsx        tests de la recuperación de los transcripts
  tests/flujos.test.tsx           tests del resumen de los flujos
  tests/codigo.test.mjs           tests en node de los scripts de recuperar.ts y flujos.ts
qcc-panel-opencode/               extensión panel-opencode del plugin panel
  .claude-plugin/plugin.json      manifiesto
  hooks/hooks.json                { "modules": ["./register.tsx"] }
  hooks/register.tsx              motor: lee la base local de opencode en segundo plano y deja los datos en su $.state
  hooks/opencode.ts               puro: comando de lectura de la base, nombres de modelo y esfuerzo, rutas y validación de la salida
  types/index.d.ts                contrato de $.state del plugin (PluginState['panel-opencode'])
  tests/panel-opencode.test.tsx   tests de la extensión
  tests/opencode.test.mjs         tests de los nombres, las rutas, el comando y la validación
  tests/comando.test.mjs          tests de la lectura real de la base con node:sqlite
```

## Verificar

```
claude plugin validate .
claude plugin validate qcc-panel
claude plugin validate qcc-panel-opencode
claude plugin test qcc-panel
claude plugin test qcc-panel-opencode
node --test "qcc-commit/herramientas/*.test.mjs"
node --test "qcc-flujos/herramientas/*.test.mjs"
node --test "qcc-panel-opencode/tests/*.test.mjs"
node --test "qcc-panel/tests/*.test.mjs"
```

Los nueve comandos tienen que terminar sin errores antes de dar algo por hecho. Qué no prueban los tests del panel está en [MODS.md](MODS.md#verificar).

`node --test qcc-flujos/herramientas/trabajar.humo.mjs` prueba `/impl-o:o` y un inspector de `/auditar-o:o` con opencode y flash de verdad: gasta tokens y necesita red, así que no es uno de los nueve y se corre aparte. Sin opencode o sin el modelo, se salta.

## Convenciones

- Código, comentarios, nombres y textos de UI en **español** (`medida`, `releerConsumo`, «sin respuestas anotadas todavía»). Los términos técnicos y los niveles de esfuerzo quedan en inglés.
- Estilo: sin punto y coma, comillas simples y JSDoc breve en español. La línea en blanco antes de `return` rige solo en `qcc-panel/`; `qcc-flujos/` y `qcc-commit/` no la usan.
- Las del panel (atoms, hotkeys, versión) están en [MODS.md](MODS.md#convenciones-del-panel).
- Documentación: describe cómo funciona el sistema ahora. Se reescribe la parte que cambió y se borra lo que dejó de ser cierto, sin «antes…/ahora…», «se cambió», fechas, versiones ni historial (eso lo guarda git), y solo con lo que un lector necesita para usar o mantener el sistema. Si un cambio no altera nada documentado, la documentación no se toca.

## Flujo con /impl

`.claude/qcc-implementador.json` define la verificación de `/impl` (validate marketplace → validate → validate panel-opencode → test → test panel-opencode → test qcc-commit → test impl → test panel-opencode node → test panel node). Las reglas propias del repo (cómo buscar, motivos de rechazo) están en `.claude/qcc-implementador/`, un archivo por rol, y mandan junto con este archivo. `corrida.mjs` lee `.claude/implementador.json` y `.claude/implementador/` si `.claude/qcc-implementador*` no existe. Para cambios de documentación o pequeños, conviene trabajar directo en vez de usar el flujo completo.

**Reglas nuevas para `/impl`:** antes de sumar una regla a una skill o a un agente por un incidente, mira en `~/.claude/flujos/registros/impl.jsonl` y en los transcripts de sus corridas si la regla vigente sobre lo mismo se cumple; si no se cumple, se corrige esa en vez de sumar otra. La medida que justifica la regla va en el mensaje del commit, no en la documentación. Una regla que el historial muestra sin efecto (nunca se dispara o no cambia el resultado) se borra.
