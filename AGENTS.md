# QCC (Quorum Claude Code)

Herramientas personales para Claude Code, en tres plugins de un marketplace (`qcc`, en `.claude-plugin/marketplace.json`; se instalan con `claude plugin install <plugin>@qcc`). Los plugins y sus comandos tienen nombre corto, pero las carpetas conservan el largo. Cada plugin lleva `.claude-plugin/plugin.json`, `skills/`, `agents/`, `herramientas/` y, salvo `impl-d`, `hooks/hooks.json`:

- **`panel`** (carpeta `qcc-panel/`): mod con un panel lateral que muestra el contexto de la sesión, los límites de uso, el esfuerzo y el consumo de tokens. Comando `/panel`. Ver [MODS.md](MODS.md).
- **`impl-d`** (carpeta `qcc-impl-directo/`): `/impl-d:n`, el flujo principal y el recomendado, sin plan ni aprobación y con el esfuerzo de `/effort`, con su modo que delega (`/impl-d:p`, experimental: la sesión no edita, deriva frentes parejos a trabajadores a la vez y revisa cada uno al terminar); las skills, su explorador, su asesor, su trabajador, su revisor, `corrida.mjs` (lo que la skill inyecta al empezar, el diff contra el estado inicial, el % de los límites que gastó y la fila de `registros/impl-d.jsonl`), sin hooks ni guardia. Ver [FLUJOS.md](FLUJOS.md#impl-d).
- **`commit`** (carpeta `qcc-commit/`): el flujo `/commit`, con su agente, su guardia `solo-git` y `commitear.mjs`, que hace los commits y el push con la respuesta del agente y anota cada corrida en `registros/commit.jsonl`. Ver [FLUJOS.md](FLUJOS.md).

Los flujos corren como plugins: sus herramientas se llaman con `${CLAUDE_PLUGIN_ROOT}/herramientas/…`, y la guardia de `commit` va en su `hooks/hooks.json` y decide por el `agent_type` del evento (`commit:qcc-generador-commit`), porque los agentes de un plugin ignoran `hooks:` en su frontmatter. Los `subagent_type` llevan el prefijo del plugin (`impl-d:`, `commit:`); los agentes conservan su nombre `qcc-…`. Los registros de los flujos (`impl-d.jsonl`, `commit.jsonl`) están en `~/.claude/flujos/registros`, compartidos entre cuentas. Los plugins se leen desde este repo.

[README.md](README.md) es la entrada al repo: resume la instalación y enlaza a todo.

## Estructura

```
README.md                         entrada al repo e índice
LICENSE                           licencia MIT
docs/img/                         imágenes SVG del README (panel, flujos y /commit)
AGENTS.md                         reglas generales (este archivo)
MODS.md                           documentación del mod panel (carpeta qcc-panel)
FLUJOS.md                         documentación de los flujos
LIMITES.md                        límites de uso (5 h y semanal) y el % que /impl-d anota por corrida
PENDIENTES.md                     lo que queda abierto, una línea por ítem (local: está en .gitignore)
.claude/qcc-implementador.json    pasos de verificación de /impl-d
.claude/qcc-implementador/        reglas de /impl-d para este repo (un archivo por rol)
.claude-plugin/marketplace.json   marketplace «qcc» con los tres plugins (panel, impl-d, commit)
qcc-impl-directo/                 plugin impl-d
  .claude-plugin/plugin.json      manifiesto
  skills/n/SKILL.md               /impl-d:n, el modo normal
  skills/p/SKILL.md               /impl-d:p, el modo que delega: sigue skills/n/SKILL.md, pero la implementación y las correcciones van a trabajadores, con una revisión por frente y una de integración
  agents/qcc-explorador-directo.md  explorador Haiku low de /impl-d
  agents/qcc-asesor-directo.md    asesor Opus high de /impl-d: revisa el enfoque antes de editar
  agents/qcc-trabajador-directo.md  trabajador Opus de /impl-d:p, con el esfuerzo de la sesión: implementa un frente y sus correcciones
  agents/qcc-revisor-directo.md   revisor Opus de /impl-d, un nivel arriba de la sesión (high como mínimo); en /impl-d:p, de un frente o de la integración
  herramientas/                   corrida.mjs (--inicio: límites, base, mapa, verificación, reglas y memoria; --arbol y --diff; --fin: % de 5 h y semanal y la fila de impl-d.jsonl) y su test
qcc-commit/                       plugin commit
  .claude-plugin/plugin.json      manifiesto
  hooks/hooks.json                solo-git.mjs en PreToolUse (Bash, PowerShell)
  skills/commit/SKILL.md          /commit, en un fork del agente (context: fork)
  agents/qcc-generador-commit.md  agente Haiku high de /commit: agrupa los cambios y pasa su respuesta a commitear.mjs
  herramientas/                   solo-git.mjs (git de lectura y la llamada del agente a commitear.mjs), commitear.mjs (hace los commits y el push de /commit con la respuesta del agente y anota la corrida en registros/commit.jsonl) y sus tests
qcc-panel/                        plugin panel
  .claude-plugin/plugin.json      manifiesto (nombre, versión, types)
  hooks/hooks.json                { "modules": ["./register.tsx"] }
  hooks/register.tsx              hooks, estado (atoms) y dibujo del panel
  hooks/semana.ts                 puro: registro de tokens por hora, resumen por modelo·esfuerzo
  hooks/formato.ts                puro: barras, cifras, tiempos, desglose del contexto
  hooks/carpeta.ts                puro: validar la ruta y elegir el comando que abre la carpeta
  hooks/flujo.ts                  puro: qué flujo corre y en qué paso, a partir de los eventos
  hooks/historial.ts              puro: leer flujos.jsonl y armar las líneas del historial; el snapshot de límites (qcc-limites.json) que lee /impl-d
  hooks/freno.ts                  puro: decidir si un envío se frena una vez con un aviso
  hooks/agentes.ts                puro: anotar los subagentes y los archivos tocados de la pestaña Agentes
  hooks/cache.ts                  puro: la cuenta regresiva del caché del prompt y su % de aciertos; los avisos de contexto
  hooks/instalados.ts             puro: detectar si hay un implementador instalado y qué vistas se muestran
  types/index.d.ts                tipos y contrato de $.state (PluginState['panel'])
  tests/panel.test.tsx            único archivo de tests
```

## Verificar

```
claude plugin validate qcc-panel
claude plugin test qcc-panel
node --test "qcc-commit/herramientas/*.test.mjs"
node --test "qcc-impl-directo/herramientas/*.test.mjs"
```

Los cuatro comandos tienen que terminar sin errores antes de dar algo por hecho. Qué no prueban los tests del panel está en [MODS.md](MODS.md#verificar).

## Convenciones

- Código, comentarios, nombres y textos de UI en **español** (`medida`, `releerSemana`, «sin respuestas anotadas todavía»). Los términos técnicos y los niveles de esfuerzo quedan en inglés.
- Estilo: sin punto y coma, comillas simples y JSDoc breve en español. La línea en blanco antes de `return` rige solo en `qcc-panel/`; `qcc-impl-directo/` y `qcc-commit/` no la usan.
- Las del panel (atoms, hotkeys, versión) están en [MODS.md](MODS.md#convenciones-del-panel).
- Documentación: describe cómo funciona el sistema ahora. Se reescribe la parte que cambió y se borra lo que dejó de ser cierto, sin «antes…/ahora…», «se cambió», fechas, versiones ni historial (eso lo guarda git), y solo con lo que un lector necesita para usar o mantener el sistema. Si un cambio no altera nada documentado, la documentación no se toca.
- Pendientes: lo que queda abierto va en `PENDIENTES.md` (local, fuera de git), una línea por ítem, sin fecha; lo resuelto se borra, no se tacha.

## Flujo con /impl-d

`.claude/qcc-implementador.json` define la verificación de `/impl-d` (validate → test → test qcc-commit → test impl-d). Las reglas propias del repo (cómo buscar, motivos de rechazo) están en `.claude/qcc-implementador/`, un archivo por rol, y mandan junto con este archivo. `corrida.mjs` lee `.claude/implementador.json` y `.claude/implementador/` si `.claude/qcc-implementador*` no existe. Para cambios de documentación o pequeños, conviene trabajar directo en vez de usar el flujo completo.

**Reglas nuevas para `/impl-d`:** antes de sumar una regla a una skill o a un agente por un incidente, mira en `~/.claude/flujos/registros/impl-d.jsonl` y en los transcripts de sus corridas si la regla vigente sobre lo mismo se cumple; si no se cumple, se corrige esa en vez de sumar otra. La medida que justifica la regla va en el mensaje del commit, no en la documentación. Una regla que el historial muestra sin efecto (nunca se dispara o no cambia el resultado) se borra.
