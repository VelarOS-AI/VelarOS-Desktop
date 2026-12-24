import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createChatPageComposerDraftInteractions } from '../../../../../src/renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftInteractions'
import { createChatComposerSubmission } from '../../../../../src/renderer/src/hooks/chat/composer/useChatComposerSubmission'
import { buildComposerMessage } from '../../../../../src/renderer/src/utils/chat/chatComposer.utils'
import { shouldRequestGoalModePreflight } from '../../../../../src/renderer/src/utils/chat/goalModePromptIntent.utils'

type Options = Parameters<typeof createChatPageComposerDraftInteractions>[0]
type Submission = Parameters<Options['submitComposerDraft']>[0]

function fixture(active = false, supportsGuidance = true) {
  const files = [new File(['source'], 'source.txt')]
  const draft: Options['draft'] = {
    features: [
      {
        id: 'review',
        generation: '00000000-0000-4000-8000-000000000001',
      },
    ],
    input: '先只分析',
    files,
    browserElementSelections: [],
    thinkingDepth: 'medium',
    goalMode: false,

    virtualPasteReferences: [],
  }
  const sent: Submission[] = []
  const queued: Array<Parameters<Options['queuedComposerDrafts']['enqueueDraft']>[0]> = []
  const restored: Array<Parameters<Options['queuedComposerDrafts']['enqueueDraft']>[0]> = []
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
          options.composerDraftLatest.current.draft = {
            ...options.composerDraftLatest.current.draft,
            input: '',
            files: [],
            browserElementSelections: [],
            virtualPasteReferences: [],
          }
        },
        restoreMessageDraftIfEmpty: (item) => {
          restored.push(item)
          return true
        },
      },
    },
    queuedComposerDrafts: {
      enqueueDraft: (item) => {
        queued.push(item)
      },
      submitDraftById: async () => {},
    },
    submitComposerDraft: async (input) => {
      sent.push(input)
      return true
    },
  }
  return {
    options,
    draft,
    files,
    sent,
    queued,
    restored,
    get clears() {
      return clears
    },
  }
}

void test('运行中输入框发送默认排队，保留附件与模式且不提交引导', async () => {
  const f = fixture(true)
  f.draft.planMode = true
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.sent.length, 0)
  assert.equal(f.queued.length, 1)
  assert.equal(f.queued[0].value, f.draft.input)
  assert.equal(f.queued[0].files[0], f.files[0])
  assert.equal(f.queued[0].thinkingDepth, f.draft.thinkingDepth)
  assert.equal(f.queued[0].goalMode, f.draft.goalMode)
  assert.equal(f.queued[0].planMode, true)
  assert.deepEqual(f.queued[0].features, f.draft.features)
  assert.equal(f.clears, 1)
})

void test('排队保存点击时的正文与附件快照', async () => {
  const f = fixture(true)
  const file = new File(['latest'], 'latest.txt')
  await createChatPageComposerDraftInteractions(f.options).handleSend({
    value: '最新输入',
    files: [file],
  })
  assert.equal(f.sent.length, 0)
  assert.equal(f.queued[0].value, '最新输入')
  assert.equal(f.queued[0].files[0], file)
})

void test('运行中快捷发送与引导按钮一样直接提交，不进入下一轮队列', async () => {
  const f = fixture(true)
  await createChatPageComposerDraftInteractions(f.options).handleSend({
    value: '先检查日志',
    sendWithoutGuidance: true,
  })
  assert.equal(f.queued.length, 0)
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].input, '先检查日志')
  assert.equal(f.sent[0].isGuidance, true)
  assert.equal(f.sent[0].files[0], f.files[0])
  assert.equal(f.clears, 1)
})

void test('快捷发送在空闲时普通提交，不能引导时仍排队', async () => {
  const idle = fixture()
  const blocked = fixture(true, false)
  for (const f of [idle, blocked]) {
    await createChatPageComposerDraftInteractions(f.options).handleSend({
      sendWithoutGuidance: true,
    })
  }
  assert.equal(idle.sent[0].isGuidance, false)
  assert.equal(blocked.sent.length, 0)
  assert.equal(blocked.queued.length, 1)
})

