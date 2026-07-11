import { describe, expect, test } from 'bun:test'

import { evaluateProposalModeToolAccess } from '../../../packages/agent-runtime/src/tools/ExecutionPolicy'
import { resolveChatSendRequestOptions } from '../../../packages/core/src/utils/resolveChatSendRequest'
import {
  buildProposalUpsertInput,
  toProposalSnapshot,
} from '../../../src/main/tools/collections/builtin/Proposals'
import { artifactTools } from '../../../src/main/tools/collections/richOutput/Artifacts.tool'
import { readDisabledPromptFeatures } from '../../../src/renderer/src/hooks/chat/runtime/models/chatStreamingEventModel'

describe('proposal mode host boundary', () => {
  test('wins over pure chat and goal mode at the backend request boundary', () => {
    const resolved = resolveChatSendRequestOptions({
      sessionId: 'session-1',
      messages: [],
      promptFeatures: ['plan', 'proposal'],
      pureChatMode: true,
      goalMode: true,
    } as never)

    expect(resolved.promptFeatures).toEqual(['proposal'])
    expect(resolved.pureChatMode).toBe(false)
    expect(resolved.goalMode).toBe(false)
  })

  // 回归钉:workspace 工具对象必须透出 role。defineWorkspaceVelaTool 曾漏带 role,
  // 导致 descriptor.role 恒 undefined、ws_read 等只读工具在方案模式被误拦(模型被迫盲写提案)。
  test('workspace kernel tools carry their spec role on the tool object', async () => {
    const { workspaceKernelTools } = await import(
      '../../../src/main/tools/collections/workspace/Kernel.tool'
    )
    expect((workspaceKernelTools.ws_read as { role?: string }).role).toBe('inspect')
    expect((workspaceKernelTools.ws_search as { role?: string }).role).toBe('inspect')
    expect((workspaceKernelTools.ws_edit as { role?: string }).role).toBe('edit')
  })

  test('proposal mode keeps read-only tool-space discovery open', () => {
    for (const toolName of ['tool_map', 'tool_read', 'tool_replace']) {
      expect(
        evaluateProposalModeToolAccess({ proposalMode: true, toolName, role: 'control' }).allowed
      ).toBe(true)
    }
  })

  test('permits inspection and proposal lifecycle but blocks implementation tools', () => {
    expect(
      evaluateProposalModeToolAccess({
        proposalMode: true,
        toolName: 'read',
        role: 'inspect',
      }).allowed
    ).toBe(true)
    expect(
      evaluateProposalModeToolAccess({
        proposalMode: true,
        toolName: 'proposal_review',
        role: 'control',
      }).allowed
    ).toBe(true)
    expect(
      evaluateProposalModeToolAccess({
        proposalMode: true,
        toolName: 'write',
        role: 'edit',
      }).allowed
    ).toBe(false)
    expect(
      evaluateProposalModeToolAccess({
        proposalMode: true,
        toolName: 'browser_user_scripts',
        role: 'edit',
      }).allowed
    ).toBe(false)
  })

  test('recognizes only the host-owned proposal completion feature effect', () => {
    expect(
      readDisabledPromptFeatures({ disabledPromptFeatures: ['proposal', 'plan', 'office'] })
    ).toEqual(['proposal'])
  })

  test('allows proposal markdown artifacts in daily space without exposing them generally', () => {
    const availability = artifactTools.produce_artifact.isAvailable!
    const dailyContext = {
      hasWorkspaceRoot: () => false,
      proposalMode: true,
      browser: { isActive: () => false },
    } as never

    expect(availability(dailyContext)).toBe(true)
    expect(availability({
      ...dailyContext,
      proposalMode: false,
    } as never)).toBe(false)
    expect(availability({
      ...dailyContext,
      browser: { isActive: () => true },
    } as never)).toBe(false)
  })
})

describe('proposal lifecycle state', () => {
  test('moves a reviewed proposal to a completed revision', () => {
    const reviewingInput = buildProposalUpsertInput({
      title: 'Auth proposal',
      summary: 'Use one session source.',
      documentPath: '/tmp/auth-proposal.md',
      status: 'reviewing',
      now: 100,
    })
    const reviewingArtifact = {
      ...reviewingInput,
      id: reviewingInput.id!,
      sessionId: 'session-1',
      scope: 'session',
      status: 'active',
      createdAt: 100,
      updatedAt: 100,
    } as never
    const reviewing = toProposalSnapshot(reviewingArtifact)
    expect(reviewing.status).toBe('reviewing')
    expect(reviewing.revision).toBe(1)

    const completedInput = buildProposalUpsertInput({
      existing: reviewingArtifact,
      title: reviewing.title,
      summary: reviewing.summary,
      documentPath: reviewing.documentPath,
      status: 'complete',
      now: 200,
    })
    expect(completedInput.status).toBe('completed')
    expect(completedInput.metadata).toMatchObject({
      proposal: true,
      proposalStatus: 'complete',
      revision: 2,
      completedAt: 200,
    })
  })
})
