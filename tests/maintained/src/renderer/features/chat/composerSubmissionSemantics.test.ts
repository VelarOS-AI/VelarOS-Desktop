import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createChatComposerSubmission } from '../../../../../../src/renderer/src/hooks/chat/composer/useChatComposerSubmission'
import { buildComposerMessage } from '../../../../../../src/renderer/src/utils/chat/chatComposer.utils'

import { createChatPageComposerDraftInteractions } from '../../../../../../src/renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftInteractions'
import { shouldRequestGoalModePreflight } from '../../../../../../src/renderer/src/utils/chat/goalModePromptIntent.utils'

type Options = Parameters<typeof createChatPageComposerDraftInteractions>[0]
type Submission = Parameters<Options['submitComposerDraft']>[0]

function fixture(active = true, supportsGuidance = true) {
  const files = [new File(['source'], 'source.txt')]
  const draft: Options['draft'] = {
    input: '先只分析',
    files,
    browserElementSelections: [],
    dismissedTurnContextDeltaIds: [],
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    promptFeatures: [],
    goalMode: false,
    planMode: false,
    selectedSkillIds: [],
    virtualPasteReferences: [],
  }
  const sent: Submission[] = []
  const queued: Parameters<Options['queuedComposerDrafts']['enqueueDraft']>[0][] = []
  let clears = 0
  const options: Options = {
    draft,
    canQueueComposerDraft: active,
    canGuideCurrentTask: active && supportsGuidance,
    composerDraftLatest: {
      current: {
        scopeId: 'session-a',
        draft,
        clearMessageDraft: () => {
          clears += 1
        },
        mergeQueuedDraftToInput: () => {},
      },
    },
    queuedComposerDrafts: {
      enqueueDraft: (item) => {
        queued.push(item)
      },
      takeDraftToInput: () => null,
      submitDraftById: async () => {},
    },
    resolvePromptFeatures: (features) => [...features],
    resolveSelectedSkillIds: (ids) => [...ids],
    resolveEngineTurnOverrides: () => undefined,
    submitComposerDraft: async (input) => {
      sent.push(input)
      return true
    },
    queuedDraftContextBridge: {
      pendingAgentSurfaceId: null,
      pendingSurfaceContextBlock: null,
      pendingDeveloperContext: null,
      setPendingAgentSurfaceId: () => {},
      setPendingSurfaceContextBlock: () => {},
      setPendingDeveloperContext: () => {},
    },
  }
  return {
    options,
    draft,
    files,
    sent,
    queued,
    get clears() {
      return clears
    },
  }
}

test('运行中普通发送指导当前任务，携带原附件与显式模式', async () => {
  const f = fixture()
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].isGuidance, true)
  assert.equal(f.sent[0].files, f.files)
  assert.equal(f.queued.length, 0)
  assert.equal(f.clears, 1)
})

test('稍后执行保留输入快照，当前运行不接收它', async () => {
  const f = fixture()
  await createChatPageComposerDraftInteractions(f.options).handleSend({ delivery: 'after-current' })
  assert.equal(f.sent.length, 0)
  assert.equal(f.queued[0].value, f.draft.input)
  assert.equal(f.queued[0].files[0], f.files[0])
})

test('不支持实时指导的执行体保持排队语义', async () => {
  const f = fixture(true, false)
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.sent.length, 0)
  assert.equal(f.queued.length, 1)
})

test('准入拒绝和提交异常均保留正文附件', async () => {
  const f = fixture()
  f.options.submitComposerDraft = async () => false
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.clears, 0)
  f.options.submitComposerDraft = async () => {
    throw new Error('admission failed')
  }
  await assert.rejects(
    createChatPageComposerDraftInteractions(f.options).handleSend(),
    /admission failed/
  )
  assert.equal(f.clears, 0)
})

test('迟到的成功回执不会清空等待期间的新草稿', async () => {
  const f = fixture()
  let accepted!: (value: boolean) => void
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      accepted = resolve
    })
  const sending = createChatPageComposerDraftInteractions(f.options).handleSend()
  f.options.composerDraftLatest.current.draft = { ...f.draft, input: '第二个要求' }
  accepted(true)
  await sending
  assert.equal(f.clears, 0)
})

test('领域正文不改变用户显式选择的计划模式', async () => {
  for (const input of ['修复计划任务的报错', '解释一下这个规划算法']) {
    const f = fixture(false)
    f.draft.input = input
    await createChatPageComposerDraftInteractions(f.options).handleSend()
    assert.equal(f.sent[0].planMode, false)
    assert.equal(f.sent[0].isGuidance, false)
  }
})

test('切换会话后迟到的成功回执不会清空相同内容的草稿', async () => {
  const f = fixture()
  let accepted!: (value: boolean) => void
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      accepted = resolve
    })
  const sending = createChatPageComposerDraftInteractions(f.options).handleSend()
  f.options.composerDraftLatest.current.scopeId = 'session-b'
  accepted(true)
  await sending
  assert.equal(f.clears, 0)
})

