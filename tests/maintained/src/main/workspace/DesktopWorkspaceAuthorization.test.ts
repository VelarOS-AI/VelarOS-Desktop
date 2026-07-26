import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DesktopWorkspaceAuthorization,
  type DesktopWorkspaceAuthorizationRootPort,
} from '../../../../../apps/desktop/src/main/workspace/domain/Authorization'

function createRootPort(input: {
  activeRoot: Nullable<string>
  executionRoot?: string
}): DesktopWorkspaceAuthorizationRootPort {
  return {
    findProjectRootForPath: (_sessionId, path) =>
      path.startsWith('/repo/') || path === '/repo' ? '/repo' : null,
    getActiveRootPath: () => input.activeRoot,
    getExecutionRootPath: () => {
      if (!input.executionRoot) throw new Error('no execution root')
      return input.executionRoot
    },
    resolveWorkspaceAuthorizationRootPath: (_sessionId, path) => path ?? '/repo',
    resolveWorkspaceRootPath: (_sessionId, path) =>
      path?.startsWith('/') ? path : `/repo/${path ?? ''}`.replace(/\/$/u, ''),
  }
}

void describe('DesktopWorkspaceAuthorization', () => {
  void test('authorizes mutations inside the active or injected execution root', async () => {
    const authorization = new DesktopWorkspaceAuthorization()
    const activeDecision = await authorization
      .build({
        sessionId: 'session-1',
        codingSession: { getActiveCapabilityScope: () => 'project' },
        workspaceRootService: createRootPort({
          activeRoot: '/repo',
          executionRoot: '/scratch',
        }),
      })
      .prepareMutationWorkspace({
        operation: 'write',
        targetPath: '/repo/src/index.ts',
      })

    assert.equal(activeDecision.approved, true)
    assert.equal(activeDecision.alreadyAuthorized, true)
    assert.equal(activeDecision.switched, false)
    assert.equal(activeDecision.authorizationScope, 'workspace')

    const executionDecision = await authorization
      .build({
        sessionId: 'session-2',
        workspaceRootService: createRootPort({
          activeRoot: null,
          executionRoot: '/scratch',
        }),
      })
      .prepareMutationWorkspace({
        operation: 'write',
        targetPath: '/scratch/artifacts/report.md',
      })

    assert.equal(executionDecision.approved, true)
  })

  void test('rejects cross-project mutation without exposing a workspace switch path', async () => {
    const decision = await new DesktopWorkspaceAuthorization()
      .build({
        sessionId: 'session-1',
        codingSession: { getActiveCapabilityScope: () => 'system' },
        workspaceRootService: createRootPort({
          activeRoot: '/repo',
          executionRoot: '/scratch',
        }),
      })
      .prepareMutationWorkspace({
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
