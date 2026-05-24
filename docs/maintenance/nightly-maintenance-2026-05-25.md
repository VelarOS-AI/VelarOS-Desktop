# Nightly Maintenance 2026-05-25 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run one Pull Request sized maintenance pass from `main` that finds a concrete code-health failure, fixes it, documents it, and leaves follow-up review notes.

**Architecture:** This pass starts from the project quality gates instead of broad speculative rewrites. The first failure is isolated to renderer component-library metadata, so the code change stays in the component-library registry and generated API artifact without changing runtime component behavior.

**Tech Stack:** Bun, TypeScript, React, Electron, component-library registry, Superpowers verification workflow.

---

## Branch

- Branch: `agent/nightly-maintenance-20260525`
- PR title: `Nightly maintenance: code health fixes 2026-05-25`

## Severity Triage

- P0: Build or quality gate fails on a clean branch.
- P1: Runtime bug, data loss risk, broken IPC/tool/agent execution path.
- P2: Maintainability, architecture drift, duplicated logic, stale docs.
- P3: Small style cleanup with low behavior risk.

## Group 1: Component Library Public API Coverage

**Files:**

- Modify: `packages/ui-foundation/src/layout/HoverRevealRow.tsx`
- Modify: `src/renderer/src/features/componentLibrary/registry/entries/foundation/layout-primitives.entry.tsx`
- Generate: `src/renderer/src/features/componentLibrary/generated/componentApi.generated.ts`

- [x] **Step 1: Reproduce baseline failure**

Run: `bun run check`

Observed: `check:component-library` failed because public component `HoverRevealRow` had no `apiComponents` coverage in the component-library registry.

- [x] **Step 2: Trace root cause**

`packages/ui-foundation/src/index.ts` exports `HoverRevealRow`; `scripts/generateComponentApi.mjs` requires every public component with generated props rows to be named in a registry entry `apiComponents` array. `layout-primitives.entry.tsx` already owns layout primitives but did not list `HoverRevealRow`.

Regenerating the API rows revealed a linked portability issue: `HoverRevealRow.revealPaddingLeft` used `React.CSSProperties['paddingLeft']`, which TypeScript rendered into a local absolute `node_modules/.bun/csstype` import in generated docs.

- [x] **Step 3: Implement minimal fix**

Add `HoverRevealRow` to the layout primitives registry entry name, usage/avoid guidance, and `apiComponents`.

Narrow `revealPaddingLeft` to `number | string` so the generated public API is stable across developer machines while preserving current call sites that pass numeric indentation.

- [x] **Step 4: Regenerate API rows**

Run: `bun run scripts:run component-library:api`

Observed: generated 75 component API entries and refreshed `src/renderer/src/features/componentLibrary/generated/componentApi.generated.ts`.

- [x] **Step 5: Verify quality gates**

Run: `bun run scripts:run check:component-library`

Observed: generated 75 component API entries and reported `Component library docs freshness: no public component source changes found.`

Run after prop type cleanup: `bun run scripts:run check:component-library`

Observed: generated 75 component API entries and reported `Component library docs freshness: 1 changed public component(s) have matching docs/API updates.`

Run broader checks as time allows: `bun run check`.

Observed: `bun run check` now passes `check:component-library` and then fails in existing `check:architecture` violations outside this group.

Run: `bun run typecheck`

Observed: passed.

Run: `bun run lint`

Observed: failed with existing repository-wide lint issues, including import sorting, restricted package side-effect imports, unused variables, and array type style issues outside this group.

Run: `bun test`

Observed: 953 pass, 15 fail. Failures are in existing renderer rich-output/tool summary tests, memory promotion metadata, git parser rename parsing, browser session manager Electron session mock handling, and chat execution coordinator team routing tests.

Run: `git diff --check`

Observed: passed.

## Findings

- The repository already has a strong guardrail for public UI primitives: public exports must have component-library API coverage.
- The baseline branch failed that guardrail before any code edits, so this pass prioritizes fixing the quality gate before deeper architecture work.
- Regenerating the component API also refreshed stale prop rows for existing public components such as button hover background and popover viewport padding props.
- The newly generated `HoverRevealRow` API initially included a local absolute path for `csstype`; the public prop type needed a stable primitive alias before committing generated docs.

## Fixed

- `HoverRevealRow` is now registered as part of the layout primitives component-library entry.
- Its API rows were regenerated so the component-library page can display props metadata.
- `HoverRevealRow.revealPaddingLeft` now uses a stable `number | string` public type, avoiding machine-local paths in generated API docs.

## Needs Human Review

- Confirm whether `HoverRevealRow` should remain grouped under `Layout primitives` or receive a dedicated example/entry later. The current fix follows the smallest existing pattern because it is a layout primitive exported from `@velaros/ui-foundation`.
- Consider a follow-up visual fixture for hover/focus reveal behavior if this component becomes a documented design pattern rather than an implementation helper.
- `bun run scripts:run check:architecture:fix` currently applies broad unrelated fixes and produced an invalid edit in `BrowserScreenshotGroup.tsx`; those auto-fix outputs were reverted from this branch. The remaining architecture/style violations should be handled as a separate maintenance group after reviewing the fixer behavior.
- Full verification is not green yet. Remaining blockers are pre-existing, repository-wide `check:architecture`, lint, and test failures that were not caused by this component-library metadata fix.
- PR publication is blocked in this environment: `git push -u origin agent/nightly-maintenance-20260525` cannot read GitHub HTTPS credentials, and the installed GitHub app does not have access to `Error-Zhang/VelarOS-Desktop`.
