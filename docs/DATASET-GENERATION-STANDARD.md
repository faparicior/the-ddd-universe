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
   - *Fuente de verdad en CLI:* los scripts no leen el `localStorage` del navegador (`dddu.blueprint.v1`); Fase 1 lee `scripts/dataset-pilot/vo-seed-config.json`, mientras que Fase 2B y Fase 3 importan `DEFAULT_VO_SPEC`, `generateDatasetPrompt()` y `generateDatasetFilterScript()` directamente de `src/utils/valueObjectSpecGenerator.ts`.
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
| **Idioma del prompt** | `en` (100 %) / `es` (0 %) *(editable en `vo-seed-config.json`)* | Todo en inglés para el *coder* (prompts, código, mensajes y tests `describe`/`it`) |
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

### 6.1 Modelos *Student* recomendados para LoRA / QLoRA

| Modelo base (Hugging Face) | Tamaño | Cuándo elegirlo | Hardware típico |
| --- | :---: | --- | --- |
| **`Qwen/Qwen3.5-9B`** *(o `Qwen3-8B`)* | 8B / 9B denso | **Baseline recomendado para *coder* local en Mac:** *sweet spot* entre velocidad en MLX, tipado estricto (TS/PHP/Kotlin), ES/EN y soporte maduro de QLoRA sin fricción | Mac 16–32 GB (MLX) o 1× GPU 16–24 GB |
| **`Qwen/Qwen3.5-4B` / `Gemma 4 E4B`** | 4B denso / efectivo | **Alternativa ultraligera (4B):** ideal para portátiles de 8–16 GB y estaciones tácticas (`02 · VO`, `07 · Errors`). `Gemma 4 E4B` aporta licencia Apache 2.0; medir en `eval_ood` si aguanta `multi-invariant` | Mac 8–16 GB (MLX) o 1× GPU 8–12 GB |
| **`NVIDIA Nemotron-3-Nano`** *(4B / 9B)* | 4B / 9B híbrido (Mamba-2 + Attention) | **Experimento agéntico:** muy fuerte en seguimiento de instrucciones, *tool-calling* y contexto largo para *SDLC Skills* (requiere `mlx-lm` reciente por sus capas híbridas `nemotron_h`) | Mac 16–32 GB (MLX) o 1× GPU 16–24 GB |
| **`Qwen3.6-35B-A3B` / `Qwen4-35B-A3B`** | 35B MoE (**~3B activos** + *drafter* MTP) | **Objetivo avanzado en nodo de memoria unificada:** en **DGX Spark (GB10 · 128 GB UMA)** cabe **BF16 LoRA** completo (~64–74 GB) y en inferencia une bajo tráfico de memoria con *speculative decoding* | DGX Spark GB10 (128 GB UMA) o 1× A100 80 GB (Unsloth) |

**Flujo recomendado con dos máquinas (entrenamiento en NVIDIA → inferencia en Mac):** el entrenamiento se ejecuta en **NVIDIA con Unsloth / PyTorch CUDA** (`train-unsloth-qlora.py`, en **BF16 LoRA** en la DGX Spark GB10 o 4-bit QLoRA en 16–24 GB), sin necesidad de entrenar en MLX. Una vez fusionado, se exporta a **GGUF** (`--export-gguf`) o se convierte a **MLX** (`mlx_lm.convert -q`) únicamente para servir el *coder* pequeño en el Mac. En MoE (`35B-A3B`), prefiere **BF16 LoRA** o **Unsloth GGUF QLoRA** frente a `bitsandbytes` 4-bit clásico, y alinea el formato de *thinking* para no penalizar la tasa de aceptación del *drafter*.

**Hiperparámetros base de LoRA/QLoRA para código:** cuantización 4-bit NF4 (o BF16 en 128 GB UMA), `r = 32` o `64`, `lora_alpha = 64`, todas las capas lineales (`q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj`) y contexto de entrenamiento de `4096`–`8192` tokens.

### 6.2 Estrategia *Multi-Teacher* en local (1 modelo cargado a la vez, coste 0 €) o remoto

La configuración editable de *teachers* vive en `scripts/dataset-pilot/teacher-config.json` (protocolo estándar compatible con OpenAI `/v1/chat/completions`, válido para Ollama, LM Studio, llama.cpp, vLLM, DeepSeek, OpenAI u OpenRouter).

