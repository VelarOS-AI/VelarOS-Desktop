# IPC Runtime Validation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add runtime validation for high-risk IPC requests and reject high-risk IPC calls from non-main renderer frames.

**Architecture:** Keep registration centralized in `src/main/ipc/Base.ts`. Add a zod-backed high-risk request schema registry in `src/main/ipc/RequestValidation.ts`, and call it from every `IpcEndpoint` registration path before handlers receive arguments.

**Tech Stack:** Electron IPC events, `@electron-toolkit/typed-ipc`, `zod` 4, Bun tests, existing `AppError`/`Result` error wrapping.

---

### Task 1: Sender Frame Enforcement

**Files:**

- Modify: `src/main/ipc/SenderSecurity.ts`
- Test: `src/test/main/ipc/IpcSenderSecurity.test.ts`

- [x] **Step 1: Write the failing tests**

```ts
test('high risk IPC channels reject subframe renderer origins even when same origin', () => {
  const topFrame = { url: 'http://localhost:5173/index.html' }

  assert.throws(
    () =>
      assertTrustedIpcSender(
        IpcChannel.Workspace_ProjectRunCommand,
        {
          senderFrame: {
            url: 'http://localhost:5173/widget.html',
            top: topFrame,
          },
          sender: { getURL: () => topFrame.url },
        },
        { trustedOrigins: TrustedOrigins }
      ),
    /拒绝非主 frame/
  )
})

test('high risk IPC channels accept the trusted main renderer frame', () => {
  const mainFrame = { url: 'http://localhost:5173/index.html' }
  assert.doesNotThrow(() =>
    assertTrustedIpcSender(
      IpcChannel.Workspace_ProjectRunCommand,
      {
        senderFrame: { ...mainFrame, top: mainFrame },
        sender: { getURL: () => mainFrame.url },
      },
      { trustedOrigins: TrustedOrigins }
    )
  )
})
```

- [x] **Step 2: Run tests to verify failure**

Run: `bun test src/test/main/ipc/IpcSenderSecurity.test.ts`

Expected: the subframe test fails because `assertTrustedIpcSender` does not inspect frame ancestry yet.

- [x] **Step 3: Implement main-frame validation**

Update the event-like type to allow `senderFrame.top`, add an `isMainFrame` helper, and make high-risk channels require `senderFrame === senderFrame.top` when `top` is available. Throw `AppError('FORBIDDEN', '拒绝非主 frame 调用高危 IPC channel', { channel })` for subframes.

- [x] **Step 4: Run tests to verify pass**

Run: `bun test src/test/main/ipc/IpcSenderSecurity.test.ts`

Expected: all sender security tests pass.

### Task 2: High-Risk Request Schema Registry

**Files:**

- Create: `src/main/ipc/RequestValidation.ts`
- Test: `src/test/main/ipc/IpcRequestValidation.test.ts`

- [x] **Step 1: Write failing tests**

```ts
test('validates object payloads for high risk file and command IPC channels', () => {
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.Workspace_ProjectRunCommand, [
      { sessionId: 's1', projectRoot: '/repo', command: 'git status --short' },
    ]),
    [{ sessionId: 's1', projectRoot: '/repo', command: 'git status --short' }]
  )

  assert.throws(
    () =>
      validateIpcRequestArgs(IpcChannel.Workspace_ProjectRunCommand, [
        { sessionId: 's1', projectRoot: '/repo' },
      ]),
    /Invalid IPC request payload/
  )
})

test('validates tuple payloads for config and memory IPC channels', () => {
  assert.deepEqual(validateIpcRequestArgs(IpcChannel.Memory_SetArchived, ['id-1', true]), [
    'id-1',
    true,
  ])

  assert.throws(
    () => validateIpcRequestArgs(IpcChannel.Config_Set, ['system', { unexpected: true }]),
    /Invalid IPC request payload/
  )
})

test('leaves unregistered low risk channels unchanged', () => {
  const args = [{ anything: true }]
  assert.equal(validateIpcRequestArgs(IpcChannel.App_OpenWorkbenchWindow, args), args)
})
```

