## Revisor: rechaza también por

- Un atom o un tipo que cambia de forma sin tolerar la forma anterior (el estado del panel sigue vivo tras `/reload-plugins`).
- Un test existente relajado o convertido para que pase (`toEqual` → `toMatchObject`, un assert acotado a algo que ya no comprueba lo mismo).
- Un hook que traga o cambia el error de `next`, o que puede frenar la petición al modelo.
- Un cambio visible de `qcc-panel` sin subir `version` en `qcc-panel/.claude-plugin/plugin.json` o sin tocar MODS.md.
