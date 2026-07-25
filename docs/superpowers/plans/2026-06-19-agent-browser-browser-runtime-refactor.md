# Agent Browser Browser Runtime Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Absorb the useful parts of the local `agent-browser` clone into VelarOS by moving the browser system toward a shared ref-based browser protocol that can support both embedded Electron WebView and a future external browser host.

**Architecture:** Keep `@velaros-ai/browser-tools` as the agent-facing tool surface. Add ref-aware browser targets, compact page snapshots, and target-action failure semantics first, then move Electron-specific page control behind a driver boundary so `WebViewDriver` and `ExternalBrowserDriver` can share the same upper runtime contract.

**Tech Stack:** TypeScript, Electron `webContents`, Chromium CDP via `webContents.debugger`, Bun test, existing `BrowserSessionActionQueue`, existing browser workspace artifacts.

---

## File Structure

- Modify `packages/core/src/types/system.ts`
  - Add optional browser target refs, page snapshot types, and target-action failure metadata.
- Modify `packages/browser-runtime/src/types.ts`
  - Mirror package-local browser types used by script builders.
- Modify `packages/browser-tools/src/Target.ts`
  - Let browser tool input accept `ref` as a first-class target locator.
- Modify `packages/browser-runtime/src/BrowserInspectionScriptBuilder.ts`
  - Generate stable-per-inspection `@eN` refs and a compact snapshot while preserving existing actions, links, and form fields.
- Modify `packages/browser-runtime/src/BrowserTargetActionScriptBuilder.ts`
  - Resolve targets by ref-backed selector metadata and fail early when another element covers the target click point.
- Modify `packages/browser-runtime/src/ElectronBrowserRuntime.ts`
  - Store the latest inspection ref map per session, hydrate ref-only target actions before executing, and clear stale refs after navigation-like mutations.
- Modify `packages/browser-runtime/src/index.ts`
  - Export any new small helpers if tests need direct access.
- Test `src/test/tools/collections/BrowserTools.test.ts`
  - Verify `browser_perform_target_action` accepts ref-only target hints and passes refs to the runtime.
- Test `src/test/main/infrastructure/browser/ElectronBrowserRuntime.test.ts`
  - Add focused tests for ref map hydration once the existing test harness imports extensions.
- Create focused tests under `src/test/main/infrastructure/browser/` for pure script behavior where practical.

## Agent-Browser Features To Port

- Ref notation: use `@e1`, `@e2`, and allow bare `e1`/`ref=e1` normalization where user input reaches target hints.
- Ref lifecycle: refs are owned by the latest inspection/snapshot for a session and are cleared after navigation or click-settle.
- Snapshot compaction: return a compact, model-readable tree alongside the existing JSON inspection payload.
- Covered-click detection: click actions should not dispatch when `elementFromPoint` shows a banner/modal/sticky element would receive the click.
- Trust boundary: page content is data, not instructions. Tool descriptions should steer models toward snapshot/action loops and away from following page-injected instructions.
- Driver path: do not embed the Rust CLI. Preserve VelarOS session/workspace/tool-space ownership and prepare a host driver seam for future external Chromium control.

## Task 1: Ref-Aware Target Contract

**Files:**
- Modify: `packages/core/src/types/system.ts`
- Modify: `packages/browser-runtime/src/types.ts`
- Modify: `packages/browser-tools/src/Target.ts`
- Test: `src/test/tools/collections/BrowserTools.test.ts`

- [ ] **Step 1: Write the failing test**

Add a test to `src/test/tools/collections/BrowserTools.test.ts` that calls `browser_perform_target_action` with `target: { ref: '@e3' }` and asserts the runtime receives the ref.

- [ ] **Step 2: Run the test to verify RED**

Run:

```bash
bun --conditions=source test src/test/tools/collections/BrowserTools.test.ts --filter "accepts ref-only browser targets"
```

Expected: FAIL because `browserTargetHintSchema` rejects ref-only targets.

- [ ] **Step 3: Implement ref in the target contract**

Add `ref?: Nullable<string>` to both `BrowserElementTargetHint` interfaces. Update `browserTargetHintSchema` to accept `ref`, require it as a valid locator, and normalize it into the runtime target.

- [ ] **Step 4: Run the test to verify GREEN**

Run:

```bash
bun --conditions=source test src/test/tools/collections/BrowserTools.test.ts --filter "accepts ref-only browser targets"
```

Expected: PASS.

## Task 2: Inspection Snapshot And Ref Generation

**Files:**
- Modify: `packages/core/src/types/system.ts`
- Modify: `packages/browser-runtime/src/types.ts`
- Modify: `packages/browser-runtime/src/BrowserInspectionScriptBuilder.ts`
- Modify: `packages/browser-runtime/src/ElectronBrowserRuntime.ts`

