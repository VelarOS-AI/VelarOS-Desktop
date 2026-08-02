# Bundled Skills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a small set of non-deletable VelarOS system skills while preserving the existing file-style user skill workflow.

**Architecture:** Add a `BundledSkillProvider` beside the existing role and file providers. Bundled skills use `sourceKind: builtin`, are visible as skill pages and selectable by id, but are not automatically injected unless selected; role identity skills keep explicit `autoInject` behavior.

**Tech Stack:** Electron main process, TypeScript, Bun tests, existing `AgentSkillRepository`, `SkillIpc`, Settings UI, and prompt skill page index.

---

### Task 1: Injection Semantics

**Files:**
- Modify: `src/main/agent/skills/AgentSkillProvider.ts`
- Modify: `src/main/agent/skills/AgentSkillRepository.ts`
- Modify: `src/main/agent/skills/BuiltinRole.ts`
- Test: `src/test/main/agent/skills/BundledSkillProvider.test.ts`

- [x] Add internal `autoInject` metadata to skill definitions.
- [x] Keep role identity skills auto-injected.
- [x] Ensure system bundled skills are readable and selectable but not injected by default.

### Task 2: Bundled Skill Catalog

**Files:**
- Create: `src/main/agent/skills/BundledSkillCatalog.ts`
- Create: `src/main/agent/skills/BundledSkillProvider.ts`
- Create: `src/main/agent/skills/bundled/findSkills.ts`
- Create: `src/main/agent/skills/bundled/skillVetter.ts`
- Create: `src/main/agent/skills/bundled/scheduledTaskCreator.ts`
- Test: `src/test/main/agent/skills/BundledSkillCatalog.test.ts`

- [x] Add `find-skills`, `skill-vetter`, and `scheduled-task-creator`.
- [x] Write scheduled-task creator content for VelarOS `propose_scheduled_task`.
- [x] Assert scheduled-task creator does not use AirJelly-only widget flow.

### Task 3: Runtime And UI Wiring

**Files:**
- Modify: `src/main/execution/Runtime.ts`
- Modify: `src/main/agent/skills/Ipc.ts`
- Modify: `src/main/bootstrap/IpcAdapters.ts`
- Modify: `packages/core/src/types/skill.ts`
- Modify: `packages/agent-runtime/src/prompts/segments/task.ts`
- Modify: `src/renderer/src/hooks/settings/useSkillMarketplaceSettings.ts`
- Modify: `src/renderer/src/components/settings/sections/SkillSettingsPanel.tsx`
- Modify: `src/renderer/src/i18n/messages/en-US.ts`
- Modify: `src/renderer/src/i18n/messages/zh-CN.ts`

- [x] Register bundled skills in the execution runtime.
- [x] Include bundled skills in skill IPC lists and reads.
- [x] Prevent delete/reveal operations for bundled skills.
- [x] Show bundled skills as built-in in Settings.
- [x] Make builtin non-role skill pages appear in the prompt skill index.

### Task 4: Verification

**Commands:**
- [x] `bun test src/test/main/agent/skills/BundledSkillCatalog.test.ts src/test/main/agent/skills/BundledSkillProvider.test.ts`
- [x] `bun test src/test/main/agent/skills/AgentSkillRepository.test.ts src/test/main/agent/skills/SkillFileStore.test.ts src/test/main/agent/skills/SkillMarketClient.test.ts`
- [x] `bun test src/test/renderer/components/SkillSettingsPanelLayout.test.ts src/test/renderer/hooks/composerSlashSkillMenu.pure.test.ts`
- [x] `bun run scripts:run typecheck:node`
- [x] `bun run scripts:run typecheck:web`

### Task 5: Second Built-In Skill Batch

**Files:**
- Modify: `src/main/agent/skills/BundledSkillCatalog.ts`
- Create: `src/main/agent/skills/bundled/toolCapabilityRouter.ts`
- Create: `src/main/agent/skills/bundled/workspaceChangePlanner.ts`
- Create: `src/main/agent/skills/bundled/bugReproDebugger.ts`
- Create: `src/main/agent/skills/bundled/scheduledTaskManager.ts`
- Create: `src/main/agent/skills/bundled/browserWorkspaceOperator.ts`
- Create: `src/main/agent/skills/bundled/officeArtifactOperator.ts`
- Create: `src/main/agent/skills/bundled/computerUseOperator.ts`
- Test: `src/test/main/agent/skills/BundledSkillCatalog.test.ts`
- Test: `src/test/main/agent/skills/BundledSkillProvider.test.ts`

- [x] Add VelarOS-native system runbook skills for tool routing, workspace changes, bug debugging, existing scheduled task management, browser workspace operation, Office artifacts, and Computer Use.
- [x] Keep each skill concise, Chinese, and specific to VelarOS system tools rather than third-party agent platforms.
- [x] Assert the expanded catalog contains stable ids and no AirJelly-only flow strings.

### Task 6: Prompt Feature Skill Injection

