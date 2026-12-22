# QCC (Quorum Claude Code)

Herramientas personales para Claude Code, en plugins de un marketplace (`qcc`, en `.claude-plugin/marketplace.json`; se instalan con `claude plugin install <plugin>@qcc`). Los plugins y sus comandos tienen nombre corto, pero las carpetas conservan el largo. `commit` lleva `.claude-plugin/plugin.json`, `skills/`, `agents/`, `herramientas/` y `hooks/hooks.json`; `panel`, `.claude-plugin/plugin.json`, `hooks/`, `tests/` y `types/`; `panel-opencode`, extensión opcional de `panel`, `.claude-plugin/plugin.json`, `hooks/`, `tests/` y `types/`; la carpeta `qcc-flujos/` sirve a los cinco plugins con `source: ./qcc-flujos`, los tres impl y los dos auditar:

- **`panel`** (carpeta `qcc-panel/`): mod con un panel lateral que muestra el contexto de la sesión, los límites de uso, el esfuerzo y el consumo de tokens. Comando `/panel`. Ver [MODS.md](MODS.md).
- **`panel-opencode`** (carpeta `qcc-panel-opencode/`): extensión opcional del plugin `panel`; se instala con `claude plugin install panel-opencode@qcc` y se quita con `claude plugin uninstall panel-opencode@qcc`. Lee la base local de opencode en solo lectura, necesita un Node con `node:sqlite` y el panel 0.42.0 o posterior, y deja el resultado en su `$.state`; el panel lo lee y lo suma a «Consumo» (todo lo corrido en opencode, también a mano), «Esta sesión» (solo lo vinculado por `qcc-flujos`) y la pestaña «Agentes». La base de opencode es una sola para todas las cuentas de Claude. Ver [MODS.md](MODS.md).
- **`impl-n`, `impl-o` e `impl-d`** (carpeta `qcc-flujos/`, compartida): se instalan por separado y cada uno trae un modo. Su manifiesto es su entrada en `marketplace.json`, que lista su skill de `impl/modos/` y sus agentes de `impl/roles/` (nombres que Claude Code no escanea solo, para que cada plugin cargue únicamente lo suyo); los tres comparten `herramientas/` y `impl/opencode/`; la `version` es la misma en las cinco entradas. `/impl-n:n`, el flujo principal y el recomendado, sin plan ni aprobación y con el esfuerzo de `/effort`, y su modo opencode (`/impl-o:o`, experimental y más barato en Claude: la sesión no explora ni edita; en opencode explora y hace los frentes `deepseek-v4.1-flash` (build 1214), el único modelo de DeepSeek que usa, con un asesor Opus antes del primer frente, Opus de escalada y un revisor Opus al final) y su modo solo opencode (`/impl-d:d`, experimental: el flujo entero corre en el agente `impl` de opencode, en `deepseek-v4.1-flash`, también sus subagentes: edita `impl` si hay un solo frente y, con 2 o más, hasta 12 trabajadores a la vez; la sesión Haiku solo lo lanza y cierra; también corre desde opencode con `/impl`); las skills, su explorador, su asesor, su trabajador, su revisor, `corrida.mjs` (lo que la skill inyecta al empezar, el diff contra el estado inicial, el % de los límites que gastó y la fila de `registros/impl.jsonl`), `trabajar.mjs` (lo que `/impl-o:o`, `/impl-d:d` y `/auditar-o:o` corren en opencode) y `impl/opencode/` (la config de opencode de `/impl-d:d`), sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md#impl).
- **`auditar-n`** (carpeta `qcc-flujos/`, `source: ./qcc-flujos`): el flujo `/auditar-n:n`, que audita el repo o lo que se le pida sin editar nada. La sesión, en Opus, reparte el mapa del repo entre inspectores `auditar-n:qcc-inspector` (Haiku low, de solo lectura), que devuelven sospechas con `ruta:línea` y cómo demostrarlas; un verificador `auditar-n:qcc-verificador` (Opus high, de solo lectura) abre cada una y la marca CONFIRMADA, SIN CONFIRMAR o DESCARTADA, y une las repetidas. La sesión escribe el informe en `~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md`, fuera del repo, y la corrida anota su fila en `registros/auditar.jsonl`, aparte de `impl.jsonl`; `corrida.mjs --informe` imprime la ruta del informe. Sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md).
- **`auditar-o`** (carpeta `qcc-flujos/`, `source: ./qcc-flujos`): el flujo `/auditar-o:o`, la misma auditoría con la sesión en Sonnet high, que no lee el código ni juzga los hallazgos. Con `trabajar.mjs --rol inspector --lote`, inspectores `deepseek-v4.1-flash` en opencode devuelven las sospechas con `ruta:línea` y cómo demostrarlas, y un verificador `auditar-o:qcc-verificador` (Opus high, de solo lectura) abre cada una y la marca CONFIRMADA, SIN CONFIRMAR o DESCARTADA, y une las repetidas; su manifiesto lista solo ese agente. La sesión escribe el informe en `~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md`, fuera del repo, y la corrida anota su fila en `registros/auditar.jsonl`; manda el código del repo a OpenCode Go. Sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md).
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
.claude-plugin/marketplace.json   marketplace «qcc» con los plugins y la extensión panel-opencode (panel, panel-opencode, commit, impl-n, impl-o, impl-d, auditar-n, auditar-o)
qcc-flujos/                       plugins impl-n, impl-o, impl-d, auditar-n y auditar-o (su manifiesto es su entrada en marketplace.json)
  herramientas/                   corrida.mjs (--inicio: límites, base, mapa, verificación, reglas y memoria, con verificar.mjs, y guarda cuenta; --arbol y --diff; --informe: imprime la ruta del informe de /auditar; --fin: % de 5 h y semanal y la fila de impl.jsonl o auditar.jsonl según el flujo, con cuenta, parte, espera y colgado, repartido con costosDeCuenta y partesDe, con compartido.mjs y espera.mjs), trabajar.mjs (lo de /impl-o:o y /auditar-o:o en opencode: corre frentes, exploradores e inspectores, uno o en lote a la vez, les copia el pedido de la corrida, imprime el árbol antes de una corrección, marca lo que editaron fuera de su frente o corrieron de más y deja su estado para --fin; --entrada <ruta>, la entrada desde un archivo en vez de stdin; con --impl, lanza el flujo entero de /impl-d:d en el agente impl en un proceso aparte, --impl-correr, que sigue vivo entre un Bash y otro, y lo espera hasta 9 min, como --esperar; al terminar lee de opencode lo que gastaron y corrieron sus subagentes y lo que editaron sus trabajadores), opencode.json, opencode.lectura.json y opencode.cierre.json (los permisos y el tope de pasos de frentes, los de exploradores e inspectores, los del cierre de un frente o un rol cortado y los esfuerzos de razonamiento de flash), verificar.mjs (deduce VERIFICAR de package.json; lo usa verificacionDe en --inicio), compartido.mjs (parte y costo por transcript para repartir el % de límites entre corridas simultáneas) y espera.mjs (minutos de espera de AskUserQuestion y de comandos colgados), cada uno con su test, los de corrida.mjs y trabajar.mjs y trabajar.humo.mjs (la prueba de humo de /impl-o:o, con opencode de verdad)
  impl/                           los tres plugins impl (impl-n, impl-o e impl-d)
    modos/n/SKILL.md              /impl-n:n, el modo normal
    modos/o/SKILL.md              /impl-o:o, el modo opencode, con su propio flujo: la sesión en Sonnet high no explora ni edita; con trabajar.mjs, flash explora y hace cada frente; un asesor Opus high revisa el enfoque antes del primer frente y cierra un revisor Opus high
    modos/d/SKILL.md              /impl-d:d, el modo solo opencode: la sesión en Haiku low corre trabajar.mjs --impl (y --esperar mientras siga) en primer plano y cierra con su bloque, el diff y la fila de impl.jsonl
    roles/qcc-explorador.md       explorador Haiku low de /impl-n:n; su cuerpo es también el prompt del explorador flash de /impl-o:o, y el archivo entero el del subagente de /impl-d:d
    roles/qcc-asesor.md           asesor Opus high de /impl: revisa el enfoque antes de editar (en /impl-o:o, antes del primer frente); el archivo entero es el prompt del subagente de /impl-d:d
    roles/qcc-trabajador.md       trabajador Opus medium de respaldo de /impl-o:o: implementa un frente y sus correcciones; su cuerpo es también el mensaje de flash, y el archivo entero el prompt de los subagentes qcc-trabajador y qcc-trabajador-max de /impl-d:d
    roles/qcc-revisor.md          revisor Opus de /impl: en /impl-n:n, high, o xhigh si la sesión va en high o xhigh y max si va en max; high en /impl-o:o; el archivo entero es el prompt del subagente de /impl-d:d
    opencode/                     config de opencode de /impl-d:d (OPENCODE_CONFIG_DIR): opencode.json (permisos, esfuerzos de deepseek-v4.1-flash, el agente impl y los subagentes qcc-explorador, qcc-asesor, qcc-trabajador, qcc-trabajador-max y qcc-revisor), impl.md (el prompt de impl) y commands/impl.md (el comando /impl de opencode)
  auditar/                        los dos plugins auditar (auditar-n y auditar-o)
    modos/n/SKILL.md              /auditar-n:n, la auditoría sin editar: inspectores Haiku low por área del mapa y un verificador Opus high; el informe va a ~/.claude/flujos/auditorias/<proyecto>/<AAAA-MM-DD_HHMM>_<sesión>.md y la fila a registros/auditar.jsonl
    modos/o/SKILL.md              /auditar-o:o, la misma auditoría con la sesión en Sonnet high, que no lee el código: con trabajar.mjs --rol inspector --lote, flash en opencode busca las sospechas y un verificador Opus high las juzga; el código sale a OpenCode Go
    roles/qcc-inspector.md        inspector de /auditar-n:n (Haiku low) y de /auditar-o:o en opencode (flash), de solo lectura: sospechas con ruta:línea, tipo (bug, seguridad, riesgo, test faltante, rendimiento, velocidad, UX, sobrante) y cómo demostrarlas; su cuerpo es también el prompt del inspector de trabajar.mjs --rol inspector
    roles/qcc-verificador.md      verificador Opus high de /auditar-n:n y /auditar-o:o, de solo lectura: abre cada sospecha y la marca CONFIRMADA, SIN CONFIRMAR o DESCARTADA, y de cada confirmada da el problema, el arreglo mínimo y qué pasa si no se arregla
