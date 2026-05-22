# @velaros/arch-guard-velaros

> VelarOS Desktop arch-guard plugin — injects project paths, layer rules, forbidden imports, comment-drift rules and project-specific checks into `@velaros/arch-guard`.

## Responsibility

This package is the **project-specific** half of the arch-guard split:

- `@velaros/arch-guard` — portable engine + tiny generic JS/TS checks such as duplication detection.
- `@velaros/arch-guard-velaros` — VelarOS coordinates and policy checks: paths, aliases, layer definitions, forbidden import map, package contract values, i18n/docs/comment rules, and project-specific architecture / code-style checks.

## Public Imports

- `@velaros/arch-guard-velaros` (default export: `velarosPlugin`)
- `@velaros/arch-guard-velaros/paths`
- `@velaros/arch-guard-velaros/policies`

## Boundary

The plugin must remain **package-only**: it depends on `@velaros/arch-guard` but **not** on Electron, the renderer, or any runtime VelarOS code. It is loaded from `arch-guard.config.mjs` at the repo root, runs in a plain Node process, and never imports app source.

## Usage in `arch-guard.config.mjs`

The plugin already brings every check VelarOS needs:

```ts
import { defineConfig } from '@velaros/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

export default defineConfig({
  plugins: [velaros()],
})
```

That single-line wiring contributes:

- **VelarOS code-style pack** (32 granular checks under `velaros/code-style/*`) — see below.
- **Prompt/tool-schema guardrails** for model-facing tool descriptions.
- **4 native project architecture checks**: `velaros/model-provider-bindings`, `velaros/centralized-runtime-config`, `velaros/shared-core-single-source`, `velaros/renderer-styles`.
- **5 remaining legacy project architecture checks** (IPC, renderer registries, object assembly, publishable package boundaries, source layer boundaries) — still bridged from `src/legacy/architecture*.mjs` until those are also split.
- **5 VelarOS-hosted generic-policy check instances** with VelarOS-tuned defaults: `docs/markdown-link-integrity`, `docs/markdown-path-lowercase`, `docs/module-docs-index`, `i18n/locale-key-parity`, `comments/responsibility-comment-drift`.
- **1 core generic check instance**: `duplication/cross-file`.
- **1 VelarOS-hosted monorepo health check**: `packages/dependency-version-consistency`.
- **defaults** for every other VelarOS-hosted policy check (forbidden imports, layer boundaries, README sections, etc.) — turn them on by passing `bundleBuiltinChecks: true` once you're ready.
- **validate** hook that fails fast when `rootDir` is missing.

## Plugin options

```ts
velaros({
  includeProjectArchitectureChecks: true, // 4 native project architecture checks
  includeLegacyVelarosChecks: true, // 5 remaining historical project-specific checks
  includeVelarosCodeStyleChecks: true, // 32 granular velaros/code-style/* checks
  bundleBuiltinChecks: false, // turn on the rest of the VelarOS-hosted policy packs
  enableDependencyVersionConsistency: true, // monorepo dependency version drift
})
```

Defaults are deliberately conservative: only the checks we KNOW carry their weight are turned on by default; the rest stay opt-in to avoid double-reporting. For backward compatibility, `includeProjectArchitectureChecks` follows `includeLegacyVelarosChecks` when omitted, so older configs that disable the legacy pack do not unexpectedly keep the migrated project-architecture rules enabled.

## VelarOS code-style pack

The old monolithic `velaros/code-style-guardrails` was split into 32 focused checks, each with its own id, baseline entries, and severity level — so you can disable / configure / explain them individually via `arch-guard explain <id>`.

**Scan scope:** all checks that use `collectCodeStyleFiles` share `SkippedFilePatterns` in `src/checks/code-style/_shared.ts` (automatically excludes tests/generated/d.ts, `packages/core/src/extensions.ts`, `packages/core/src/logger/**`, `packages/core/src/typeGuards.ts`, `src/shared/extensions.ts`, etc.). Add paths there when a file must load before globals exist or is definition-only for guards/constants.

