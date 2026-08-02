import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DesktopProjectAuthorization,
  type DesktopProjectAuthorizationRootPort,
} from '../../../../../apps/desktop/src/main/workspace/domain/ProjectAuthorization'

function createRootPort(input: {
  activeRoot: Nullable<string>
  executionRoot?: string
}): DesktopProjectAuthorizationRootPort {
  return {
    findProjectRootForPath: (_sessionId, path) =>
      path.startsWith('/repo/') || path === '/repo' ? '/repo' : null,
    getActiveRootPath: () => input.activeRoot,
    getExecutionRootPath: () => {
      if (!input.executionRoot) throw new Error('no execution root')
      return input.executionRoot
    },
    resolveProjectAuthorizationRootPath: (_sessionId, path) => path ?? '/repo',
    resolveWorkspaceRootPath: (_sessionId, path) =>
      path?.startsWith('/') ? path : `/repo/${path ?? ''}`.replace(/\/$/u, ''),
  }
}

void describe('DesktopProjectAuthorization', () => {
  void test('authorizes mutations inside the active or injected execution root', async () => {
    const authorization = new DesktopProjectAuthorization()
    const activeDecision = await authorization
      .build({
        sessionId: 'session-1',
        codingSession: { getActiveCapabilityScope: () => 'project' },
        workspaceRootService: createRootPort({
          activeRoot: '/repo',
          executionRoot: '/scratch',
        }),
      })
      .prepareProjectMutation({
        operation: 'write',
        targetPath: '/repo/src/index.ts',
      })

    assert.equal(activeDecision.approved, true)
    assert.equal(activeDecision.alreadyAuthorized, true)
    assert.equal(activeDecision.switched, false)
    assert.equal(activeDecision.authorizationScope, 'project')

    const executionDecision = await authorization
      .build({
        sessionId: 'session-2',
        workspaceRootService: createRootPort({
          activeRoot: null,
          executionRoot: '/scratch',
        }),
      })
      .prepareProjectMutation({
        operation: 'write',
        targetPath: '/scratch/artifacts/report.md',
      })

    assert.equal(executionDecision.approved, true)
  })

  void test('rejects cross-project mutation without exposing a workspace switch path', async () => {
    const decision = await new DesktopProjectAuthorization()
      .build({
        sessionId: 'session-1',
        codingSession: { getActiveCapabilityScope: () => 'system' },
        workspaceRootService: createRootPort({
          activeRoot: '/repo',
          executionRoot: '/scratch',
        }),
      })
      .prepareProjectMutation({
        operation: 'write',
        targetPath: '/other-project/file.ts',
      })

    assert.equal(decision.approved, false)
    assert.equal(decision.switched, false)
    assert.equal(decision.rejectionMessage, null)
    assert.match(decision.message, /用户打开对应 Project 会话/u)
    assert.doesNotMatch(decision.message, /Workbench/u)
  })
})
