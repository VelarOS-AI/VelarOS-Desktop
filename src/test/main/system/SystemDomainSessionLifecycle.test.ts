/**
 * @test-meta
 * title: 系统会话生命周期
 * summary: 主进程 · 系统：验证删除 session 前会通知运行时清理关联资源。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemDomainService } from '../../../main/system/domain/Service'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'

function createSystemDomainServiceForTest(
  workspaceRootService: WorkspaceRootService
): SystemDomainService {
  return new SystemDomainService(
    workspaceRootService,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  )
}

test('SystemDomainService notifies session delete listeners before removing workspace roots', async () => {
  const workspaceRootService = new WorkspaceRootService()
  const service = createSystemDomainServiceForTest(workspaceRootService)
  workspaceRootService.addRoot('session-delete', '/repo/project-a')

  const observed: string[] = []
  service.addSessionDeleteListener(async (sessionId) => {
    observed.push(`${sessionId}:${workspaceRootService.listRoots(sessionId).length}`)
  })

  await service.deleteSession('session-delete')

  assert.deepEqual(observed, ['session-delete:1'])
  assert.deepEqual(workspaceRootService.listRoots('session-delete'), [])
})
