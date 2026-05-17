# @velaros/arch-guard-velaros

> VelarOS Desktop arch-guard plugin — injects project paths, layer rules, forbidden imports, comment-drift rules and project-specific checks into `@velaros/arch-guard`.

## Responsibility

This package is the **project-specific** half of the arch-guard split:

- `@velaros/arch-guard` — portable engine + generic rule packs.
- `@velaros/arch-guard-velaros` — VelarOS coordinates: paths, aliases, layer definitions, forbidden import map, package contract values, comment-drift rule table, and project-specific architecture / code-style checks.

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

- **VelarOS code-style pack** (15 granular checks under `velaros/code-style/*`) — see below.
- **9 project-specific architecture checks** (IPC, renderer registries, object assembly, renderer styles, model provider bindings, centralized runtime config, shared/core single source, publishable package boundaries, source layer boundaries) — still bridged from `src/legacy/architecture*.mjs` until those are also split.
- **6 generic check pack instances** with VelarOS-tuned defaults: `docs/markdown-link-integrity`, `docs/markdown-path-lowercase`, `docs/module-docs-index`, `i18n/locale-key-parity`, `comments/responsibility-comment-drift`, `duplication/cross-file`.
- **1 generic monorepo health check**: `packages/dependency-version-consistency`.
- **defaults** for every other generic check (forbidden imports, layer boundaries, README sections, etc.) — turn them on by passing `bundleBuiltinChecks: true` once you're ready.
- **validate** hook that fails fast when `rootDir` is missing.

## Plugin options

```ts
velaros({
  includeLegacyVelarosChecks: true, // 9 remaining historical project-specific checks
  includeVelarosCodeStyleChecks: true, // 15 granular velaros/code-style/* checks
  bundleBuiltinChecks: false, // turn on the rest of the arch-guard generic packs
  enableDependencyVersionConsistency: true, // monorepo dependency version drift
})
```

Defaults are deliberately conservative: only the checks we KNOW carry their weight are turned on by default; the rest stay opt-in to avoid double-reporting.

## VelarOS code-style pack

The old monolithic `velaros/code-style-guardrails` was split into 16 focused checks, each with its own id, baseline entries, and severity level — so you can disable / configure / explain them individually via `arch-guard explain <id>`.

| id                                                      | what it forbids / requires                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `velaros/code-style/forbid-console`                     | direct `console.*` outside the logger implementation                                       |
| `velaros/code-style/forbid-raw-timers`                  | direct `setTimeout` / `setInterval` / `requestAnimationFrame` outside `TimerScope`         |
| `velaros/code-style/forbid-double-as-any`               | `as any as T` double assertions (use `as unknown as T`)                                    |
| `velaros/code-style/forbid-nullish-churn`               | `?? null`, `?? undefined`, `x == null ? null : x` and friends                              |
| `velaros/code-style/prefer-loose-optional`              | inline `T \| null` / `T \| undefined` (use `LooseOptional<T>`)                             |
| `velaros/code-style/canonical-coercion`                 | enforce front-end `!!` / `+` vs back-end `Boolean()` / `Number()`                          |
| `velaros/code-style/prefer-table-branching`             | `if (x === 'a') ... else if (x === 'b') ...` chains → ternary / switch / table lookup      |
| `velaros/code-style/prefer-prototype-extensions`        | `xs.length === 0` etc → `xs.isEmpty` from `extensions.ts`                                  |
| `velaros/code-style/require-error-logging`              | silent `catch {}` blocks (must log, rethrow, or return an `ErrorResult`)                   |
| `velaros/code-style/forbid-field-remap`                 | manually copying ≥8 same-name fields from one object literal (use spread / a mapper file)  |
| `velaros/code-style/require-chinese-comments`           | English prose in comments / string literals must be Chinese                                |
| `velaros/code-style/require-class-comment`              | every `class` declaration needs a Chinese doc-comment above                                |
| `velaros/code-style/require-public-method-comment`      | every public class method needs a Chinese doc-comment above                                |
| `velaros/code-style/forbid-redundant-else-after-return` | `if (cond) return; else { ... }` → drop the `else`                                         |
| `velaros/code-style/forbid-useless-conditional`         | `cond ? true : false`, `if (cond) return true; return false` → return the boolean directly |
| `velaros/code-style/prefer-early-return`                | function bodies with deeply nested `if` (>4 levels) — refactor to guards                   |

All checks live in `src/checks/code-style/` as plain TypeScript `defineCheck` units. They share AST parsing through `_shared.ts` (cached via `context.cache.memo`), so total cost is one parse per file regardless of how many code-style rules are active.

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

For the 9 legacy checks still bridged from `src/legacy/architecture*.mjs`, you can disable a single `report.section(...)` without touching the whole check:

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
| `scripts/checks/architectureDocsChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by generic `docs/*` pack with VelarOS-tuned defaults                                                                                       |
| `scripts/checks/architectureI18nChecks.mjs`                                                                                                                                                                                                                                                                              | **deleted** — replaced by generic `i18n/locale-key-parity`                                                                                                        |
| `scripts/checks/architectureCommentDriftChecks.mjs`                                                                                                                                                                                                                                                                      | **deleted** — replaced by generic `comments/responsibility-comment-drift` (rule table now declared in `policies.ts`)                                              |
| `scripts/checks/architectureDuplicationChecks.mjs`                                                                                                                                                                                                                                                                       | **deleted** — replaced by generic `duplication/cross-file` with VelarOS thresholds                                                                                |
| `architectureChecks.mjs` / `architectureRunner.mjs` / `architectureContext.mjs` / `architecture.mjs`                                                                                                                                                                                                                     | **deleted** — orchestration replaced by `@velaros/arch-guard` runner                                                                                              |
| `architectureIpcChecks.mjs`, `architectureSourceChecks.mjs`, `architecturePackageChecks.mjs`, `architectureRendererObjectAssemblyChecks.mjs`, `architectureRendererRegistryChecks.mjs`, `architectureModelChecks.mjs`, `architectureConfigChecks.mjs`, `architectureSharedCoreChecks.mjs`, `architectureStyleChecks.mjs` | still bridged via `src/legacy-bridge.ts` — these are project-specific business rules with no generic equivalent (~3500 lines) and are queued for their own splits |
