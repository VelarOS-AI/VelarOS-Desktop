import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'
import { IpcChannel } from '@velaros/ipc'

import { validateIpcRequestArgs } from '../../../../../apps/desktop/src/main/ipc/RequestValidation'
import { ProjectSurfaceService } from '../../../../../apps/desktop/src/main/workspace/project/Service'

const ProjectRoot = '/tmp/project-surface-validation'
const SessionId = 'project-session'

const ProjectRequests = [
  [IpcChannel.Workspace_ProjectListDirectory, { projectRoot: ProjectRoot }],
  [IpcChannel.Workspace_ProjectReadFile, { projectRoot: ProjectRoot, path: 'README.md' }],
  [IpcChannel.Workspace_ProjectSearchEntries, { projectRoot: ProjectRoot, query: 'request' }],
  [IpcChannel.Workspace_ProjectSearchContent, { projectRoot: ProjectRoot, query: 'request' }],
  [IpcChannel.Workspace_ProjectSyncCodeGraph, { projectRoot: ProjectRoot }],
  [
    IpcChannel.Workspace_ProjectRunCommand,
    { projectRoot: ProjectRoot, command: 'git status --short' },
  ],
] as const

void describe('Desktop 项目侧栏 IPC 请求校验', () => {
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
