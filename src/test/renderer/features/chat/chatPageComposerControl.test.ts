/**
 * @test-meta
 * title: 聊天组合器控制面
 * summary: 渲染层 · 聊天组合器：验证外层运行控制只暴露运行模式。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildChatPageComposerControl } from '../../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl'

function createComposerWiring(): any {
  const composerDraft = {
    draft: {
      input: '',
      files: [],
      browserControlMode: 'code-first' as const,
      browserElementSelections: [],
      orchestratorMode: 'off' as const,
      promptFeatures: [],
      runProfile: 'balanced' as const,
      selection: null,
      selectedSkillIds: [],
      toolSurfaceProfile: 'expert' as const,
    },
    setInput: () => undefined,
    setSelection: () => undefined,
    setFiles: () => undefined,
    setBrowserControlMode: () => undefined,
    setOrchestratorMode: () => undefined,
    setPromptFeatures: () => undefined,
    setRunProfile: () => undefined,
    setSelectedSkillIds: () => undefined,
    setToolSurfaceProfile: () => undefined,
    removeBrowserElementSelection: () => undefined,
  }

  return {
    canUseOrchestrator: true,
    composerDraft,
    composerOptions: {
      availableSkillOptions: [],
      enabledSkillIds: [],
      execution: {
        thinkingDepth: 'deep' as const,
        thinkingDepthOptions: [{ value: 'deep' as const, label: 'Deep' }],
        autoMemoryEnabled: true,
        permissionApprovalMode: 'low-risk' as const,
        onPermissionApprovalModeChange: () => undefined,
        onAutoMemoryEnabledChange: () => undefined,
        onThinkingDepthChange: () => undefined,
      },
    },
    handleSend: async () => undefined,
    isAwaitingInput: false,
    isAwaitingInteraction: false,
    isPlanModePreflightPending: false,
    isStreaming: false,
    queuedComposerDrafts: {
      drafts: [],
      enqueueDraft: () => undefined,
      isDraining: false,
      moveDraft: () => undefined,
      removeDraft: () => undefined,
      takeDraftToInput: () => null,
      updateDraft: () => undefined,
      runDraftNow: async () => undefined,
    },
    queuedDrafts: [],
    guideQueuedComposerDraft: async () => undefined,
    returnQueuedComposerDraftToInput: () => undefined,
  }
}

test('default chat composer exposes run profile but not independent thinking or tool surface controls', () => {
  const control = buildChatPageComposerControl({
    placeholder: 'Message',
    stopStreaming: () => undefined,
    wiring: createComposerWiring(),
  })

  assert.ok(control.input.runProfile)
  assert.equal(control.input.runProfile.runProfile, 'balanced')
  assert.equal(control.input.toolSurface, undefined)
  assert.equal(control.input.execution?.onThinkingDepthChange, undefined)
})