**Autofix ordering:** checks that ship `applyFix` for type-guard cleanups declare a shared **`fixPhase`** in `src/checks/code-style/fixPhases.ts` (lower runs first within the same file/round): raw `typeof` / `Array.isArray` → **`globalThis.<VelarOS-global>` → 直写标识符**（**`forbid-global-this-velaros-globals`**）→ **宽松 `expr == null` / `!= null` → `isPresent`/`!isPresent`**（**`prefer-is-present-loose-nullish`**；typeGuards 等见 **`SkippedFilePatterns`**）→ **`isPresent(x) ? x : null` / IIFE → `toNullable(x)`**（**`forbid-nullish-churn`**）→ **单属性条件 spread → `toOptional(...)`** → redundant `!isNull` in `||` chains → **`LooseOptional` / `?:` contract** → **`isPlainObject`** merge → **`isFiniteNumber`** merge → **`isNonBlankString`** merge → **`trimmedStringOrEmpty`** 三元 → **`numberOrNull`** 三元 → `?? false` → `!!` → **`.length` 与 `0`/`1`（及 `!x.length`）→ `.isEmpty` / `!.isEmpty`**（**`prefer-prototype-extensions`**）→ **`cond ? true : false` / boolean literal return pair → `!!cond` / `!cond`**（**`forbid-useless-conditional`**）. The engine still **re-runs** the full pass until no fix applies (see `@velaros/arch-guard` README: `maxFixIterations`). For plain-object and **finite-number** shapes, `forbid-raw-runtime-type-guards` **skips** sub-expressions that the corresponding **prefer-** checks replace in one shot.

**AI workflow:** 外部 AI / IDE agent 修改代码后，优先运行 `bun run scripts:run check:architecture:fix`，让可确定的架构和 code-style 问题先自动收敛；随后再跑 `bun run scripts:run check:architecture` 或模块化质量命令。`fix` 只处理带 `applyFix` 的确定性规则，不代替人工/AI 对行为风险的判断。