void test('快捷引导被拒绝后恢复原稿，不自动排到下一轮', async () => {
  const f = fixture(true)
  f.options.submitComposerDraft = async () => false
  await createChatPageComposerDraftInteractions(f.options).handleSend({ sendWithoutGuidance: true })
  assert.equal(f.queued.length, 0)
  assert.equal(f.restored[0].value, f.draft.input)
})

void test('不支持实时指导的执行体保持排队语义', async () => {
  const f = fixture(true, false)
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.sent.length, 0)
  assert.equal(f.queued.length, 1)
})

void test('准入拒绝和提交异常均恢复提交的正文附件', async () => {
  const f = fixture()
  f.options.submitComposerDraft = async () => false
  await createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.clears, 1)
  assert.equal(f.restored[0].value, f.draft.input)
  assert.strictEqual(f.restored[0].files, f.files)
  assert.deepEqual(f.restored[0].features, f.draft.features)
  f.options.submitComposerDraft = async () => {
    throw new Error('admission failed')
  }
  await assert.rejects(
    createChatPageComposerDraftInteractions(f.options).handleSend(),
    /admission failed/
  )
  assert.equal(f.clears, 2)
  assert.equal(f.restored[1].value, f.draft.input)
  assert.strictEqual(f.restored[1].files, f.files)
})

void test('迟到的成功回执不会清空等待期间的新草稿', async () => {
  const f = fixture()
  let accepted!: (value: boolean) => void
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      accepted = resolve
    })
  const sending = createChatPageComposerDraftInteractions(f.options).handleSend()
  assert.equal(f.clears, 1)
  assert.equal(f.options.composerDraftLatest.current.draft.input, '')
  assert.deepEqual(f.options.composerDraftLatest.current.draft.files, [])
  f.options.composerDraftLatest.current.draft = { ...f.draft, input: '第二个要求' }
  accepted(true)
  await sending
  assert.equal(f.clears, 1)
  assert.equal(f.options.composerDraftLatest.current.draft.input, '第二个要求')
  assert.equal(f.restored.length, 0)
})

void test('任务正文提到计划时仍按普通请求提交', async () => {
  for (const input of ['修复计划任务的报错', '解释一下这个规划算法']) {
    const f = fixture(false)
    f.draft.input = input
    await createChatPageComposerDraftInteractions(f.options).handleSend()

    assert.equal(f.sent[0].isGuidance, false)
    assert.equal('planMode' in f.sent[0], false)
  }
})

void test('切换会话后迟到的成功回执不会清空相同内容的草稿', async () => {
  const f = fixture()
  let accepted!: (value: boolean) => void
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      accepted = resolve
    })
  const sending = createChatPageComposerDraftInteractions(f.options).handleSend()
  f.options.composerDraftLatest.current = {
    ...f.options.composerDraftLatest.current,
    scopeId: 'session-b',
    draft: f.draft,
  }
  accepted(true)
  await sending
  assert.equal(f.clears, 1)
  assert.equal(f.options.composerDraftLatest.current.draft.input, f.draft.input)
  assert.equal(f.restored.length, 0)
})

void test('等待准入时立即交走正文附件，迟到的拒绝只恢复原会话', async () => {
  const f = fixture(false)
  let rejectAdmission!: (value: boolean) => void
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      rejectAdmission = resolve
    })
  const pending = createChatPageComposerDraftInteractions(f.options).handleSend({
    value: '实际点击提交的内容',
    files: f.files,
  })
  assert.equal(f.clears, 1)
  assert.equal(f.options.composerDraftLatest.current.draft.input, '')
  assert.deepEqual(f.options.composerDraftLatest.current.draft.files, [])
  f.options.composerDraftLatest.current = {
    scopeId: 'session-b',
    draft: { ...f.draft, input: '另一会话的新草稿' },
    clearMessageDraft: () => assert.fail('迟到回执不能清空另一会话'),
    restoreMessageDraftIfEmpty: () => assert.fail('迟到回执不能恢复到另一会话'),
  }
  rejectAdmission(false)
  await pending
  assert.equal(f.restored.length, 1)
  assert.equal(f.restored[0].value, '实际点击提交的内容')
  assert.strictEqual(f.restored[0].files, f.files)
  assert.equal(f.options.composerDraftLatest.current.draft.input, '另一会话的新草稿')
})