test('排队输入指导失败保持原身份、位置和附件，成功才移除', async () => {
  const f = fixture()
  const item = {
    ...f.draft,
    id: 'draft-1',
    value: f.draft.input,
    files: f.files,
    browserElementSelections: [],
    selectedSkillIds: [],
    virtualPasteReferences: [],
    agentSurfaceId: null,
    surfaceContextBlock: null,
    developerContext: null,
    createdAt: 1,
  }
  let removed = 0
  f.options.queuedComposerDrafts.submitDraftById = async (_id, send) => {
    if (await send(item)) removed += 1
  }
  f.options.submitComposerDraft = async () => {
    throw new Error('network')
  }
  const actions = createChatPageComposerDraftInteractions(f.options)
  await assert.rejects(actions.guideQueuedComposerDraft(item.id), /network/)
  assert.equal(removed, 0)
  assert.equal(f.queued.length, 0)
  f.options.submitComposerDraft = async () => true
  await createChatPageComposerDraftInteractions(f.options).guideQueuedComposerDraft(item.id)
  assert.equal(removed, 1)
})

test('只有明确开启目标模式才进入该模式的确认流程', () => {
  for (const input of [
    '完整完成修复',
    'run end-to-end tests',
    '解释目标模式',
    '如何开启目标模式',
    'explain how to enable goal mode',
    '不要开启目标模式',
  ]) {
    assert.equal(shouldRequestGoalModePreflight({ input, goalMode: false, enabled: true }), false)
  }
  assert.equal(
    shouldRequestGoalModePreflight({ input: '开启目标模式继续', goalMode: false, enabled: true }),
    true
  )
})

test('真实提交控制器在附件、验证和模式准备期间切任务均不跨会话投递', async () => {
  const base = await buildComposerMessage('原任务内容', [], 'zh-CN')
  for (const boundary of ['attachment', 'validation', 'mode']) {
    let active = 'session-a'
    let release!: () => void
    let reached!: () => void
    const arrived = new Promise<void>((resolve) => {
      reached = resolve
    })
    const pause = async () => {
      reached()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    let sends = 0
    const actions = createChatComposerSubmission({
      sessionId: 'session-a',
      runStartedAt: null,
      getCurrentRunStartedAt: () => null,
      getCurrentSessionId: () => active,
      locale: 'zh-CN',
      clearPreflightNotice: () => {},
      showLimitViolation: () => {},
      buildMessage: async () => {
        if (boundary === 'attachment') await pause()
        return base
      },
      validateBeforeSend: async () => {
        if (boundary === 'validation') await pause()
        return true
      },
      resolveComposerOptionsBeforeSend: async (options) => {
        if (boundary === 'mode') await pause()
        return options
      },
      sendMessage: async () => {
        sends++
        return true
      },
    })
    const f = fixture()
    const sending = actions.submitComposerDraft({ ...f.draft })
    await arrived
    active = 'session-b'
    release()
    assert.equal(await sending, false, boundary)
    assert.equal(sends, 0, boundary)
  }
})

test('真实提交控制器固定目标会话并返回底层准入结果', async () => {
  const base = await buildComposerMessage('原任务内容', [], 'zh-CN')
  const f = fixture(false)
  for (const accepted of [false, true]) {
    let target = ''
    const actions = createChatComposerSubmission({
      sessionId: 'session-a',
      runStartedAt: null,
      getCurrentRunStartedAt: () => null,
      getCurrentSessionId: () => 'session-a',
      locale: 'zh-CN',
      clearPreflightNotice: () => {},
      showLimitViolation: () => {},
      buildMessage: async () => base,
      validateBeforeSend: async () => true,
      sendMessage: async (_submission, options) => {
        target = options.sessionId
        return accepted
      },
    })
    assert.equal(await actions.submitComposerDraft({ ...f.draft }), accepted)
    assert.equal(target, 'session-a')
  }
})

test('同一会话开始新执行后，旧附件准备结果失效', async () => {
  const base = await buildComposerMessage('旧指导', [], 'zh-CN')
  let runStartedAt = 100
  let finish!: () => void
  const actions = createChatComposerSubmission({
    sessionId: 'session-a',
    runStartedAt,
    getCurrentSessionId: () => 'session-a',
    getCurrentRunStartedAt: () => runStartedAt,
    locale: 'zh-CN',
    clearPreflightNotice: () => {},
    showLimitViolation: () => {},
    buildMessage: async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return base
    },
    validateBeforeSend: async () => true,
    sendMessage: async () => {
      assert.fail('旧指导不能进入下一次执行')
      return true
    },
  })
  const sending = actions.submitComposerDraft({ ...fixture().draft, isGuidance: true })
  runStartedAt = 200
  finish()
  assert.equal(await sending, false)
})
