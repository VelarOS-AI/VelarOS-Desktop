/**
 * @test-meta
 * title: IPC 请求载荷运行时校验
 * summary: 主进程 · IPC：验证高危 IPC channel 的 zod 结构校验 registry。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import { hasIpcRequestSchema, validateIpcRequestArgs } from '../../../main/ipc/RequestValidation'
import { listHighRiskRendererIpcChannels } from '../../../main/ipc/SenderSecurity'

test('validates object payloads for high risk file and command IPC channels', () => {
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.Workbench_SaveFile, [
      { projectRoot: '/repo', path: 'src/a.ts', content: 'x' },
    ]),
    [{ projectRoot: '/repo', path: 'src/a.ts', content: 'x' }]
  )

  assert.throws(
    () =>
      validateIpcRequestArgs(IpcChannel.Workbench_RunCommand, [{ projectRoot: '/repo' }] as any),
    /Invalid IPC request payload/
  )
})

test('validates tuple payloads for config and memory IPC channels', () => {
  assert.deepEqual(validateIpcRequestArgs(IpcChannel.Config_Set, ['system', {}] as any), [
    'system',
    {},
  ])
  assert.deepEqual(validateIpcRequestArgs(IpcChannel.Memory_SetArchived, ['id-1', true]), [
    'id-1',
    true,
  ])

  assert.throws(
    () => validateIpcRequestArgs(IpcChannel.Config_Set, ['unknown-config-key', {}] as any),
    /Invalid IPC request payload/
  )
  assert.throws(
    () => validateIpcRequestArgs(IpcChannel.Memory_SetArchived, ['id-1', 'true'] as any),
    /Invalid IPC request payload/
  )
})

test('allows optional request payloads used by session-resolved system channels', () => {
  assert.equal(
    IpcChannel.System_InitializeWorkspaceGitRepository,
    'system:initialize-workspace-git-repository'
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_SetSystemWorkspaceActive, [] as any),
    []
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_CommitWorkspaceGitChanges, [] as any),
    []
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_InitializeWorkspaceGitRepository, [
      { sessionId: 'session-1' },
    ] as any),
    [{ sessionId: 'session-1' }]
  )
})

test('accepts current high risk DTO shapes for system and memory mutations', () => {
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_InstallTool, [{ suggestionId: 'ripgrep' }]),
    [{ suggestionId: 'ripgrep' }]
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_RestoreWorkspaceCheckpoint, [
      { sessionId: 'session-1', snapshot: {} },
    ] as any),
    [{ sessionId: 'session-1', snapshot: {} }]
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.System_TerminateBackgroundTask, [
      { taskId: 'task-1', force: true },
    ]),
    [{ taskId: 'task-1', force: true }]
  )
  assert.deepEqual(
    validateIpcRequestArgs(IpcChannel.Memory_DeleteAfterCheckpoint, [
      { sessionId: 'session-1', workspaceContextId: 'ctx-1', cutoffTimestamp: 2_000 },
    ]),
    [{ sessionId: 'session-1', workspaceContextId: 'ctx-1', cutoffTimestamp: 2_000 }]
  )
})

test('leaves unregistered low risk channels unchanged', () => {
  const args = [{ anything: true }]
  assert.equal(validateIpcRequestArgs(IpcChannel.App_OpenWorkbenchWindow, args as any), args)
})

test('all high risk renderer IPC channels have a request schema', () => {
  const missing = listHighRiskRendererIpcChannels().filter(
    (channel) => !hasIpcRequestSchema(channel)
  )
  assert.deepEqual(missing, [])
})
