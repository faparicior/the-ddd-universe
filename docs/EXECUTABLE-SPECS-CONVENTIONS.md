# Convenciones de Executable Specs y Cuestionarios

Este documento fija la **dinámica estándar** que deben seguir todas las estaciones del **Architecture Blueprint Studio** (`01`–`10` en `src/content/docs/07-ai-ddd/executable-specs/`) y sus cuestionarios interactivos, para mantener consistencia visual, ergonómica y técnica en futuras iteraciones.

---

## 1. Anatomía del formulario (Decisiones)

1. **Ancla estable por pregunta (`id="rule-..."`)**:
   - Cada `<fieldset>` de decisión debe tener un `id="rule-..."` único para permitir deep-links desde el catálogo AST (`src/utils/archRuleCatalog.ts`) y retorno resaltado en ámbar (`:target` en `src/styles/theme.css`).
2. **Ayuda rápida + enlace directo a documentación (`InfoTip.astro`)**:
   - Cada `<legend>` incluye `<InfoTip id="..." label="..." text="..." docHref="..." docLabel={isEs ? 'Ver doc' : 'Docs'} stationLabel="NN · Nombre" />`.
   - El botón `(i)` ofrece un resumen instantáneo (`popover="hint"`), y la píldora discreta `Ver doc` / `Docs` navega a la sección exacta de la documentación (en EN o ES).
3. **Retorno contextual bidireccional (`returnPill.ts` + `Header.astro`)**:
   - Al pulsar `Ver doc`, `InfoTip.astro` añade `?from=blueprint&back=<ruta>#<rule-id>&station=<estación>` (o activa el retorno en la misma página si el cuestionario está embebido en la propia carta).
   - `Header.astro` inicializa `initReturnPill()` globalmente en todas las páginas, mostrando una banda inline sobre el título destino y una píldora flotante inferior derecha (`← Volver · NN Nombre`) que devuelve al usuario exactamente a la pregunta donde estaba, conservando sus elecciones en `localStorage`.
4. **Estado compartido y multi-lenguaje**:
   - Todas las decisiones se sincronizan en `localStorage` (`dddu.blueprint.v1` vía `src/utils/architectureBlueprint.ts`) para que las estaciones posteriores hereden carpetas, lenguaje (`TypeScript`, `PHP`, `Kotlin`) y convenciones automáticamente.
   - Soporte completo en **EN** y **ES**.

---

## 2. Anatomía estándar de las salidas (3 pestañas `role="tablist"`)

Todas las estaciones (`01`–`10`) presentan sus salidas en **exactamente 3 pestañas** accesibles (`role="tablist"`, navegación por teclado `ArrowLeft`/`ArrowRight`/`Home`/`End`, `hidden="until-found"` + `beforematch` para no romper `Ctrl+F` ni Pagefind):

| Pestaña | Contenido | Controles |
| --- | --- | --- |
| **1. Preview** | Vista previa inmediata del impacto de las decisiones: árbol de carpetas + reglas clave (`01 · Module`) o firma/código de ejemplo (`02`–`10`). | Copiar |
| **2. Prompt IA / Dataset** | Selector dual de modo:<br>• **Prompt asistente (código)**: reglas listas para pegar en Cursor, Claude, Antigravity, Copilot o `AGENTS.md` en un repositorio real.<br>• **Prompt dataset (`.jsonl`)**: prompt para un modelo grande (*teacher*) orientado a generar variabilidad multi-dominio en el formato `.jsonl` exacto que consume el filtro AST standalone. | Selector de modo + Copiar + Descargar (`.txt`) |
| **3. Test de Arquitectura** | Selector dual de modo:<br>• **ADR CI nativo**: test ejecutable dentro del repositorio (`@nielspeter/ts-archunit` + Vitest, `PHPat`, `Konsist` + JUnit 5).<br>• **Filtro dataset AST standalone**: script CLI independiente sin repositorio (`typescript` Compiler API, `nikic/php-parser`, `Konsist`) que valida línea a línea y separa `verified.jsonl` y `rejected.jsonl` con el detalle de `violations`. | Selector de modo + Copiar + Descargar (`.ts` / `.php` / `.kt`) |