| id                                                      | what it forbids / requires                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `velaros/code-style/forbid-console`                     | direct `console.*` outside the logger implementation                                       |
| `velaros/code-style/forbid-raw-timers`                  | direct `setTimeout` / `setInterval` / `requestAnimationFrame` outside `TimerScope`         |
| `velaros/code-style/forbid-double-as-any`               | `as any as T` double assertions (use `as unknown as T`)                                    |
| `velaros/code-style/forbid-nullish-churn`               | inline `?? null` / `?? undefined` / nullish ternary churn；**`isPresent(x) ? x : null`** 及 **单参 IIFE 等价** → **`toNullable(x)`**（**`arch-guard run --fix`**）；归一成 `Nullable<T>` 时用全局 **`toNullable`**（全局 code-style 过滤会跳过 extensions 实现文件） |
| `velaros/code-style/prefer-double-bang-over-nullish-false` | 将 **`expr ?? false`**（右操作数为字面量 `false`）改为 **`!!expr`**（复杂左式自动加括号）；左侧已是 **`!!…`** 时删除多余 **`?? false`**；`arch-guard run --fix` 可自动替换（注意：左操作数若在非 nullish 时可能为 `0` / `''` 等，与 `!!` 不等价） |
| `velaros/code-style/prefer-is-plain-object-over-object-array-guard` | 顶层 **`&&`**：扁平常「object + 非 null + 非数组」原始三连（`typeof` 与 `==`/`===`/`!=`/`!==` 可比子式）或 **`isObject(x) && !isArray(x)`**（及可吸收的同参 truthy 守卫）→ **`isPlainObject(x)`**；顶层 **`||`**：**三连**（**falsy/nullish 槽** + **非 object 槽** + **数组槽**，顺序任意）或 **二连** De Morgan（**`!isObject` + `isArray`**、**`typeof` 非 object + `Array.isArray`** 等）；falsy 槽含 **`!x`**、**`x == null`/`=== null`/`=== undefined`**、**`isNull`/`isUndefined`/`!isPresent`**、**`typeof x === 'undefined'`（及 `==`）** 等；数组槽含 **`isArray`、`Array.isArray`**；**`arch-guard run --fix`** |
| `velaros/code-style/prefer-is-finite-number-guard` | 顶层 **`&&`**：**`isNumber(x) && Number.isFinite(x)`**（顺序任意）或 **`typeof` 与 `'number'` 可比** + **`Number.isFinite(x)`** → **`isFiniteNumber(x)`**（可吸收紧前同参 **`x`/`!!x`** truthy 守卫）；顶层 **`||`**：**`!isNumber(x) || !Number.isFinite(x)`** 或 **`typeof` 非 number + `!Number.isFinite`** → **`!isFiniteNumber(x)`**；**`arch-guard run --fix`** |
| `velaros/code-style/prefer-is-non-blank-string-guard` | 顶层 **`&&`**：**`isString(x)`** 或 **`typeof x === 'string'`**（含 `==`）与 **`!!x.trim()`**（顺序任意），第二段亦可为 **`x.trim()`** / **`Boolean(x.trim())`**（零参 **`.trim()`**）→ **`isNonBlankString(x)`**（可吸收紧前同参 **`x`/`!!x`** truthy 守卫）；**`arch-guard run --fix`** |
| `velaros/code-style/prefer-trimmed-string-or-empty-ternary` | 顶层三元：**`isString(x)`** 或 **`typeof x === 'string'`**（含 `==`）+ **`x.trim()`** + **`''`**（whenTrue 须零参 **`.trim()`**）→ **`trimmedStringOrEmpty(x)`**；**`arch-guard run --fix`** |
| `velaros/code-style/prefer-number-or-null-ternary` | 顶层三元：**`isNumber(x)`** 或 **`typeof x === 'number'`**（含 `==`），真分支为 **与条件同一表达式**，假分支为 **`null`** → **`numberOrNull(x)`**（语义同 **`isNumber`**，含 `NaN`）；**`arch-guard run --fix`** |
| `velaros/code-style/forbid-redundant-strict-literal-comparison` | `===` / `!==` 与 `undefined` / **`null`** / `true` / `false`；**以及 `typeof x ===/!== 'undefined'`（字符串）**；优先 **`isNull` / `isNotNull` / `isPresent`**（与 **`TypeGuards`** 同实现）、`Object.is`、宿主 **`globalThis` 绑定**（如 `fetch`，**非** extensions 注入名）、`??` / `!!`；**定义层**（typeGuards 等）见 **`SkippedFilePatterns`** |
| `velaros/code-style/forbid-raw-runtime-type-guards`     | 手写 `typeof …` 与 string literal 的 **`===`/`!==`/`==`/`!=`** 比较（primitive 为 **`'undefined'`** 时本条不修，由 **forbid-redundant-strict-literal-comparison** 等处理）、**`Array.isArray`**、**`typeof x === 'object' && x !== null`**；落入 **`prefer-is-plain-object`**、**`prefer-is-finite-number-guard`**、**`prefer-number-or-null-ternary`**、**`prefer-is-non-blank-string-guard`** 或 **`prefer-trimmed-string-or-empty-ternary`** 可一步收全段的子式本条 **退让**；其余 **否定 object** 修成 **`!isObject && !isNull`**（与 **`!x` / `x == null`** 等并写时多余 **`!isNull`** 由下条回收）；`arch-guard run --fix` |
| `velaros/code-style/forbid-global-this-velaros-globals` | 业务代码 **`globalThis.Log`** / **`globalThis.isString`** 等（与 **`extensions.ts`** 挂载的全局同名）；应 **直写 `Log` / `isString`**；**`TypeGuards`** 需 **`import`**；**`arch-guard run --fix`** 去掉 `globalThis.`；**豁免** `packages/core/src/extensions.ts`；**不**管宿主 API（如 **`globalThis.fetch`**） |
| `velaros/code-style/prefer-is-present-loose-nullish` | 任意 **`expr != null` / `expr == null`**（及与 **`null` / `undefined` 字面量的 **`==`/`!=`**）→ **`isPresent(expr)`** / **`!isPresent(expr)`**；**typeGuards** 等定义文件见 **`SkippedFilePatterns`**；**`arch-guard run --fix`** |
| `velaros/code-style/forbid-redundant-is-null-after-object-guard` | 同一顶层 `||` 链中，先前操作数已为假时能确定 `x` 非 null（`!x`、`x == null`、`x === null`、**`isNull(x)`**），则 `!isObject(x) && !isNull(x)`（或 `!isNull(x) && !isObject(x)`）里对 **`isNull` 的合取**冗余；`arch-guard run --fix` 可删去该半段 |
| `velaros/code-style/prefer-loose-optional`              | inline `T \| null` / `T \| undefined` (use `LooseOptional<T>`)                             |
| `velaros/code-style/canonical-coercion`                 | enforce front-end `!!` / `+` vs back-end `Boolean()` / `Number()`                          |
| `velaros/code-style/canonical-unknown-json-record`      | forbid local `asRecord`/`readRecord` clones; renderer imports these helpers via `@utils` barrel (`utils/index.ts` re-export only) |
| `velaros/code-style/forbid-classname-join-array`        | JSX `className={[\`a\`,\`b\`].join(' ')}` — use CSS Module / shared styles instead          |
| `velaros/code-style/forbid-manual-core-extensions-import` | forbid `@velaros/core/extensions` / `@shared/extensions` outside app entry allowlist — load once from canonical entry |
| `velaros/code-style/forbid-iszh-locale-copy-ternary`   | `isZh ? '…' : '…'` copy — use `useI18n().t(...)` + message tables                          |
| `velaros/code-style/prefer-table-branching`             | （建议 / `info`）同一 discriminant 的多个显式 `if (x === 'a') ...` 分支 → switch / table lookup；单个 guard/default 不提示 |
| `velaros/code-style/prefer-prototype-extensions`        | `.length` 空/非空比较（含 `> 0`、`!xs.length`）→ **`.isEmpty`** / **`!.isEmpty`**（可 `--fix`，`?.length` 除外） |
| `velaros/code-style/require-error-logging`              | silent `catch {}` blocks (must log, rethrow, or return an `ErrorResult`)                   |
| `velaros/code-style/forbid-field-remap`                 | manually copying ≥8 same-name fields from one object literal (use spread / a mapper file)  |
| `velaros/code-style/forbid-trivial-function-wrapper`     | （建议 / `info`）`export function f(x) { return g(x) }` 式纯透传 — 直调 `g` 或 `export { g as f }` |
| `velaros/code-style/prefer-meaningful-use-memo`          | （建议 / `info`）`useMemo(() => ({ ... }), deps)` / `useMemo(() => [ ... ], deps)` 只做轻量字面量装配且依赖较长时提示直接构造；真正需要引用稳定性时保留并说明 consumer 边界 |
| `velaros/code-style/require-chinese-comments`           | English prose in comments must be Chinese; string scanning is opt-in via `scanStrings`     |
| `velaros/code-style/require-class-comment`              | exported/API-surface classes need a Chinese doc-comment above                              |
| `velaros/code-style/require-public-method-comment`      | public methods on exported/API-surface classes need a Chinese doc-comment above            |
| `velaros/code-style/forbid-redundant-else-after-return` | `if (cond) return; else { ... }` → drop the `else`                                         |
| `velaros/code-style/forbid-single-property-conditional-spread` | `...(cond ? { field } : {})` → `field: toOptional(cond ? value : undefined)`；`arch-guard run --fix` |
| `velaros/code-style/forbid-useless-conditional`         | `cond ? true : false`, `if (cond) return true; return false` → boolean-preserving `!!cond` / `!cond`；`arch-guard run --fix` |
| `velaros/code-style/prefer-early-return`                | function bodies with deeply nested `if` (>4 levels) — refactor to guards                   |

