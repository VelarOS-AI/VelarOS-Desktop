import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { WorkspaceCollaborationCoordinator } from '@mods/project/main/collaboration'

void describe('workspace collaboration coordinator', () => {
  void test('the main agent registered by the execution runtime blocks undo / redo on its root while it runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-collaboration-'))
    try {
      const coordinator = new WorkspaceCollaborationCoordinator()
      // Platform 执行域登记主 Agent 只带执行资源 id，不带 rootPath。
      const actor = coordinator.registerActor({
        actorId: 'main-agent:session-a:execution-1',
        kind: 'main-agent',
        resourceId: root,
        sessionId: 'session-a',
        executionId: 'execution-1',
        status: 'active',
        summary: 'run',
      })
      const undo = {
        rootPath: root,
        operation: 'rollback file change transaction',
        sessionId: 'session-a',
        kinds: ['main-agent'] as const,
      }
      assert.throws(() => coordinator.assertNoActiveActors(undo), /协作冲突/u)
      // 别的会话的 Agent 不拦这个会话的撤销。
      assert.doesNotThrow(() =>
        coordinator.assertNoActiveActors({ ...undo, sessionId: 'session-b' })
      )

      actor.complete()
      assert.doesNotThrow(() => coordinator.assertNoActiveActors(undo))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
