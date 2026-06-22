/**
 * @test-meta
 * title: Chat debug IPC scope
 * summary: Debug pane IPC adapters preserve workspace context/root scope for Context OS diagnostics.
 * area: renderer
 */
import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import type { ActiveContextGovernanceSuggestion } from '@velaros/core/types'

import {
  applyActiveContextGovernance,
  assessActiveContextGovernance,
  getChatContextRetrievalIndexDiagnostics,
} from '../../../renderer/src/hooks/chat/runtime/ipc/chatDebugIpcEffects'
import { rendererIpc } from '../../../renderer/src/ipc'

const originalGetDiagnostics = rendererIpc.chat.getChatContextRetrievalIndexDiagnostics
const originalAssessGovernance = rendererIpc.chat.assessActiveContextGovernance
const originalApplyGovernance = rendererIpc.chat.applyActiveContextGovernance

afterEach(() => {
  rendererIpc.chat.getChatContextRetrievalIndexDiagnostics = originalGetDiagnostics
  rendererIpc.chat.assessActiveContextGovernance = originalAssessGovernance
  rendererIpc.chat.applyActiveContextGovernance = originalApplyGovernance
})

test('debug retrieval diagnostics IPC includes workspace context scope', async () => {
  let captured: unknown = null
  rendererIpc.chat.getChatContextRetrievalIndexDiagnostics = async (request: any) => {
    captured = request
    return { ok: true, data: null } as any
  }

  await getChatContextRetrievalIndexDiagnostics('session-debug', 'ctx-alpha')

  assert.deepEqual(captured, {
    sessionId: 'session-debug',
    workspaceContextId: 'ctx-alpha',
  })
})

test('debug active-context governance IPC includes workspace root scope', async () => {
  let assessRequest: unknown = null
  rendererIpc.chat.assessActiveContextGovernance = async (request: any) => {
    assessRequest = request
    return {
      ok: true,
      data: {
        sessionId: 'session-debug',
        generatedAt: 1,
        activeCount: 0,
        completedCount: 0,
        archivedCount: 0,
        maxActiveArtifacts: 12,
        suggestions: [],
        summary: '',
      },
    } as any
  }

  await assessActiveContextGovernance('session-debug', { workspaceRoot: '/repo/alpha' })

  assert.deepEqual(assessRequest, {
    sessionId: 'session-debug',
    options: {
      workspaceRoot: '/repo/alpha',
    },
  })
})

test('debug active-context governance apply IPC preserves workspace root scope', async () => {
  const suggestion: ActiveContextGovernanceSuggestion = {
    id: 'suggestion-alpha',
    artifactId: 'artifact-alpha',
    kind: 'plan',
    status: 'active',
    title: 'Alpha plan',
    action: 'suggest-archive',
    severity: 'high',
    score: 0.9,
    reason: 'stale in this workspace',
    ageMs: 100,
    inactiveMs: 80,
  }
  let applyRequest: unknown = null
  rendererIpc.chat.applyActiveContextGovernance = async (request: any) => {
    applyRequest = request
    return {
      ok: true,
      data: {
        artifact: null,
        report: {
          sessionId: 'session-debug',
          generatedAt: 1,
          activeCount: 0,
          completedCount: 0,
          archivedCount: 0,
          maxActiveArtifacts: 12,
          suggestions: [],
          summary: '',
        },
      },
    } as any
  }

  await applyActiveContextGovernance({
    sessionId: 'session-debug',
    suggestion,
    decision: 'accept',
    options: {
      workspaceRoot: '/repo/alpha',
    },
  })

  assert.deepEqual(applyRequest, {
    sessionId: 'session-debug',
    suggestionId: 'suggestion-alpha',
    artifactId: 'artifact-alpha',
    action: 'suggest-archive',
    decision: 'accept',
    options: {
      workspaceRoot: '/repo/alpha',
    },
  })
})
