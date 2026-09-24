import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import { IpcChannel } from '@velaros/ipc'

import { validateIpcRequestArgs } from '../../../../../src/main/platform/adapters/ipc/requestSchemas'
import { ProjectSurfaceService } from '@mods/project/main/project/Service'

const ProjectRoot = '/tmp/project-surface-validation'
const SessionId = 'project-session'

const ProjectRequests = [
  [IpcChannel.Project_ListDirectory, { projectRoot: ProjectRoot }],
  [IpcChannel.Project_ReadFile, { projectRoot: ProjectRoot, path: 'README.md' }],
  [IpcChannel.Project_SearchEntries, { projectRoot: ProjectRoot, query: 'request' }],
  [IpcChannel.Project_SearchContent, { projectRoot: ProjectRoot, query: 'request' }],
  [IpcChannel.Project_SyncCodeGraph, { projectRoot: ProjectRoot }],
] as const

void describe('Desktop 项目侧栏 IPC 请求校验', () => {
  void test('命令取消与快照恢复要求会话，恢复游标必须是非负整数', () => {
    assert.throws(
      () => validateIpcRequestArgs(IpcChannel.Project_CancelCommand, [{ runId: 'run' }] as never),
      /Invalid IPC request payload/
    )
    assert.throws(
      () =>
        validateIpcRequestArgs(IpcChannel.Project_GetCommandRun, [
          { sessionId: SessionId, afterSequence: -1 },
        ] as never),
      /Invalid IPC request payload/
    )
    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Project_CancelCommand, [
        { sessionId: SessionId, runId: 'run' },
      ] as never)
    )
    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Project_GetCommandRun, [
        { sessionId: SessionId, acknowledgeSequence: 2 },
      ] as never)
    )
  })
  for (const [channel, request] of ProjectRequests) {
    void test(`${channel} 要求显式会话与项目根`, () => {
      assert.throws(
        () => validateIpcRequestArgs(channel, [request] as never),
        /Invalid IPC request payload/
      )

      assert.doesNotThrow(() =>
        validateIpcRequestArgs(channel, [{ ...request, sessionId: SessionId }] as never)
      )
    })
  }

  void test('运行命令要求显式会话，但允许主进程解析系统执行根', () => {
    assert.throws(
      () =>
        validateIpcRequestArgs(IpcChannel.Project_RunCommand, [
          { command: 'git status --short' },
        ] as never),
      /Invalid IPC request payload/
    )

    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Project_RunCommand, [
        { sessionId: SessionId, command: 'git status --short' },
      ] as never)
    )
    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Project_RunCommand, [
        { sessionId: SessionId, projectRoot: ProjectRoot, command: 'git status --short' },
      ] as never)
    )
  })
})

void describe('Desktop 项目侧栏服务授权', () => {
  void test('在访问文件系统前拒绝未绑定到会话的项目根', async () => {
    const service = new ProjectSurfaceService(
      {} as never,
      { hasKnownUserRoot: () => false } as never
    )

    await assert.rejects(
      service.readFile({
        sessionId: SessionId,
        projectRoot: ProjectRoot,
        path: 'README.md',
      }),
      (error: unknown) => error instanceof AppError && error.code === 'PERMISSION'
    )
  })

  void test('运行命令时仍拒绝显式传入的未授权项目根', async () => {
    const service = new ProjectSurfaceService(
      {} as never,
      { hasKnownUserRoot: () => false } as never
    )

    await assert.rejects(
      service.runCommand({
        sessionId: SessionId,
        projectRoot: ProjectRoot,
        command: 'git status --short',
      }),
      (error: unknown) => error instanceof AppError && error.code === 'PERMISSION'
    )
  })

  void test('已授权项目根可以读取聊天侧栏的只读文件', async () => {
    const projectRoot = process.cwd()
    const service = new ProjectSurfaceService(
      {} as never,
      {
        hasKnownUserRoot: (sessionId: string, root: string) =>
          sessionId === SessionId && root === projectRoot,
      } as never
    )

    const result = await service.readFile({
      sessionId: SessionId,
      projectRoot,
      path: 'package.json',
    })

    assert.equal(result.path, 'package.json')
    assert.match(result.content, /"name": "velaros-desktop"/)
  })
})