---

## 3. Regla de oro: paridad Prompt ↔ AST (sin puntos ciegos)

Cuando el prompt genera ejemplos sintéticos que luego valida un test de arquitectura (*rejection sampling*):

- **Toda decisión estructural verificable por AST o sistema de ficheros** que aparezca en el prompt **debe** reflejarse en:
  1. El **ADR CI nativo** (en TS, PHP y Kotlin).
  2. El **Filtro de dataset AST standalone** (en TS, PHP y Kotlin).
  3. El catálogo oficial inmutable en `src/utils/archRuleCatalog.ts` (IDs *append-only*, nunca renumerados).
- **Decisiones puramente semánticas** (ej. si un Module corresponde a un Aggregate Root o a una Capacidad de negocio) no son verificables por AST y quedan explícitamente en el prompt / rúbrica.
- **Auditoría obligatoria opción-a-opción (checklist previo a cerrar una estación)**:
  - Antes de dar por completada o commitear cualquier estación (`01`–`10`), cruzar **cada campo/opción del formulario** (`*SpecConfig`) contra:
    1. Prompt asistente y Prompt dataset (`.jsonl`).
    2. ADR CI nativo (TS, PHP y Kotlin).
    3. Filtro de dataset AST standalone (TS, PHP y Kotlin, con salida `verified.jsonl` / `rejected.jsonl`).
  - Si alguna opción del formulario es verificable por AST/sistema de ficheros (`fileNaming`, tipos de retorno, whitelists, fronteras de lectura/escritura, sufijos, visibilidad, etc.) y no aparece en los 6 outputs de test, **se implementa antes de cerrar**.
  - **Puerta automática obligatoria**: ejecutar `npm run audit:specs` (`scripts/audit-executable-specs.ts`) y `npm run build` antes de hacer commit, añadiendo la estación recién convergida a `scripts/audit-executable-specs.ts`.
- **Formato `.jsonl` coherente**:
  - Estaciones de 1 archivo (`02`–`10`): `{"prompt":"...","filePath":"...","code":"...","tests":"...","metadata":{...}}`.
  - Estación multi-archivo (`01 · Module`): `{"prompt":"...","files":[{"path":"...","code":"..."}],"metadata":{...}}`.

---

## 4. Estado de convergencia por estación

| Estación | Enlaces `Ver doc` + retorno | Layout 3 pestañas | Prompt dual (Asistente + Dataset) | Test dual (CI + Standalone) con paridad TS/PHP/Kotlin |
| --- | :---: | :---: | :---: | :---: |
| `01 · Module` | Sí | Sí | Sí | Sí (`MOD-001`..`MOD-011`) |
| `02 · Value Objects` | Sí | Sí | Sí | Sí (`VO-000`..`VO-008`) |
| `03 · Entities & Aggregates` | Sí | Sí | Sí | Sí (`ENT-001`..`ENT-011`) |
| `04 · Domain Services` | Sí | Sí | Sí | Sí (`DS-001`..`DS-004`) |
| `05 · Use Cases & CQRS` | Sí | Sí | Sí | Sí (`APP-000`..`APP-007`) |
| `06 · Events` | Sí | Sí | Pendiente modo Asistente | Revisar paridad PHP/Kotlin y filtro standalone |
| `07 · Error Handling` | Sí | Sí | Pendiente modo Asistente | Revisar paridad PHP/Kotlin y filtro standalone |
| `08 · Persistence` | Sí | Sí | Pendiente modo Asistente | Revisar paridad PHP/Kotlin y filtro standalone |
| `09 · Observability` | Sí | Sí | Pendiente modo Asistente | Revisar paridad PHP/Kotlin y filtro standalone |
| `10 · Entry Points` | Sí | Sí | Pendiente modo Asistente | Revisar paridad PHP/Kotlin y filtro standalone |
