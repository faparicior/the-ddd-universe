# Estándar de Generación de Datasets Sintéticos para QLoRA

Este documento fija el **estándar reproducible** de *The DDD Universe* para generar datasets sintéticos de alta variabilidad orientados a fine-tuning con **QLoRA** a partir de las estaciones del **Architecture Blueprint Studio** (`01`–`10`).

La configuración editable de pesos y catálogos vive separada del código en JSON (por estación, empezando por `scripts/dataset-pilot/vo-seed-config.json`), de modo que cualquier ajuste de distribución, dominios o proporciones se versiona en Git sin tocar la lógica del generador.

---

## 1. Principio rector: variabilidad controlada por matriz, no por el LLM

Pedir a un modelo grande (*teacher*) «genera 500 ejemplos diversos» en una sola llamada produce *mode collapse* (repite `Email`, `Money`, `OrderId` y el mismo estilo de prompt). Un QLoRA entrenado con esos datos se vuelve frágil ante pequeños cambios de fraseo.

Por eso la generación sigue un **pipeline de 4 fases**:

1. **Fase 1 — Matriz combinatoria determinista (`seeds.*.jsonl`):** un script lee los pesos del JSON de configuración y genera semillas estratificadas con PRNG determinista (`rngSeed`), separando estrictamente **dominios de entrenamiento (`train`)** de **dominios *holdout* (`eval_ood`)** que jamás se ven durante el fine-tuning.
2. **Fase 2 — Generación en 2 pasos (separar petición de respuesta):**
   - **Paso 2A (*Prompt-Gen*):** recibe **solo la semilla** (`SeedSpec`, sin ver las reglas AST) y redacta un prompt realista de desarrollador respetando `promptStyle`, `verbosity` y `promptLanguage`. Incluye deduplicación antes de generar código.
   - **Paso 2B (*Code-Gen*):** combina el prompt natural del Paso 2A con el **Prompt Dataset** generado por la estación (p. ej. `src/utils/valueObjectSpecGenerator.ts`) para producir `{filePath, code, tests}`. Se recomienda rotar al menos 2 *teachers* distintos para evitar tics estilísticos.
3. **Fase 3 — *Rejection Sampling* + *Self-Repair* (máx. 1 reintento):**
   - Compilador / typechecker real (`tsc --noEmit`, `php -l` + PHPStan, `kotlinc`).
   - Filtro AST standalone de la estación (`verified.jsonl` vs. `rejected.jsonl` con `violations`).
   - Ejecución real de los unit tests (`vitest`, `phpunit`, `junit`).
   - Si falla, se permite **1 solo intento** de *self-repair* pasando las `violations` al *teacher*. Los pares `(rejected, verified)` del mismo prompt se conservan como dataset opcional de **DPO**.
4. **Fase 4 — Empaquetado QLoRA + *Replay Mix* + Evaluación:**
   - Conversión a formato conversacional (`messages: [system, user, assistant]`) usando un `system` corto/realista (o vacío si las convenciones se hornean en los pesos).
   - **Replay mix anti-olvido (15–25 %):** mezcla de tareas generales del mismo lenguaje donde **no** aplica el patrón (funciones puras, parsers, DTOs HTTP) para evitar sobre-disparo.
   - **Evaluación automática:** comparar modelo base vs. QLoRA sobre `eval_ood` (dominios nunca vistos) + 30–50 prompts escritos a mano midiendo `% compila`, `% pasa AST` y `% pasan tests`.

---

## 2. Estándar de pesos del piloto `02 · Value Objects` (TypeScript)

Fuente de verdad editable: `scripts/dataset-pilot/vo-seed-config.json`.

| Eje | Distribución estándar | Motivo |
| --- | --- | --- |
| **Splits** | `1200` semillas `train` (~1000 verificados) + `120` semillas `eval_ood` (~100 verificados) | Asume ~80–85 % de paso tras `tsc` + AST + `vitest` |
| **Dominios** | **20 dominios `train`** + **4 dominios `eval_ood`** sin solapamiento | Garantiza evaluación real *out-of-domain* |
| **Primitivos / arquetipos** | `composite` (20 %), `string` (18 %), `number` (15 %), `date` (12 %), `enum` (10 %), `uuid` (10 %), `collection` (10 %), `boolean` (5 %) | Evita el monopolio de `Email`/`Money` cubriendo 20 sub-arquetipos concretos |
| **Estilos de prompt** | `implicit-no-ddd` (25 %), `direct-short` (20 %), `refactor-from-primitive` (20 %), `ticket-spec` (15 %), `direct-detailed` (10 %), `evolve-existing` (10 %) | `implicit-no-ddd` (sin decir «Value Object» ni «DDD») y `refactor` eliminan la fragilidad al cambiar palabras |
| **Complejidad** | `single-invariant` (30 %), `multi-invariant` (40 %), `rich-behavior` (30 %) | Equilibra validaciones simples con invariantes cruzados y comportamiento (`add`, `overlaps`, `mask`) |
| **Idioma del prompt** | `es` (50 %), `en` (50 %) | Código siempre en inglés de dominio; instrucciones bilingües |
| **Verbosidad** | `terse` (30 %), `normal` (45 %), `contextual` (25 %) | Cubre desde peticiones de 1 línea hasta prompts con código previo |
| **Unit tests** | `includeUnitTests`: 85 % `true` / 15 % `false` | El modelo sabe entregar tanto VO + tests como solo VO cuando se le pide |
| **Replay / negativos** | 20 % adicional fuera de `seeds.*.jsonl` (~200 ejemplos) | Previene olvido catastrófico y evita convertir utilidades normales en VOs |

