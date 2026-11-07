import { expect, test } from 'bun:test'

import { readConversationLiveActivity } from '@velaros-ai/ui/conversation'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { projectScriptExecutionBlockForUi } from '@/runtime/conversation/scriptExecutionProjection'

import { desktopConversationTranslator } from '../../../i18n/conversationTranslator.fixture'

// 验证宿主接缝：Desktop 的源码注释先投影成卡片标题，再交给两端共用的选择器。
test('Desktop projects a script description into the shared live activity', () => {
  let session = createSession({ id: 'activity' })
  session = applyStreamStateToSession(session, { kind: 'phase', teamPhase: 'executing' }).session
  const block = projectScriptExecutionBlockForUi({
    type: 'script-execution',
    id: 'script',
    turnId: 'turn-1',
    kind: 'execute',
    status: 'running',
    source: '// 启动最终验收服务器\nawait server.start()',
    sourceTruncated: false,
    calls: [],
    error: null,
    durationMs: null,
  })
  const runtime = {
    ...projectConversationRuntimeForUi(session.runtime),
    status: 'running' as const,
    lastRunStartedAt: 100,
  }
  const activity = readConversationLiveActivity(
    {
      runtime,
      locale: 'zh-CN',
      message: { id: 'assistant', role: 'assistant', timestamp: 101, blocks: [block] },
    },
    desktopConversationTranslator
  )
  expect(activity.liveTraceSummary).toBe('启动最终验收服务器')
  expect(activity.hasStreamingThinkingBlock).toBe(false)
  expect(
    readConversationLiveActivity({ runtime, locale: 'en-US' }, desktopConversationTranslator)
      .liveTraceSummary
  ).toBe('Executing')
})