void test('准入失败时已有新草稿，旧提交保留在暂停队列且不自动重发', async () => {
  const f = fixture(false)
  let rejectAdmission!: (value: boolean) => void
  let paused = false
  f.options.submitComposerDraft = () =>
    new Promise((resolve) => {
      rejectAdmission = resolve
    })
  f.options.composerDraftLatest.current.restoreMessageDraftIfEmpty = () => false
  f.options.queuedComposerDrafts.enqueueDraft = (item, options) => {
    f.queued.push(item)
    paused = options?.paused === true
  }
  const pending = createChatPageComposerDraftInteractions(f.options).handleSend()
  f.options.composerDraftLatest.current.draft = { ...f.draft, input: '新的内容' }
  rejectAdmission(false)
  await pending
  assert.equal(f.options.composerDraftLatest.current.draft.input, '新的内容')
  assert.equal(f.queued.length, 1)
  assert.equal(f.queued[0].value, f.draft.input)
  assert.strictEqual(f.queued[0].files, f.files)
  assert.equal(paused, true)
})

void test('排队输入指导失败保持原身份、位置和附件，成功才移除', async () => {
  const f = fixture(true)
  const item = {
    ...f.draft,
    id: 'draft-1',
    value: f.draft.input,
    files: f.files,
    browserElementSelections: [],
    virtualPasteReferences: [],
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
  f.options.submitComposerDraft = async (input) => {
    assert.equal(input.isGuidance, true)
    assert.equal(input.input, item.value)
    assert.equal(input.files, item.files)
    return true
  }
  await createChatPageComposerDraftInteractions(f.options).guideQueuedComposerDraft(item.id)
  assert.equal(removed, 1)
})

void test('只有明确开启目标模式才进入该模式的确认流程', () => {
  for (const input of [
    '完整完成修复',
    'run end-to-end tests',
    '解释目标模式',
    '如何开启目标模式',
    'explain how to enable goal mode',
    '不要开启目标模式',
  ]) {
    assert.equal(shouldRequestGoalModePreflight({ input, goalMode: false }), false)
  }
  assert.equal(shouldRequestGoalModePreflight({ input: '开启目标模式继续', goalMode: false }), true)
})

void test('真实提交控制器在附件、验证和模式准备期间切任务均不跨会话投递', async () => {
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
      isActive: () => true,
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

void test('真实提交控制器固定目标会话并返回底层准入结果', async () => {
  const base = await buildComposerMessage('原任务内容', [], 'zh-CN')
  const f = fixture(false)
  for (const accepted of [false, true]) {
    let target = ''
    const actions = createChatComposerSubmission({
      isActive: () => true,
      sessionId: 'session-a',
      runStartedAt: null,
      getCurrentRunStartedAt: () => null,
      getCurrentSessionId: () => 'session-a',
      locale: 'zh-CN',
      clearPreflightNotice: () => {},
      showLimitViolation: () => {},
      buildMessage: async () => base,
      validateBeforeSend: async () => true,
      sendMessage: async (submission, options) => {
        assert.deepEqual(submission.features, f.draft.features)
        target = options.sessionId
        return accepted
      },
    })
    assert.equal(await actions.submitComposerDraft({ ...f.draft }), accepted)
    assert.equal(target, 'session-a')
  }
})

void test('同一会话开始新执行后，旧附件准备结果失效', async () => {
  const base = await buildComposerMessage('旧指导', [], 'zh-CN')
  let runStartedAt = 100
  let finish!: () => void
  const actions = createChatComposerSubmission({
    isActive: () => true,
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

void test('等待交互时主输入框直接发送引导，不排队或当作表单答案', async () => {
  const waiting = fixture(false, true)
  waiting.options.canGuideCurrentTask = true
  await createChatPageComposerDraftInteractions(waiting.options).handleSend()
  assert.equal(waiting.sent[0]?.isGuidance, true)
  assert.equal(waiting.queued.length, 0)
})