**Modo secuencial (1 solo modelo cargado en VRAM a la vez) y directorio externo:** no hace falta levantar dos modelos en paralelo ni guardar los datasets dentro del repo de la web. Todos los scripts aceptan `--out-dir <ruta>` (o la variable `DATASET_OUT_DIR`) y `--base-url <url>` (o `DATASET_BASE_URL`). El runner asigna cada semilla de forma determinista y permite lanzar una pasada por modelo sobre el mismo archivo `vo-raw.<split>.jsonl` (resumible por `seedId`):
- **Pasada 1 (Qwen cargado):** `npm run dataset:vo:generate -- --base-url http://<host>:<puerto>/v1 --out-dir /ruta/datasets/vo --teacher qwen-4-35b --same-prompt-model` (genera su 75 % usando ese mismo modelo para Prompt-Gen y Code-Gen).
- **Pasada 2 (GLM cargado):** `npm run dataset:vo:generate -- --base-url http://<host>:<puerto>/v1 --out-dir /ruta/datasets/vo --teacher glm-5.3-flash --same-prompt-model` (genera el 25 % restante y lo añade al mismo JSONL).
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
   npm run dataset:vo:verify:repair -- --repair-model glm-5.3-flash --concurrency 4 --repair-concurrency 2
   ```
   *(Admite `--concurrency <n>` para workers locales del sandbox, `--repair-concurrency <n>` para llamadas LLM en vuelo — `2` para GLM, `6` para Qwen — y `--fresh` / `--reset` para reiniciar el split en lugar de reanudar por `seedId`.)*
6. Revisa `scripts/dataset-pilot/out/vo-verified.train.jsonl` y `vo-rejected.train.jsonl`. Si el paso supera el ~80 % y los prompts suenan naturales, lanza el lote completo (`npm run dataset:vo:generate`), repite para `--split eval_ood`, genera el 20 % de *Replay Mix* y empaqueta el dataset final para MLX / Unsloth:
   ```bash
   npm run dataset:vo:replay
   npm run dataset:vo:pack
   ```
   El *holdout* humano de evaluación vive versionado en `scripts/dataset-pilot/eval-human.vo.jsonl` (30 prompts escritos a mano: 25 VOs + 5 tareas negativas sin VO).

### 6.4 Entrenamiento LoRA/QLoRA (NVIDIA Unsloth) y evaluación Base vs. QLoRA

1. **Entrenamiento principal en NVIDIA (DGX Spark GB10 o GPU CUDA con Unsloth):**
   ```bash
   # BF16 LoRA en DGX Spark GB10 (128 GB UMA) + export GGUF para inferencia local:
   python scripts/dataset-pilot/training/train-unsloth-qlora.py \
     --model unsloth/Qwen3.5-9B --bf16-lora --export-gguf
   ```
   *(Para servirlo luego en Mac con MLX, convierte el modelo fusionado con `mlx_lm.convert -q`; `mlx-lora-config.yaml` queda como alternativa si alguien entrena directamente en Mac sin GPU NVIDIA.)*
2. **Evaluación automática Base vs. QLoRA** (mide `% compila`, `% AST`, `% tests` y `% sin sobre-disparo` en los 5 negativos):
   ```bash
   npm run dataset:vo:eval -- --model <modelo-base> --label base --suite human
   npm run dataset:vo:eval -- --model <modelo-qlora> --label qlora --suite human
   npm run dataset:vo:eval -- --compare scripts/dataset-pilot/out/eval-base-human.json scripts/dataset-pilot/out/eval-qlora-human.json
   ```

### 6.5 Mapa de ficheros en `$DATASET_OUT_DIR`

| Fichero | Fase | ¿Entra en el entreno? | Qué contiene |
| --- | --- | :---: | --- |
| `vo-seeds.<split>.jsonl` | Semillas | **No** | Matriz estratificada de semillas (`1.200` `train`, `120` `eval_ood`) |
| `vo-raw.<split>.jsonl` | Generación | **No** | Salida **en crudo** del *teacher* antes de compilar ni pasar tests (es normal ver errores de `tsc`/AST aquí) |
| `vo-verified.<split>.jsonl` | Verificación | *Fuente* | Solo los VOs que pasaron **AST + `tsc --noEmit` + `vitest run`** (a la primera o tras *self-repair*) |
| `vo-qlora.<split>.jsonl` | Verificación | *Fuente* | Los mismos de `vo-verified`, formateados como chat `messages` (sin *replay*) |
| `replay-qlora.train.jsonl` | Replay | *Fuente* | Utilidades TypeScript no-VO que ya compilaron y pasaron Vitest |
| **`vo-train-final.jsonl`** | **Empaquetado (`pack`)** | **SÍ (Train)** | **Dataset final de entrenamiento** (`vo-qlora.train` + `replay-qlora.train`, 95 %, filtrado por `--max-tokens`) |
| **`vo-valid-final.jsonl`** | **Empaquetado (`pack`)** | **SÍ (Validation)** | **Dataset final de validación** (5 % determinista para vigilar `eval_loss`) |
| `vo-rejected.<split>.jsonl` | Verificación | **No** | Muestras descartadas + sus `violations` exactas (auditoría de tics del *teacher*) |
| `vo-dpo-pairs.<split>.jsonl` | Verificación | **No** *(solo DPO)* | Pares `{ chosen, rejected }` rescatados por *self-repair* |

> No evalúes la calidad final sobre `vo-raw.<split>.jsonl`: inspecciona **`vo-verified.train.jsonl`** o **`vo-train-final.jsonl`**, y usa **`vo-rejected.train.jsonl`** para diagnosticar fallos recurrentes del *teacher*.


