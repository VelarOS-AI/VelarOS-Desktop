/**
 * @test-meta
 * title: 聊天组合器控制面
 * summary: 渲染层 · 聊天组合器：验证外层运行控制只暴露运行模式。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildChatPageComposerControl } from '../../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl'
import { createRuntimeState } from '../../../../renderer/src/hooks/chat/state/session/chatSessionState'

function createComposerWiring(): any {
  const composerDraft = {
    draft: {
      input: '',
      files: [],
      browserElementSelections: [],
      orchestratorMode: 'off' as const,
      promptFeatures: [],
      goalMode: true,
      pureChatMode: false,
      selection: null,
      selectedSkillIds: [],
    },
    setInput: () => undefined,
    setSelection: () => undefined,
    setFiles: () => undefined,
    setOrchestratorMode: () => undefined,
    setPromptFeatures: () => undefined,
    setRunProfile: () => undefined,
    setGoalMode: () => undefined,
    setSelectedSkillIds: () => undefined,
    removeBrowserElementSelection: () => undefined,
  }

  return {
    canUseExperimentalFeatures: false,
    canUseOrchestrator: false,
    composerDraft,
    composerOptions: {
      availableSkillOptions: [],
      enabledSkillIds: [],
      execution: {},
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

test('default chat composer exposes goal mode but not hidden execution/session controls', () => {
  const control = buildChatPageComposerControl({
    placeholder: 'Message',
    runtime: createRuntimeState(),
    stopStreaming: () => undefined,
    wiring: createComposerWiring(),
  })

  const execution = control.input.execution
  assert.ok(execution)
  assert.equal(execution.goalMode, true)
  assert.equal(typeof execution.onGoalModeChange, 'function')
  assert.equal(Object.hasOwn(control.input, 'runProfile'), false)
  assert.equal('autoMemoryEnabled' in execution, false)
  assert.equal('workspaceSandboxEnabled' in execution, false)
  assert.equal('toolSurface' in control.input, false)
  assert.equal('onThinkingDepthChange' in execution, false)
})

test('chat composer exposes stop only after the run leaves the local start phase', () => {
  const preparingControl = buildChatPageComposerControl({
    placeholder: 'Message',
    runtime: {
      ...createRuntimeState(),
      status: 'running',
      teamPhase: 'creating-task',
    },
    stopStreaming: () => undefined,
    wiring: {
      ...createComposerWiring(),
      isStreaming: true,
    },
  })

  assert.equal(preparingControl.input.streaming?.isStreaming, true)
  assert.equal(preparingControl.input.streaming?.canStop, false)

  const collectingControl = buildChatPageComposerControl({
    placeholder: 'Message',
    runtime: {
      ...createRuntimeState(),
      status: 'running',
      teamPhase: 'collecting-context',
    },
    stopStreaming: () => undefined,
    wiring: {
      ...createComposerWiring(),
      isStreaming: true,
    },
  })

  assert.equal(collectingControl.input.streaming?.isStreaming, true)
  assert.equal(collectingControl.input.streaming?.canStop, true)
})
