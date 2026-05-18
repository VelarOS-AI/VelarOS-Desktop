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

- **VelarOS code-style pack** (22 granular checks under `velaros/code-style/*`) — see below.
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
  includeVelarosCodeStyleChecks: true, // 22 granular velaros/code-style/* checks
  bundleBuiltinChecks: false, // turn on the rest of the VelarOS-hosted policy packs
  enableDependencyVersionConsistency: true, // monorepo dependency version drift
})
```

Defaults are deliberately conservative: only the checks we KNOW carry their weight are turned on by default; the rest stay opt-in to avoid double-reporting. For backward compatibility, `includeProjectArchitectureChecks` follows `includeLegacyVelarosChecks` when omitted, so older configs that disable the legacy pack do not unexpectedly keep the migrated project-architecture rules enabled.

## VelarOS code-style pack

The old monolithic `velaros/code-style-guardrails` was split into 22 focused checks, each with its own id, baseline entries, and severity level — so you can disable / configure / explain them individually via `arch-guard explain <id>`.

| id                                                      | what it forbids / requires                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `velaros/code-style/forbid-console`                     | direct `console.*` outside the logger implementation                                       |
| `velaros/code-style/forbid-raw-timers`                  | direct `setTimeout` / `setInterval` / `requestAnimationFrame` outside `TimerScope`         |
| `velaros/code-style/forbid-double-as-any`               | `as any as T` double assertions (use `as unknown as T`)                                    |
| `velaros/code-style/forbid-nullish-churn`               | inline `?? null` / `?? undefined` / nullish ternary churn；归一成 `Nullable<T>` 时用全局 **`toNullable`**（全局 code-style 过滤会跳过 extensions 实现文件） |
| `velaros/code-style/forbid-redundant-strict-literal-comparison` | `===` / `!==` 与 `undefined` / **`null`** / `true` / `false`；**以及 `typeof x ===/!== 'undefined'`（字符串）**；优先 **`isNull` / `isNotNull` / `isPresent`**（与 **`TypeGuards`** 同实现）、`Object.is` / `globalThis.*` / `??` / `!!`（`packages/core/src/typeGuards.ts` 豁免底层实现） |
| `velaros/code-style/forbid-raw-runtime-type-guards`     | 手写 `typeof … ===/!== 'string'\|'number'\|…`（除已由上条覆盖的 `'undefined'`）、`Array.isArray`、`typeof x === 'object' && x !== null`；**后者优先合并为 `isObject(x)`**（不要单独把 `!== null` 改成 `isNotNull`）；`arch-guard run --fix` 可自动替换可判定场景（单独的 `typeof === 'object'` 仅报错、不修） |
| `velaros/code-style/prefer-loose-optional`              | inline `T \| null` / `T \| undefined` (use `LooseOptional<T>`)                             |
| `velaros/code-style/canonical-coercion`                 | enforce front-end `!!` / `+` vs back-end `Boolean()` / `Number()`                          |
| `velaros/code-style/canonical-unknown-json-record`      | forbid local `asRecord`/`readRecord` clones; renderer imports these helpers via `@utils` barrel (`utils/index.ts` re-export only) |
| `velaros/code-style/forbid-classname-join-array`        | JSX `className={[\`a\`,\`b\`].join(' ')}` — use CSS Module / shared styles instead          |
| `velaros/code-style/forbid-manual-core-extensions-import` | forbid `@velaros/core/extensions` / `@shared/extensions` outside app entry allowlist — load once from canonical entry |
| `velaros/code-style/forbid-iszh-locale-copy-ternary`   | `isZh ? '…' : '…'` copy — use `useI18n().t(...)` + message tables                          |
| `velaros/code-style/prefer-table-branching`             | （建议 / `info`）`if (x === 'a') ... else if ...` → ternary / switch / table lookup      |
| `velaros/code-style/prefer-prototype-extensions`        | `xs.length === 0` etc → `xs.isEmpty` from `extensions.ts`                                  |
| `velaros/code-style/require-error-logging`              | silent `catch {}` blocks (must log, rethrow, or return an `ErrorResult`)                   |
| `velaros/code-style/forbid-field-remap`                 | manually copying ≥8 same-name fields from one object literal (use spread / a mapper file)  |
| `velaros/code-style/forbid-trivial-function-wrapper`     | （建议 / `info`）`export function f(x) { return g(x) }` 式纯透传 — 直调 `g` 或 `export { g as f }` |
| `velaros/code-style/require-chinese-comments`           | English prose in comments must be Chinese; string scanning is opt-in via `scanStrings`     |
| `velaros/code-style/require-class-comment`              | exported/API-surface classes need a Chinese doc-comment above                              |
| `velaros/code-style/require-public-method-comment`      | public methods on exported/API-surface classes need a Chinese doc-comment above            |
| `velaros/code-style/forbid-redundant-else-after-return` | `if (cond) return; else { ... }` → drop the `else`                                         |
| `velaros/code-style/forbid-useless-conditional`         | `cond ? true : false`, `if (cond) return true; return false` → return the boolean directly |
| `velaros/code-style/prefer-early-return`                | function bodies with deeply nested `if` (>4 levels) — refactor to guards                   |

All checks live in `src/checks/code-style/` as plain TypeScript `defineCheck` units. They share AST parsing through `_shared.ts` (cached via `context.cache.memo`), so total cost is one parse per file regardless of how many code-style rules are active.

### Global helpers from `extensions.ts`

After the app entry imports `@velaros/core/extensions` (or `@shared/extensions`), `globalThis` exposes **`isPresent` / `isNull` / `isNotNull` / …**（与 **`TypeGuards`** 指向同一组函数）、**`TypeGuards`** 命名空间对象、**`toNullable`**, and **`mapDefined`** (nullish vs. `undefined`-only mapping; see `packages/core/src/utils/mapDefined.ts` for the canonical implementation and when to import instead of relying on the global).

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
| `scripts/checks/architectureCodeStyleChecks.mjs` (1807 lines, monolithic)                                                                                                                                                                                                                                                | **deleted** — split into 15 `velaros/code-style/*` checks + 3 new "elegance" checks                                                                               |
| `scripts/checks/architectureDocsChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by `src/checks/generic/docs/*` with VelarOS-tuned defaults                                                                                  |
| `scripts/checks/architectureI18nChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by `src/checks/generic/i18n/locale-key-parity`                                                                                             |
| `scripts/checks/architectureCommentDriftChecks.mjs`                                                                                                                                                                                                                                                                      | **deleted** — replaced by `src/checks/generic/comments/responsibility-comment-drift` (rule table now declared in `policies.ts`)                                   |
| `scripts/checks/architectureDuplicationChecks.mjs`                                                                                                                                                                                                                                                                       | **deleted** — replaced by core generic `duplication/cross-file` with VelarOS thresholds                                                                            |
| `architectureChecks.mjs` / `architectureRunner.mjs` / `architectureContext.mjs` / `architecture.mjs`                                                                                                                                                                                                                     | **deleted** — orchestration replaced by `@velaros/arch-guard` runner                                                                                              |
| `architectureModelChecks.mjs`, `architectureConfigChecks.mjs`, `architectureSharedCoreChecks.mjs`, `architectureStyleChecks.mjs`                                                                                                                                                                                         | **deleted** — replaced by native `src/checks/architecture/*` checks with the same rule ids                                                                         |
| `architectureIpcChecks.mjs`, `architectureSourceChecks.mjs`, `architecturePackageChecks.mjs`, `architectureRendererObjectAssemblyChecks.mjs`, `architectureRendererRegistryChecks.mjs`                                                                                                                                    | still bridged via `src/legacy-bridge.ts` — these are project-specific business rules with no generic equivalent and are queued for their own splits                |