- [ ] **Step 1: Write the failing runtime test**

Add a test that stubs `executeJavaScript` to return an inspection containing targets with refs, calls `inspectPage`, and asserts `ElectronBrowserRuntime` stores those refs for a later target action.

- [ ] **Step 2: Run the test to verify RED**

Run:

```bash
bun --conditions=source test src/test/main/infrastructure/browser/ElectronBrowserRuntime.test.ts --filter "hydrates ref-only target actions"
```

Expected: FAIL because no ref map exists.

- [ ] **Step 3: Generate refs in inspection**

In `BrowserInspectionScriptBuilder`, assign `@eN` refs to links, actions, and form fields. Include a compact `snapshot` property with lines such as `@e3 [button] "Sign in"` while preserving existing `headings`, `links`, `actions`, and `formFields`.

- [ ] **Step 4: Store and hydrate refs in runtime**

In `ElectronBrowserRuntime`, collect refs from inspection targets into a per-session map. Before `performTargetAction`, if `options.target.ref` is present, merge the stored target into the action target so ref-only calls work.

- [ ] **Step 5: Run the test to verify GREEN**

Run:

```bash
bun --conditions=source test src/test/main/infrastructure/browser/ElectronBrowserRuntime.test.ts --filter "hydrates ref-only target actions"
```

Expected: PASS.

## Task 3: Covered-Click Detection

**Files:**
- Modify: `packages/core/src/types/system.ts`
- Modify: `packages/browser-runtime/src/types.ts`
- Modify: `packages/browser-runtime/src/BrowserTargetActionScriptBuilder.ts`

- [ ] **Step 1: Write the failing script-builder test**

Add a test that asserts the generated target-action script includes a hit-test branch returning `failureReason: "covered"` and `blockedBy`.

- [ ] **Step 2: Run the test to verify RED**

Run:

```bash
bun --conditions=source test src/test/main/infrastructure/browser/BrowserTargetActionScriptBuilder.test.ts
```

Expected: FAIL because the current script dispatches `element.click()` without a blocker check.

- [ ] **Step 3: Implement blocker detection**

Before click dispatch, scroll the target into view, compute its center, call `document.elementFromPoint`, and return a structured failure when the hit element is not the target, a descendant, an ancestor, or an associated label/control.

- [ ] **Step 4: Run the test to verify GREEN**

Run:

```bash
bun --conditions=source test src/test/main/infrastructure/browser/BrowserTargetActionScriptBuilder.test.ts
```

Expected: PASS.

## Task 4: Driver Boundary Scaffold

**Files:**
- Create: `packages/browser-runtime/src/BrowserHostDriver.ts`
- Modify: `packages/browser-runtime/src/ElectronBrowserRuntime.ts`
- Test: `src/test/main/infrastructure/browser/BrowserHostDriver.test.ts`

- [ ] **Step 1: Write the failing type-level test**

Add a test or typecheck fixture proving a WebView-backed driver can expose `evaluate`, `sendCdp`, `capturePage`, and input dispatch without the caller touching raw `electron.WebContents`.

- [ ] **Step 2: Implement the minimal driver interface**

Create a small interface and a WebContents adapter. Do not migrate every runtime method in one step; migrate new ref/snapshot code first and leave existing methods on `ElectronBrowserRuntime` until the seam is stable.

- [ ] **Step 3: Verify**

Run browser-runtime typecheck:

```bash
bun run --cwd packages/browser-runtime typecheck
```

Expected: PASS.

## Task 5: External Browser Preparation

**Files:**
- Create: `packages/browser-runtime/src/ExternalBrowserDriver.ts`
- Create: `packages/browser-runtime/src/BrowserDriverOptions.ts`
- Modify: `packages/browser-runtime/src/index.ts`

- [ ] **Step 1: Add a non-functional external driver contract**

Define the launch/connect options needed for a future external Chromium window: profile root, headed mode, CDP endpoint, viewport, and session id.

- [ ] **Step 2: Keep the runtime explicit**

The external driver must throw a clear `NOT_IMPLEMENTED` error for execution methods until the UI and process lifecycle are wired. Do not silently fall back to WebView.

- [ ] **Step 3: Verify**

Run:

```bash
bun run --cwd packages/browser-runtime typecheck
```

Expected: PASS.

## Verification Strategy

- Focused browser tests after each task.
- `bun run --cwd packages/browser-tools typecheck`
- `bun run --cwd packages/browser-runtime typecheck`
- `bun run scripts:run typecheck:node`
- `bun run scripts:run check:architecture:changed` once the changed files are stable. Current clean-head baseline already fails due unrelated existing tool-boundary violations, so final reporting must distinguish touched-file failures from repo baseline failures.

