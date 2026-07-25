# System Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement main-process OS notifications for system tools, scheduled tasks, and non-foreground managed agent executions.

**Architecture:** Add a main-process `SystemNotificationService` as the single outlet. Persist one advanced runtime setting, expose one system tool, and call the service from scheduled task and managed execution terminal paths.

**Tech Stack:** TypeScript, Electron `Notification`, Bun tests, existing VelarOS config/tool/scheduler/execution services.

---

### Task 1: Notification Types And Config

**Files:**
- Modify: `packages/core/src/types/system.ts`
- Modify: `packages/core/src/types/system.d.ts`
- Modify: `packages/core/src/constants/config.ts`
- Modify: `packages/core/src/constants/config.js`
- Modify: `src/main/config/Schema.ts`
- Modify: `src/main/config/Normalizer.ts`
- Test: `src/test/system/systemNotificationConfig.test.ts`

- [ ] **Step 1: Write failing config tests**

```ts
import { test, expect } from 'bun:test'
import { DefaultSystemConfig } from '@velaros-ai/core/constants/config'
import { ConfigNormalizer } from '../../main/config/Normalizer'

test('system notifications default to enabled', () => {
  expect(DefaultSystemConfig.advancedRuntime.systemNotificationsEnabled).toBe(true)
})

test('config normalizer preserves system notification setting', () => {
  const normalizer = new ConfigNormalizer()
  expect(
    normalizer.normalizeStore({
      system: { advancedRuntime: { systemNotificationsEnabled: false } },
    }).system.advancedRuntime.systemNotificationsEnabled
  ).toBe(false)
})
```

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/system/systemNotificationConfig.test.ts`
Expected: FAIL because `systemNotificationsEnabled` does not exist.

- [ ] **Step 3: Implement config field**

Add `systemNotificationsEnabled: boolean` to the runtime type, persisted schema, default config, JS mirror, and normalizer.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/system/systemNotificationConfig.test.ts`
Expected: PASS.

### Task 2: Main-Process Notification Service

**Files:**
- Create: `src/main/system/notifications/SystemNotificationService.ts`
- Test: `src/test/system/SystemNotificationService.test.ts`

- [ ] **Step 1: Write failing service tests**

Test disabled, app-focused, invalid title, send failure, and successful send by injecting focus/notification dependencies.

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/system/SystemNotificationService.test.ts`
Expected: FAIL because the service file does not exist.

- [ ] **Step 3: Implement service**

Create an injectable `SystemNotificationService` that reads config, checks focus, validates/truncates fields, calls an injected notification factory, and returns typed results without throwing for delivery failures.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/system/SystemNotificationService.test.ts`
Expected: PASS.

### Task 3: System Tool Wiring

**Files:**
- Modify: `src/main/tools/context/SystemContextTypes.ts`
- Modify: `src/main/agent/context/SystemTools.ts`
- Modify: `src/main/tools/collections/builtin/SystemUtility.tool.ts`
- Test: `src/test/system/sendSystemNotificationTool.test.ts`

- [ ] **Step 1: Write failing tool tests**

Test `send_system_notification` rejects blank titles and passes valid title/body/urgency to `ctx.system.sendNotification` with `source: 'tool'`.

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/system/sendSystemNotificationTool.test.ts`
Expected: FAIL because the tool is not exported.

- [ ] **Step 3: Implement tool and context API**

Extend `ToolSystemApi` with `sendNotification`, adapt `SystemToolContext`, and add `send_system_notification` to `systemUtilityTools`.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/system/sendSystemNotificationTool.test.ts`
Expected: PASS.

### Task 4: Scheduled Task Notifications

**Files:**
- Modify: `src/main/scheduler/ScheduledTaskService.ts`
- Modify: `src/main/bootstrap/Composition.ts`
- Test: `src/test/main/scheduler/ScheduledTaskNotification.test.ts`

- [ ] **Step 1: Write failing scheduler tests**

Inject a notification service into `ScheduledTaskService`, run a due task, and assert completion notification is attempted after run status is recorded. Also assert notification failure does not change run status.

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/main/scheduler/ScheduledTaskNotification.test.ts`
Expected: FAIL because `ScheduledTaskService` has no notification option.

- [ ] **Step 3: Implement scheduler notification hook**

Add optional notification dependency and call it after finished runs are recorded and next run is advanced.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/main/scheduler/ScheduledTaskNotification.test.ts`
Expected: PASS.

### Task 5: Managed Execution Notifications

**Files:**
- Modify: `src/main/execution/domain/ManagedExecutionRunner.ts`
- Modify: `src/main/execution/domain/ExecutionService.ts`
- Modify: `src/main/execution/Runtime.ts`
- Test: `src/test/main/execution/ManagedExecutionNotification.test.ts`

- [ ] **Step 1: Write failing execution tests**

Instantiate `ManagedExecutionRunner` with a notification hook and assert terminal non-foreground executions notify on completed/failed while foreground chat executions are suppressed by source profile/session classification.

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/main/execution/ManagedExecutionNotification.test.ts`
Expected: FAIL because no notification hook exists.

- [ ] **Step 3: Implement execution notification hook**

Add optional `notifyExecutionTerminal` dependency to the runner/service. Notify only for managed executions classified as non-foreground/background.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/main/execution/ManagedExecutionNotification.test.ts`
Expected: PASS.

### Task 6: Settings UI

**Files:**
- Modify: `src/renderer/src/hooks/app/provider/useSystemConfigActions.ts`
- Modify: `src/renderer/src/hooks/settings/useSystemSettings.ts`
- Modify: `src/renderer/src/components/settings/sections/SystemSettingsSection.tsx`
- Modify: `src/renderer/src/i18n/messages/en-US.ts`
- Modify: `src/renderer/src/i18n/messages/zh-CN.ts`
- Test: `src/test/renderer/systemNotificationSettings.test.ts`

- [ ] **Step 1: Write failing settings tests**

Test `useSystemSettings` exposes system notification label/hint/value and that toggling calls `setAdvancedRuntimeConfig({ systemNotificationsEnabled })`.

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/renderer/systemNotificationSettings.test.ts`
Expected: FAIL because the settings model lacks the switch.

- [ ] **Step 3: Implement settings row**

Add the setting to the hook return type, render a `Switch` in advanced runtime, and add English/Chinese copy.

- [ ] **Step 4: Run test to verify pass**

Run: `bun test src/test/renderer/systemNotificationSettings.test.ts`
Expected: PASS.

### Task 7: Final Verification

**Files:**
- Inspect: `git diff`

- [ ] **Step 1: Run focused tests**

Run all tests added by this plan.

- [ ] **Step 2: Run typecheck**

Run: `bun run typecheck`

- [ ] **Step 3: Run changed architecture gate**

Run: `bun run scripts:run check:architecture:changed`

- [ ] **Step 4: Run diff whitespace check**

Run: `git diff --check`