---

## 3. Cómo retocar el estándar y regenerar semillas

1. Edita `scripts/dataset-pilot/vo-seed-config.json` (pesos, dominios, conteos o `rngSeed`).
2. Ejecuta:
   ```bash
   npm run dataset:vo:seeds
   ```
3. El script valida que todos los bloques de pesos sumen `100`, verifica que no haya dominios repetidos entre `train` y `evalOod`, genera `scripts/dataset-pilot/out/vo-seeds.train.jsonl` y `vo-seeds.eval-ood.jsonl` (ignorados en Git) e imprime el informe real de distribución para auditarlo antes de llamar al *teacher*.

---

## 4. Escalado a las 10 estaciones (`01`–`10`)

Una vez validado el piloto de `02 · Value Objects` en TypeScript (medido contra `eval_ood` + prompts humanos):
- **Estación individual robusta:** 1.500–3.000 ejemplos verificados.
- **Suite completa (`01`–`10`, 1 lenguaje):** 6.000–12.000 ejemplos verificados (500–1.200 por estación, con mayor peso en `02 VO`, `03 Entities/Aggregates`, `05 Use Cases` y `08 Persistence`).
- Cada nueva estación añade su propio `<station>-seed-config.json` siguiendo esta misma estructura declarativa.

---

## 5. Estrategia de *Thinking* en QLoRA (SFT directo vs. `<think>` corto)

No todas las estaciones se benefician igual de entrenar con trazas de razonamiento (`<think>...</think>`). El criterio estándar del proyecto es:

| Tipo de estación | Estrategia recomendada | Motivo |
| --- | --- | --- |
| **Contrato mecánico / táctico acotado** (`02 · Value Objects`, `07 · Error Handling`, `10 · Entry Points`) | **Sin *thinking* (SFT directo)** | Las reglas AST son deterministas; la inferencia directa es 3–5× más rápida en IDE y evita latencia y ruido de trazas largas |
| **Decisiones de diseño / trade-offs** (`01 · Module`, `03 · Aggregates`, `04 · Domain Services`, `05 · Use Cases`, `06 · Events`) | **Opcional: `<think>` corto y estructurado (50–120 tokens)** | Un checklist breve (3–5 líneas: *frontera → invariantes → eventos/puertos → excepción*) ayuda a generalizar en dominios *out-of-domain* sin disparar tokens |

### Reglas operativas sobre *thinking*
1. **Alineación con el modelo base:**
   - En modelos *non-reasoning* (p. ej. `Qwen2.5-Coder-7B/14B-Instruct`), entrenar SFT directo por defecto.
   - En modelos híbridos / *reasoning* nativos (p. ej. `Qwen3-8B/14B`), decidir explícitamente entre modo directo (`/no_think`) o `<think>` breve y limpio para no desalinear su distribución nativa.
2. **Evitar «razonamiento teatral»:** los filtros AST standalone validan el **código**, no el texto dentro de `<think>`. Nunca entrenar con trazas largas sin auditar; si se usa `<think>`, generarlo como checklist conciso solo sobre ejemplos ya verificados en `verified.jsonl`.
3. **Validación A/B obligatoria antes de escalar:** entrenar primero el piloto `02 · Value Objects` sin *thinking* como *baseline*; solo si en `eval_ood` + prompts escritos a mano aparecen fallos en `multi-invariant` / `rich-behavior`, probar una segunda corrida con `<think>` de 3–4 líneas y comparar `% compila / % AST / % tests` sobre el mismo *holdout*.

---

## 6. Estrategia de modelos (*Student* QLoRA vs. *Teachers*) y ejecución del piloto

### 6.1 Modelos *Student* recomendados para QLoRA