**Files:**
- Modify: `src/main/agent/skills/AgentSkillProvider.ts`
- Modify: `src/main/agent/skills/AgentSkillRepository.ts`
- Modify: `src/main/agent/skills/BundledSkillCatalog.ts`
- Modify: `src/main/agent/skills/BundledSkillProvider.ts`
- Modify: `src/main/agent/RoleRegistry.ts`
- Modify: `src/main/agent/AgentRoleEngine.ts`
- Modify: `src/main/agent/AgentRunner.ts`
- Modify: `packages/agent-runtime/src/agent/RoleTypes.ts`
- Modify: `packages/agent-runtime/src/agent/SoloProfile.ts`
- Test: `src/test/main/agent/skills/AgentSkillRepository.test.ts`
- Test: `src/test/main/agent/skills/BundledSkillProvider.test.ts`

- [x] Add internal `autoInjectPromptFeatures` metadata to skill definitions.
- [x] Inject feature-bound skills when the current `promptFeatures` snapshot contains a matching feature.
- [x] Bind Office prompt features to `office-artifact-operator`.
- [x] Bind `computer-use` to `computer-use-operator`.
- [x] Pass `promptFeatures` through role resolution and solo profile resolution.
- [x] Preserve existing behavior: bundled skills are not injected unless selected or feature-triggered.

### Task 7: Second Batch Verification

**Commands:**
- [x] `bun test src/test/main/agent/skills/BundledSkillCatalog.test.ts src/test/main/agent/skills/BundledSkillProvider.test.ts src/test/main/agent/skills/AgentSkillRepository.test.ts`
- [x] `bun test src/test/main/agent/skills/SkillFileStore.test.ts src/test/main/agent/skills/SkillMarketClient.test.ts src/test/renderer/components/SkillSettingsPanelLayout.test.ts src/test/renderer/hooks/composerSlashSkillMenu.pure.test.ts`
- [x] `bun run scripts:run typecheck:node`
- [x] `bun run scripts:run typecheck:web`
- [x] `bun run scripts:run check:architecture:changed` (ran; still blocked by pre-existing dirty-tree architecture failures)

### Task 8: Workspace-Scoped Built-In Skills

**Files:**
- Modify: `src/main/agent/skills/AgentSkillProvider.ts`
- Modify: `src/main/agent/skills/AgentSkillRepository.ts`
- Modify: `src/main/agent/skills/BundledSkillCatalog.ts`
- Modify: `src/main/agent/skills/BundledSkillProvider.ts`
- Modify: `src/main/agent/AgentSurfaceProfile.ts`
- Modify: `src/main/agent/AgentRunner.ts`
- Modify: `src/main/agent/RoleRegistry.ts`
- Modify: `src/main/agent/AgentRoleEngine.ts`
- Modify: `src/main/agent/context/ToolContext.ts`
- Modify: `packages/agent-runtime/src/agent/RoleTypes.ts`
- Modify: `packages/agent-runtime/src/agent/SoloProfile.ts`
- Test: `src/test/main/agent/skills/AgentSkillRepository.test.ts`
- Test: `src/test/main/agent/skills/BundledSkillProvider.test.ts`

- [x] Add optional `workspaceSpaces` metadata to skill definitions.
- [x] Filter descriptor listing, selected/manual injection, prompt-feature auto-injection, and tool-read by the active workspace space.
- [x] Pass active workspace space from surface run policy into role resolution and tool context reads.
- [x] Scope `bug-repro-debugger` and `workspace-change-planner` to project workspaces.
- [x] Scope `office-artifact-operator`, `computer-use-operator`, and `scheduled-task-manager` to system workspaces.
- [x] Scope `browser-workspace-operator` to browser workspaces.
- [x] Keep `find-skills`, `skill-vetter`, `scheduled-task-creator`, and `tool-capability-router` universal.
- [x] Require matching workspace scope before Office/Computer Use prompt features can auto-inject their skills.

### Task 9: Workspace Scope Verification

**Commands:**
- [x] `bun test src/test/main/agent/skills/AgentSkillRepository.test.ts src/test/main/agent/skills/BundledSkillProvider.test.ts`
- [x] `bun test src/test/main/agent/skills/BundledSkillCatalog.test.ts src/test/main/agent/skills/BundledSkillProvider.test.ts src/test/main/agent/skills/AgentSkillRepository.test.ts src/test/main/agent/skills/SkillFileStore.test.ts src/test/main/agent/skills/SkillMarketClient.test.ts src/test/renderer/components/SkillSettingsPanelLayout.test.ts src/test/renderer/hooks/composerSlashSkillMenu.pure.test.ts`
- [x] `bun run scripts:run typecheck:node`
- [x] `rg "AirJelly|scheduled_task_create_form|create_scheduled_task|ui:show_widget" src/main/agent/skills/bundled src/main/agent/skills/BundledSkillCatalog.ts` (no matches)
- [x] `bun run scripts:run typecheck:web` (ran; blocked by unrelated `TasksPagePresentation.tsx` missing `getScheduledTaskModelSummary`)
- [x] `git diff --check` (ran; blocked by unrelated blank line at EOF in `src/test/main/agent/CodingContextPolicy.test.ts`)
- [x] `bun run scripts:run check:architecture:changed` (ran; blocked by existing dirty-tree architecture violations outside the new skill scope)
