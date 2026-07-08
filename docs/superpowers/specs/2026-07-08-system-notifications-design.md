# System Notifications Design

## Status

Approved for implementation on 2026-07-08.

## Goal

Add a system-level notification capability that can alert the user through the operating system when VelarOS background work needs attention and the user is not currently focused on VelarOS.

## User Decision

Use a main-process `SystemNotificationService` as the only notification outlet. The service owns the durable setting, focus checks, Electron OS notification calls, click handling, and fallback behavior. System workspace tools, scheduled tasks, and background Codex/Agent execution events call this service instead of calling Electron directly.

## Scope

The first implementation covers:

- A settings switch in System -> Advanced runtime.
- A system workspace tool that lets the agent send a short OS notification when there is a clear user-facing reason.
- Automatic OS notifications for scheduled task completion/failure.
- Automatic OS notifications for background Codex/Agent execution completion/failure.
- Suppression when any VelarOS window is focused.
- Safe fallback when notifications are disabled, unsupported, denied, or fail.

The first implementation does not cover:

- Per-task notification rules.
- Rich action buttons inside notifications.
- Deep linking to a specific task run or thread from the OS notification.
- Cross-device or cloud push notifications.

## Product Behavior

System notifications are enabled by default. They only surface outside the app:

- If a VelarOS window is focused, the service suppresses the OS notification and returns a structured suppression reason.
- If no VelarOS window is focused, the service sends an OS notification.
- Clicking the notification focuses the main VelarOS window. Deep routing can be added later without changing callers.

The setting copy should describe the behavior as "Notify me through the operating system when background work finishes while I am in another app." The Chinese copy should carry the same meaning without promising per-task routing.

## Architecture

### `SystemNotificationService`

Create a main-process service, for example `src/main/system/notifications/SystemNotificationService.ts`.

Responsibilities:

- Read `configService.systemConfig.advancedRuntime.systemNotificationsEnabled`.
- Determine whether VelarOS is currently focused using Electron window state, not renderer state.
- Send Electron `Notification` instances with short title/body fields.
- Focus the main window when a notification is clicked.
- Return a typed result for every request.
- Never throw for normal delivery failures; convert them to `sent: false` results.

Suggested request shape:

```ts
export type SystemNotificationSource =
  | 'tool'
  | 'scheduled-task'
  | 'background-execution'

export type SystemNotificationUrgency = 'normal' | 'attention'

export interface SystemNotificationRequest {
  title: string
  body?: string
  source: SystemNotificationSource
  urgency?: SystemNotificationUrgency
  focusMainWindowOnClick?: boolean
}

export interface SystemNotificationResult {
  sent: boolean
  suppressedReason:
    | null
    | 'disabled'
    | 'app-focused'
    | 'unsupported'
    | 'permission-denied'
    | 'invalid-request'
    | 'send-failed'
  message: string
}
```

Validation should keep notifications compact:

- `title` is required after trim.
- `title` is capped to a small length such as 120 characters.
- `body` is optional and capped to a small length such as 500 characters.
- Empty or invalid requests return `invalid-request`.

### Focus Detection

The first focus rule should be simple and deterministic:

```ts
const isVelarOSFocused = BrowserWindow.getAllWindows().some((window) =>
  !window.isDestroyed() && window.isFocused()
)
```

This answers the product need: if the user is looking at VelarOS, do not duplicate in-app status with an OS notification. A future version can add true frontmost application inspection if the product needs to distinguish hidden/minimized states more aggressively.

### Settings

Add `systemNotificationsEnabled: boolean` to `SystemAdvancedRuntimeConfig`.

Persist it through:

- `packages/core/src/types/system.ts`
- generated `.d.ts` if this repo maintains checked-in declarations
- `packages/core/src/constants/config.ts`
- `src/main/config/Schema.ts`
- `src/main/config/Normalizer.ts`
- `src/renderer/src/hooks/app/provider/useSystemConfigActions.ts`
- `src/renderer/src/hooks/settings/useSystemSettings.ts`
- `src/renderer/src/components/settings/sections/SystemSettingsSection.tsx`
- `src/renderer/src/i18n/messages/en-US.ts`
- `src/renderer/src/i18n/messages/zh-CN.ts`

Default: `true`.

The renderer should use the existing System settings row pattern and `Switch`, not a new custom settings surface.

### System Workspace Tool

Add `send_system_notification` to the system-control tool collection.

Tool behavior:

- Available in the system workspace through existing tool-space policy.
- Calls `ctx.system.sendNotification(...)`.
- Returns the service result directly.
- Suitable for reminders, background work completion, blocked execution, or user attention needs.
- Forbidden for routine progress spam, long summaries, or asking questions that should use existing user-action cards.

Tool arguments:

```ts
{
  title: string
  body?: string
  urgency?: 'normal' | 'attention'
}
```

The tool sets `source: 'tool'` internally. The agent should not choose arbitrary source ids.

### Scheduled Task Integration

Hook after each scheduled task run finishes, after run status is recorded. This keeps notification delivery out of scheduling correctness.

Suggested event text:

- Success title: `Scheduled task completed`
- Failure/skipped title: `Scheduled task needs attention`
- Body: task name plus a short detail when available.

Scheduled task notification failures must not change the task run status.

### Background Codex/Agent Execution Integration

Hook at the central execution lifecycle boundary rather than per renderer component. The natural seam is the main-process execution service or the event/lifecycle place that already observes completion/failure for managed background executions.

Behavior:

- Only notify for executions that are not directly foreground chat interactions.
- Notify on completed, failed, or blocked terminal states.
- Do not include long model output. Keep body to the session/thread title and final status.

If implementation discovers there is not a clean single lifecycle seam, add a small adapter at the nearest central event bus boundary and document the gap in the implementation plan before touching multiple call sites.

## Error Handling And Fallback

The service should not make notification delivery a hard dependency.

- Setting disabled: return `disabled`.
- App focused: return `app-focused`.
- Electron notifications unsupported: return `unsupported`.
- OS permission denied or unavailable: return `permission-denied`.
- Constructor/show failure: return `send-failed`.

Callers should log debug/warn information when useful, but should not surface delivery failure as task or execution failure.

## Security And Abuse Controls

- Keep the tool in `system-control`, not general chat utilities.
- Validate and truncate title/body.
- Do not allow arbitrary notification actions or shell commands from notification click handlers.
- Do not let model-provided data choose deep routes in the first version.
- Do not use OS-level screen/window inspection beyond Electron app focus in the first version.

## Testing

Focused tests should cover:

- Config default and normalization preserve `systemNotificationsEnabled`.
- Renderer settings model exposes the new switch and persists changes.
- `SystemNotificationService` returns `disabled` when the switch is off.
- `SystemNotificationService` returns `app-focused` when a VelarOS window is focused.
- `SystemNotificationService` returns `sent: true` when enabled, supported, and unfocused.
- `send_system_notification` validates input and returns service results.
- Scheduled task completion calls the notification service without affecting run status if notification delivery fails.
- Background execution lifecycle calls the notification service only for non-foreground terminal events.

Use dependency injection for Electron notification and focus probes so unit tests do not require real OS notifications.

## Implementation Notes

- Keep notification routing in main process code only.
- Extend `ToolSystemApi` with `sendNotification`.
- Adapt `SystemToolContext` to call the domain/service method.
- Keep the renderer setting as a thin config write, matching existing advanced runtime switches.
- Preserve the current dirty-tree boundaries: do not refactor unrelated settings or scheduler files while adding this feature.