All checks live in `src/checks/code-style/` as plain TypeScript `defineCheck` units. They share AST parsing through `_shared.ts` (cached via `context.cache.memo`), so total cost is one parse per file regardless of how many code-style rules are active.

### Global helpers from `extensions.ts`

After the app entry imports `@velaros/core/extensions` (or `@shared/extensions`), **`Log` / `isPresent` / `isNull` / `isNotNull` / … / `isFiniteNumber` / `trimmedStringOrEmpty` / `numberOrNull`**（与 **`TypeGuards` 导出的**同一组函数）、**`toNullable`**, **`toOptional`**, and **`mapDefined`**（nullish vs. `undefined`-only mapping; see `packages/core/src/utils/mapDefined.ts` for the canonical implementation and when to import instead of relying on the global） are available as **bare globals** in application code. The **`TypeGuards` namespace object** is not on `globalThis`; import it from `@velaros/core/typeGuards` when you need the namespace as a value. Do **not** prefix injected globals with **`globalThis.`** — **`velaros/code-style/forbid-global-this-velaros-globals`** enforces this (see table). **Host** bindings like **`globalThis.fetch`** / **`globalThis.window`** are unaffected.

`velaros/prompts/workspace-tool-name-references` protects workspace kernel tool descriptions from hard-coded tool ids and retired aliases such as `list_files`. Model-facing tool text should inject names from `WorkspaceKernelToolNames`, so the prompt surface follows the registry's single source of truth.