qcc-commit/                       plugin commit
  .claude-plugin/plugin.json      manifiesto
  hooks/hooks.json                solo-git.mjs en PreToolUse (Bash, PowerShell)
  skills/commit/SKILL.md          /commit, en un fork del agente (context: fork)
  agents/qcc-generador-commit.md  agente Haiku high de /commit: agrupa los cambios y pasa su respuesta a commitear.mjs
  herramientas/                   solo-git.mjs (git de lectura y la llamada del agente a commitear.mjs; reposAnidados, que commitear.mjs importa, define qué es un repo anidado: una carpeta con su propio .git, ignorada o dentro de una ignorada; esPrincipal y esNombreSecreto, que también importa), commitear.mjs (hace los commits y el push de /commit con la respuesta del agente y anota la corrida en registros/commit.jsonl; --anidados lista o recorre los repos anidados con cambios y --repo commitea en uno) y sus tests
qcc-panel/                        plugin panel
  .claude-plugin/plugin.json      manifiesto (nombre, versión, types)
  hooks/hooks.json                { "modules": ["./register.tsx"] }
  hooks/register.tsx              hooks, estado (atoms) y dibujo del panel
  hooks/consumo.ts                puro: registro de tokens por hora, tramos por periodo, archivo mensual y resumen por modelo·esfuerzo
  hooks/formato.ts                puro: barras, columnas, cifras, tiempos, desglose del contexto
  hooks/evolucion.ts              puro: la evolución en el tiempo (columnas `▁…█` y eje de cada tramo, el máximo y el tramo actual)
  hooks/graficos.ts               puro: la cabecera del periodo (con su comparación con el periodo anterior), la composición por origen y por tipo de token y `origenes`
  hooks/carpeta.ts                puro: validar la ruta y elegir el comando que abre la carpeta
  hooks/limites.ts                puro: el snapshot de límites (qcc-limites.json) que lee /impl
  hooks/agentes.ts                puro: anotar los subagentes y los archivos tocados de la pestaña Agentes
  hooks/cache.ts                  puro: la cuenta regresiva del caché del prompt y su % de aciertos; los avisos de contexto
  types/index.d.ts                tipos y contrato de $.state (PluginState['panel'])
  tests/panel.test.tsx            tests del panel (motor simulado)
  tests/consumo.test.tsx          tests de la lógica pura de consumo
  tests/formato.test.tsx          tests de las barras, columnas y cifras
  tests/evolucion.test.tsx        tests de la evolución en el tiempo
  tests/graficos.test.tsx         tests de la cabecera del periodo, la composición y `origenes`
  tests/panel-consumo.test.tsx    tests de la pestaña Consumo del panel
  tests/opencode-consumo.test.tsx tests del consumo con los datos de panel-opencode
  tests/opencode-agentes.test.tsx tests de los agentes de opencode en el panel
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
```

Los ocho comandos tienen que terminar sin errores antes de dar algo por hecho. Qué no prueban los tests del panel está en [MODS.md](MODS.md#verificar).

`node --test qcc-flujos/herramientas/trabajar.humo.mjs` prueba `/impl-o:o` con opencode y flash de verdad: gasta tokens y necesita red, así que no es uno de los ocho y se corre aparte. Sin opencode o sin el modelo, se salta.

## Convenciones

- Código, comentarios, nombres y textos de UI en **español** (`medida`, `releerConsumo`, «sin respuestas anotadas todavía»). Los términos técnicos y los niveles de esfuerzo quedan en inglés.
- Estilo: sin punto y coma, comillas simples y JSDoc breve en español. La línea en blanco antes de `return` rige solo en `qcc-panel/`; `qcc-flujos/` y `qcc-commit/` no la usan.
- Las del panel (atoms, hotkeys, versión) están en [MODS.md](MODS.md#convenciones-del-panel).
- Documentación: describe cómo funciona el sistema ahora. Se reescribe la parte que cambió y se borra lo que dejó de ser cierto, sin «antes…/ahora…», «se cambió», fechas, versiones ni historial (eso lo guarda git), y solo con lo que un lector necesita para usar o mantener el sistema. Si un cambio no altera nada documentado, la documentación no se toca.

## Flujo con /impl

`.claude/qcc-implementador.json` define la verificación de `/impl` (validate marketplace → validate → validate panel-opencode → test → test panel-opencode → test qcc-commit → test impl → test panel-opencode node). Las reglas propias del repo (cómo buscar, motivos de rechazo) están en `.claude/qcc-implementador/`, un archivo por rol, y mandan junto con este archivo. `corrida.mjs` lee `.claude/implementador.json` y `.claude/implementador/` si `.claude/qcc-implementador*` no existe. Para cambios de documentación o pequeños, conviene trabajar directo en vez de usar el flujo completo.

**Reglas nuevas para `/impl`:** antes de sumar una regla a una skill o a un agente por un incidente, mira en `~/.claude/flujos/registros/impl.jsonl` y en los transcripts de sus corridas si la regla vigente sobre lo mismo se cumple; si no se cumple, se corrige esa en vez de sumar otra. La medida que justifica la regla va en el mensaje del commit, no en la documentación. Una regla que el historial muestra sin efecto (nunca se dispara o no cambia el resultado) se borra.
