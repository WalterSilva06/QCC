<div align="center">

# ◆ QCC

**Q**uorum **C**laude **C**ode · flujos multi-agente y panel de uso para Claude Code

Un cambio no se da por hecho hasta que varios agentes lo aprueban: el quórum.

![Licencia MIT](https://img.shields.io/badge/licencia-MIT-d97757)
![Plugins de Claude Code](https://img.shields.io/badge/Claude_Code-plugins-7aa2f7)
![Marketplace qcc](https://img.shields.io/badge/marketplace-qcc-5fb871)

[Plugins](#plugins) · [Panel](#panel) · [Flujos](#flujos) · [/commit](#commit) · [Instalar](#instalar) · [Verificar](#verificar)

</div>

---

## Plugins

Son herramientas personales, en tres plugins del marketplace `qcc` (`.claude-plugin/marketplace.json`). Las carpetas conservan el nombre largo.

| Plugin | Carpeta | Qué es | Documentación |
|---|---|---|---|
| 📊 `panel` | `qcc-panel/` | Panel lateral con los límites de uso, el contexto, el consumo por modelo·esfuerzo y los subagentes. | [MODS.md](MODS.md) |
| ⚡ `impl` | `qcc-impl/` | `/impl:n`, el flujo principal y el recomendado, y `:p` y `:o` (experimentales): sin plan ni aprobación; la sesión implementa, verifica y cierra con una revisión independiente. | [FLUJOS.md](FLUJOS.md#impl) |
| 📝 `commit` | `qcc-commit/` | `/commit`: un commit en español por grupo de cambios, con push opcional; corre en un fork del agente, Haiku high. | [FLUJOS.md](FLUJOS.md#commit) |

## Panel

<img align="right" width="330" src="docs/img/panel.svg" alt="Pestaña Inicio del panel: límites, contexto y sesión">

`/panel` lo abre al costado de la conversación; `/panel carpeta` abre la carpeta del proyecto. Cuesta 0 tokens: solo mira los eventos que ya pasan por Claude Code.

- **Límites:** 5 horas, semanal y de gasto, con su barra, el % y cuánto falta para que se reinicien. Salen en todas las pestañas.
- **Contexto** (`i`): lo usado, dónde compacta y cuánto falta, el desglose por partes como `/context`, lo más pesado y la cuenta regresiva del caché del prompt con su % de aciertos. **Precisar** (`p`) cambia la estimación por un conteo exacto.
- **Sesión:** modelo y esfuerzo; tokens por modelo·esfuerzo con el tramo directo y el de los subagentes. El ■ de cada fila dice si trabaja (verde), espera una herramienta (amarillo) o reposa (gris), y `xN` cuántos subagentes corren con ese modelo.
- **Semana** (`s`): el gasto de la ventana semanal por modelo y por día.
- **Agentes** (`a`): los subagentes de la sesión, su estado y su gasto, y los archivos que se editaron.
- **Avisos:** avisa cuando el contexto pasa del 80 % y del 95 %.

Todo el detalle está en [MODS.md](MODS.md).

<br clear="right">

## Flujos

![Pasos de /impl:n y /commit con el modelo de cada uno](docs/img/flujos.svg)

Los flujos son skills de Claude Code: solo corren cuando el usuario escribe el comando, nunca por iniciativa del modelo. `/impl:n` es el flujo principal y el recomendado; `/impl:p` y `/impl:o` son experimentales.

| Comando | Para qué |
|---|---|
| `/impl:n <qué cambiar>` | Cambios sin plan ni aprobación: exploración con Haiku, un asesor Opus que revisa el enfoque antes de editar, la sesión implementa en Opus con el esfuerzo de `/effort`, verificación y revisión independiente en Opus un nivel arriba (high desde low o medium, xhigh desde high o xhigh, max desde max). El cierre dice el % de la ventana de 5 h y de la semanal que gastó. Con `-p` no pregunta nada (sirve con `claude -p`): ver [FLUJOS.md](FLUJOS.md#comandos). Cada corrida queda en `registros/impl.jsonl`. |
| `/impl:p <qué cambiar>` | Igual que `/impl:n`, pero la sesión no edita: parte el pedido en frentes parejos sin archivos en común y los deriva a la vez a trabajadores Opus, con cada corrección; revisa cada frente al terminar mientras siguen los demás, verifica y cierra con una revisión de la integración. Su contexto queda chico en tareas largas. |
| `/impl:o <qué cambiar>` | Igual que `/impl:p`, pero cada frente lo implementa `deepseek-v4.1-flash` en opencode; Opus revisa cada frente y toma el que flash no saca. Manda el código del repo a opencode y DeepSeek: para repos privados, `/impl:p` o `/impl:n`. |
| `/commit [--solo \| --rama] [por qué]` | Separa los cambios sin commit en grupos lógicos, hace un commit en español por grupo y los sube con push, sin preguntar. Es el único camino para hacer commits: ningún flujo ni agente los hace por su cuenta. |

> [!TIP]
> Para cambios de documentación o pequeños conviene trabajar directo en vez de usar un flujo completo.

## /commit

![Uso de /commit: agrupa los cambios, hace un commit por grupo y los sube con push](docs/img/commit.svg)

```
/commit
/commit arregla el aviso de contexto del panel
/commit --solo arregla el aviso de contexto del panel
```

El texto opcional es el porqué del cambio: el agente lo usa para escribir los mensajes. `--solo` (sin push) o `--rama` (en una rama nueva) van antes del texto.

1. **Agrupa:** el agente `qcc-generador-commit` (Haiku high) lee todo lo que no tiene commit, esté o no en stage, y lo separa en grupos lógicos: el código con sus tests y su documentación. Corre en un fork, con contexto limpio y sin el historial de tu sesión. Su guardia `solo-git` le deja correr solo `git status`, `diff`, `log` y `show`, y `commitear.mjs` con su respuesta, que hace los commits y el push.
2. **Hace un commit por grupo**, con el mensaje en español, sin `--amend`, `--no-verify` ni atribuciones a Claude: el autor es tu cuenta de git.
3. **Sube** con `git push -u origin HEAD`, sin preguntar, salvo con `--solo`; con `--rama`, sube la rama nueva. Nunca `--force`.

Los archivos con aspecto de secreto (`.env*`, `.pem`, `.key`, `id_rsa*`…) nunca entran en un commit: el cierre los nombra como excluidos. Las plantillas `.env.example`, `.env.sample` y `.env.template` sí entran, salvo que traigan un valor que parece real. Cada vez que corre `commitear.mjs`, la corrida queda en `registros/commit.jsonl`. Detalles en [FLUJOS.md](FLUJOS.md#commit).

## Instalar

Desde la raíz del repo:

```
claude plugin marketplace add <ruta del repo>
claude plugin install panel@qcc
claude plugin install impl@qcc
claude plugin install commit@qcc
```

Los plugins se leen desde el repo: después de editar uno, `/reload-plugins` lo vuelve a leer. Detalles del panel en [MODS.md](MODS.md#instalación) y de los flujos en [FLUJOS.md](FLUJOS.md#instalación).

## Verificar

```
claude plugin validate qcc-panel
claude plugin test qcc-panel
node --test "qcc-commit/herramientas/*.test.mjs"
node --test "qcc-impl/herramientas/*.test.mjs"
```

Los cuatro comandos tienen que terminar sin errores antes de dar algo por hecho (ver [AGENTS.md](AGENTS.md#verificar)).

## Documentación

| Archivo | Qué cubre |
|---|---|
| [AGENTS.md](AGENTS.md) | Reglas generales del repo para Claude: estructura, verificación y convenciones. |
| [MODS.md](MODS.md) | El panel de uso. |
| [FLUJOS.md](FLUJOS.md) | Los flujos: `/impl` y `/commit`. |
| [LIMITES.md](LIMITES.md) | Qué miden los límites de 5 h y semanal, y cómo `/impl` anota el % que gasta cada corrida. |

Las imágenes de `docs/img/` son ilustraciones en SVG dibujadas a partir de lo que muestra cada plugin.

## Licencia

[MIT](LICENSE).