### Disabling a single code-style check

```ts
import { defineConfig } from '@velaros/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

export default defineConfig({
  plugins: [velaros()],
  rules: {
    'velaros/code-style/forbid-raw-timers': { severity: 'warning' },
    'velaros/code-style/require-class-comment': false,
  },
})
```

### Suppressing one section in a remaining monolithic legacy check

For the 5 legacy checks still bridged from `src/legacy/architecture*.mjs`, you can disable a single `report.section(...)` without touching the whole check:

```ts
rules: {
  'velaros/source-layer-boundaries': {
    suppressSections: ['Renderer IPC discipline'],
  },
}
```

Section titles match the strings passed to `report.section(...)` inside the corresponding `architecture*Checks.mjs`.

## Migration status

| original location                                                                                                                                                                                                                                                                                                        | status                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/checks/architecture*Checks.mjs`                                                                                                                                                                                                                                                                                 | retired; moved into this package                                                                                                                                  |
| `scripts/checks/architecture*Baseline.mjs` (7 files, ~2860 lines)                                                                                                                                                                                                                                                        | **deleted** — superseded by `.arch-guard/baseline.json`                                                                                                           |
| `scripts/checks/architectureCodeStyleChecks.mjs` (1807 lines, monolithic)                                                                                                                                                                                                                                                | **deleted** — replaced by granular `velaros/code-style/*` checks (see table above)                                                                               |
| `scripts/checks/architectureDocsChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by `src/checks/generic/docs/*` with VelarOS-tuned defaults                                                                                  |
| `scripts/checks/architectureI18nChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by `src/checks/generic/i18n/locale-key-parity`                                                                                             |
| `scripts/checks/architectureCommentDriftChecks.mjs`                                                                                                                                                                                                                                                                      | **deleted** — replaced by `src/checks/generic/comments/responsibility-comment-drift` (rule table now declared in `policies.ts`)                                   |
| `scripts/checks/architectureDuplicationChecks.mjs`                                                                                                                                                                                                                                                                       | **deleted** — replaced by core generic `duplication/cross-file` with VelarOS thresholds                                                                            |
| `architectureChecks.mjs` / `architectureRunner.mjs` / `architectureContext.mjs` / `architecture.mjs`                                                                                                                                                                                                                     | **deleted** — orchestration replaced by `@velaros/arch-guard` runner                                                                                              |
| `architectureModelChecks.mjs`, `architectureConfigChecks.mjs`, `architectureSharedCoreChecks.mjs`, `architectureStyleChecks.mjs`                                                                                                                                                                                         | **deleted** — replaced by native `src/checks/architecture/*` checks with the same rule ids                                                                         |
| `architectureIpcChecks.mjs`, `architectureSourceChecks.mjs`, `architecturePackageChecks.mjs`, `architectureRendererObjectAssemblyChecks.mjs`, `architectureRendererRegistryChecks.mjs`                                                                                                                                    | still bridged via `src/legacy-bridge.ts` — these are project-specific business rules with no generic equivalent and are queued for their own splits                |
