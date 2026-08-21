# Session Tool Allocator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-conversation tool allocator control plane that grants the main model a bounded working tool set while keeping a small resident baseline and an explicit request/list interface.

**Architecture:** Keep the existing ToolOS, access decisions, run profiles, and `ToolRegistry.toAiTools()` as the hard execution boundary. Add a deterministic `SessionToolAllocator` in `packages/agent-runtime` that receives every turn's catalog facts and optional main-model requests, returns leases, prevents repeated unresolved requests, and feeds granted categories/tool names into `CapabilityRunPlanner`. The allocator also has an async advisor seam for a future independent AI tool-allocator session; advisor output is treated as a suggestion and is still sanitized by runtime registration, role allow-list, workspace-root checks, and repeated-request fuse behavior.

**Tech Stack:** Bun tests, TypeScript, existing VelarOS `AgentRunPlan`, `CodingSessionTracker`, ToolOS category metadata, builtin tool collection.

---

### Task 1: Allocator Lease Model

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/SessionToolAllocator.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Test: `src/test/main/agent/control-plane/SessionToolAllocator.test.ts`

- [x] Write tests for baseline resident tools, granted categories, unavailable requests, and repeated-request fuse.
- [x] Run `bun test src/test/main/agent/control-plane/SessionToolAllocator.test.ts` and confirm the missing module failure.
- [x] Implement the minimal deterministic allocator.
- [x] Re-run the focused allocator test until green.

### Task 2: Run Plan Integration

**Files:**
- Modify: `packages/agent-runtime/src/agent/SoloRunPlanPreparer.ts`
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Modify: `packages/agent-runtime/src/agent/CodingSessionTracker.ts`
- Modify: `src/main/tools/context/CodingSessionTypes.ts`
- Test: `src/test/main/agent/SoloRunPlanPreparer.test.ts`
- Test: `src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts`

- [x] Add tests showing allocator-granted categories/tool names are included before tool exposure budgeting.
- [x] Run the focused tests and confirm failures.
- [x] Thread `toolAllocator` input through `prepareSoloRunPlanForTurn()` and SoloLoop.
- [x] Merge allocator grants into enabled categories and budget override tool names while preserving run-profile budgeting.
- [x] Re-run the focused tests until green.

### Task 3: Main-Model Request/List Tools

**Files:**
- Modify: `src/main/tools/collections/builtin/Categories.tool.ts`
- Modify: `packages/core/src/constants/residentTools.ts`
- Modify: `packages/core/src/constants/toolMetadataCatalog.ts`
- Test: `src/test/tools/collections/BuiltinTools.test.ts`

- [x] Add schema tests for `tool_request` and `tool_list_names`.
- [x] Run `bun test src/test/tools/collections/BuiltinTools.test.ts` and confirm failures.
- [x] Implement `tool_request` as the main-model application interface and `tool_list_names` as a compact catalog-name view.
- [x] Add both tools to the resident baseline while keeping old ToolOS kernel tools available for allocator/control paths.
- [x] Re-run the focused builtin tool tests until green.

### Task 4: Verification

**Files:**
- Run focused tests for changed control-plane and builtin tool behavior.

- [x] Run `bun test src/test/main/agent/control-plane/SessionToolAllocator.test.ts`.
- [x] Run `bun test src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts`.
- [x] Run `bun test src/test/main/agent/SoloRunPlanPreparer.test.ts`.
- [x] Run `bun test src/test/tools/collections/BuiltinTools.test.ts`.
- [x] Report any broader verification not run.

### Task 5: Async Advisor Seam

**Files:**
- Modify: `packages/agent-runtime/src/agent/control-plane/SessionToolAllocator.ts`
- Modify: `packages/agent-runtime/src/agent/SoloRunPlanPreparer.ts`
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Test: `src/test/main/agent/control-plane/SessionToolAllocator.test.ts`
- Test: `src/test/main/agent/SoloRunPlanPreparer.test.ts`

- [x] Add a red test proving the allocator calls an advisor every turn, even without explicit queued requests.
- [x] Pass the full runtime catalog payload to advisor, including uncompressed tool descriptions and input schemas.
- [x] Make allocator planning async and keep deterministic fallback when no advisor is configured or advisor fails.
- [x] Sanitize advisor category/tool grants through the same runtime, role, workspace, and fuse boundaries.
- [x] Thread `describeToolInputSchema()` through run-plan preparation so advisor sees real tool input schemas.
- [x] Re-run focused allocator/run-plan tests and node typecheck.

### Task 6: Model-Backed Advisor Wiring

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/ToolAllocatorModelAdvisor.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Modify: `packages/agent-runtime/src/agent/SoloRunPlanPreparer.ts`
- Test: `src/test/main/agent/control-plane/ToolAllocatorModelAdvisor.test.ts`
- Test: `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
- Test: `src/test/main/agent/SoloRunPlanPreparer.test.ts`

- [x] Add a model-backed advisor that uses a separate tool-allocator prompt and private decision history.
- [x] Keep every turn's latest full catalog/schema payload uncompressed for the advisor.
- [x] Avoid storing previous full catalog payloads in advisor history; keep prior allocator decisions as the separate context.
- [x] Wire SoloLoop so each session owns one advisor and every main-model turn configures it with the current `LanguageModel`.
- [x] Allow tests to inject a fake advisor without network calls.
- [x] Split advisor-visible catalog from runtime-grant catalog so catalog-only tools can be inspected but cannot be leased when unavailable.
- [x] Emit lightweight turn-context telemetry for advisor/grant/deny/fuse state without persisting full catalog payloads.
- [x] Log advisor fallback errors at run-plan time so failed model-allocator calls have a durable debug anchor.