- [x] **Step 2: Run tests to verify failure**

Run: `bun test src/test/main/ipc/IpcRequestValidation.test.ts`

Expected: test file fails because `RequestValidation.ts` does not exist.

- [x] **Step 3: Implement schema registry**

Create `validateIpcRequestArgs(channel, args)` with zod schemas for P0/P1 high-risk channels:

- Workbench file mutation: save, create, rename, move, delete.
- Workbench execution: run command, terminal start/input/stop.
- System file/path/checkpoint/git/workspace/background mutations already present in `HighRiskRendererIpcChannels`.
- Config set tuple.
- Execution input/guidance/confirmation/abort/relay.
- Scheduler create/update/delete/run/generate.
- Memory upsert/approve/create/delete/reindex/archive.
- DevWorkbench create/update/append/abort/init and worktree deletion.

Keep schemas structural and conservative: require command/file/session identifiers, validate primitive types and known string unions, allow optional fields where existing handlers already do.

- [x] **Step 4: Run tests to verify pass**

Run: `bun test src/test/main/ipc/IpcRequestValidation.test.ts`

Expected: all request validation tests pass.

### Task 3: Wire Validation Into IPC Endpoint

**Files:**

- Modify: `src/main/ipc/Base.ts`
- Test: `src/test/main/ipc/IpcEndpointValidation.test.ts`

- [x] **Step 1: Write failing integration tests**

```ts
test('handleResult validates high risk payload before invoking handler', async () => {
  const result = await invokeRegisteredHandler(
    IpcChannel.Workspace_ProjectRunCommand,
    trustedEvent(),
    {
      sessionId: 's1',
      projectRoot: '/repo',
    }
  )

  assert.equal(result.ok, false)
  assert.match(result.error.message, /Invalid IPC request payload/)
  assert.equal(handlerCalls, 0)
})

test('handleRaw rejects invalid high risk payload before invoking handler', async () => {
  await assert.rejects(
    () =>
      invokeRegisteredHandler(IpcChannel.Execution_ProvideInput, trustedEvent(), {
        sessionId: 's1',
      }),
    /Invalid IPC request payload/
  )
  assert.equal(handlerCalls, 0)
})
```

- [x] **Step 2: Run tests to verify failure**

Run: `bun test src/test/main/ipc/IpcEndpointValidation.test.ts`

Expected: test file fails because endpoint does not invoke request validation.

- [x] **Step 3: Implement unified validation calls**

In `handleResult`, `handleRaw`, `handleSync`, and `handleSyncResult`, call `validateIpcRequestArgs(channel, args)` after `assertTrustedIpcSender` and pass the validated args to the handler.

- [x] **Step 4: Run tests to verify pass**

Run: `bun test src/test/main/ipc/IpcEndpointValidation.test.ts`

Expected: endpoint tests pass.

### Task 4: Focused Verification

**Files:**

- Modify only if tests or typecheck reveal issues.

- [x] **Step 1: Run focused IPC tests**

Run: `bun test src/test/main/ipc/IpcSenderSecurity.test.ts src/test/main/ipc/IpcRequestValidation.test.ts src/test/main/ipc/IpcEndpointValidation.test.ts`

Expected: pass.

- [x] **Step 2: Run node typecheck**

Run: `bun run scripts:run typecheck:node`

Expected: pass.

Observed: fails on existing `picomatch` type errors in `packages/arch-guard/src/utils/glob.ts`
and `packages/workspace/src/utils/glob.ts`; no IPC files are reported.

- [x] **Step 3: Run changed architecture check**

Run: `bun run scripts:run check:architecture:changed`

Expected: pass.

Observed: fails on existing package script, renderer settings, renderer IPC facade, and main
filesystem-boundary violations outside the IPC change set; no IPC files are reported after the
`RequestValidation.ts` `.isEmpty` style fix.

- [x] **Step 4: Check diff hygiene**

Run: `git diff --check`

Expected: no whitespace errors.