| Modelo base (Hugging Face) | Tamaño | Cuándo elegirlo | Hardware QLoRA |
| --- | :---: | --- | --- |
| **`Qwen/Qwen2.5-Coder-7B-Instruct`** *(o `14B`)* | 7B / 14B denso | **Piloto inicial recomendado:** sin modo *thinking* que añada ruido, muy estable con Unsloth/MLX e inferencia rápida en Mac de 14" (16–32 GB) | Mac 16–32 GB (MLX) o 1× GPU 16–24 GB |
| **`Qwen/Qwen3-8B`** *(o `14B`)* | 8B / 14B denso | Excelente en ES/EN y soporte híbrido (`/no_think` vs `<think>`) si se quiere hacer el experimento A/B | Mac 16–32 GB (MLX) o 1× GPU 16–24 GB |
| **`Qwen/Qwen3-Coder-30B-A3B-Instruct`** | 30.5B MoE (**3.3B activos**) | **Objetivo avanzado:** modo *non-thinking* nativo, 256K contexto e inferencia ultrarrápida por ser MoE | 1× A100 80 GB cloud (Unsloth) |
| **`Devstral` (Mistral)** | ~24B denso | Muy fuerte en flujos agénticos multi-archivo (ideal al escalar a `01 · Module` y la suite completa) | 1× GPU 24–48 GB (Unsloth) |

**Hiperparámetros base de QLoRA para código:** cuantización 4-bit NF4, `r = 32` o `64`, `lora_alpha = 64`, todas las capas lineales (`q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj`) y contexto de entrenamiento de `4096`–`8192` tokens.

### 6.2 Estrategia *Multi-Teacher* en local (coste 0 €) o remoto

La configuración editable de *teachers* vive en `scripts/dataset-pilot/teacher-config.json` (protocolo estándar compatible con OpenAI `/v1/chat/completions`, válido para Ollama, LM Studio, llama.cpp, vLLM, DeepSeek, OpenAI u OpenRouter):

- **Paso 2A (*Prompt-Gen*):** modelo local rápido (p. ej. `qwen3.8-flash-next` o equivalente en tu servidor local) para generar peticiones naturales variadas y deduplicar por similitud Jaccard (`dedupJaccardThreshold: 0.72`).
- **Paso 2B (*Code-Gen*):** rotación ponderada **50 % Qwen MoE (`qwen4-35b-a3b`) + 50 % GLM (`glm-5.3`)** — combinar dos familias distintas evita que el QLoRA copie los tics sintácticos de un único modelo, manteniendo coste 0 € en local.
- *(Alternativa con APIs remotas)*: 50 % Claude Sonnet (con *Prompt Caching*) o Gemini Pro + 50 % DeepSeek.

### 6.3 Runbook del piloto (cuando arranques tu servidor local)

1. Ajusta `baseUrl` y los IDs exactos de tus modelos (los que devuelva `GET /v1/models`) en `scripts/dataset-pilot/teacher-config.json` (o sobreescribe `DATASET_BASE_URL`).
2. Genera las semillas estratificadas (si aún no existen):
   ```bash
   npm run dataset:vo:seeds
   ```
3. Instala una sola vez el sandbox aislado de compilación y tests (`typescript` + `vitest` en `scripts/dataset-pilot/sandbox/`):
   ```bash
   npm run dataset:vo:sandbox:install
   ```
4. Lanza la **prueba de humo de 10 semillas** (resumible por `seedId`):
   ```bash
   npm run dataset:vo:smoke
   ```
5. Valida contra el **filtro AST standalone** + **`tsc --noEmit`** + **`vitest run`** y exporta `vo-qlora.train.jsonl`:
   ```bash
   npm run dataset:vo:verify
   # o con 1 intento automático de self-repair + exportación de pares DPO:
   npm run dataset:vo:verify:repair
   ```
6. Revisa `scripts/dataset-pilot/out/vo-verified.train.jsonl` y `vo-rejected.train.jsonl`. Si el paso supera el ~80 % y los prompts suenan naturales, lanza el lote completo (`npm run dataset:vo:generate`), repite para `--split eval_ood`, genera el 20 % de *Replay Mix* y empaqueta el dataset final para MLX / Unsloth:
   ```bash
   npm run dataset:vo:replay
   npm run dataset:vo:pack
   ```
   El *holdout* humano de evaluación vive versionado en `scripts/dataset-pilot/eval-human.vo.jsonl` (30 prompts escritos a mano: 25 VOs + 5 tareas negativas sin VO).

### 6.4 Entrenamiento QLoRA y evaluación Base vs. QLoRA

1. **Entrenamiento en Mac (MLX):**
   ```bash
   npm run dataset:vo:mlx:prepare
   mlx_lm.lora --config scripts/dataset-pilot/training/mlx-lora-config.yaml
   ```
   *(Alternativa en GPU cloud con Unsloth: `python scripts/dataset-pilot/training/train-unsloth-qlora.py --export-gguf`.)*
2. **Evaluación automática Base vs. QLoRA** (mide `% compila`, `% AST`, `% tests` y `% sin sobre-disparo` en los 5 negativos):
   ```bash
   npm run dataset:vo:eval -- --model <modelo-base> --label base --suite human
   npm run dataset:vo:eval -- --model <modelo-qlora> --label qlora --suite human
   npm run dataset:vo:eval -- --compare scripts/dataset-pilot/out/eval-base-human.json scripts/dataset-pilot/out/eval-qlora-human.json
   ```


