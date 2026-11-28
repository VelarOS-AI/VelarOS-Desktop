import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationRunChangesNotice } from '@shared/conversation/ConversationRunChanges'
import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
} from '@shared/conversation/ConversationScript'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import { ConversationWidgetNotice } from '@shared/conversation/ConversationWidget'
import { type ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { conversationNoticeText } from '@/hooks/chat/state/stream/chatStreamConversationContentState'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import { applyStreamStateToSession } from '@/hooks/chat/state/stream/chatStreamRuntimeState'

type Session = ReturnType<typeof createSession>

void test('a widget revision stays in its original segment and distinct widgets are retained', () => {
  const show = (session: Session, id: string, title: string) =>
    applyNoticeToSession(session, {
      type: 'notice',
      kind: ConversationWidgetNotice,
      payload: {
        runId: 'run-1',
        id,
        title,
        code: `<svg><title>${title}</title></svg>`,
        height: 300,
      },
    })

  let session = show(createSession({ id: 's' }), 'widget-key:chart', 'First')
  session = applied(guide(session, 'guidance-1', '校正图表'), 'guidance-1')
  session = show(session, 'call-comparison', 'Comparison')
  session = show(session, 'widget-key:chart', 'Corrected')
  session = show(session, 'widget-key:chart', 'Corrected')

  assert.deepEqual(
    session.messages.map(({ id, blocks }) => [
      id,
      blocks.flatMap((block) => (block.type === 'widget' ? [block.title] : [])),
    ]),
    [
      ['conversation:run:run-1', ['Corrected']],
      ['guidance-1', []],
      ['conversation:run:run-1:guidance-1', ['Comparison']],
    ]
  )
})

const script = (
  session: Session,
  id: string,
  changes: Partial<ConversationScriptProjection> = {}
) =>
  applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationScriptNotice,
    payload: {
      kind: 'execute',
      id: `conversation:script:${id}`,
      runId: 'run-1',
      turnId: 'turn-1',
      status: 'running',
      source: `// ${id}`,
      sourceTruncated: false,
      calls: [],
      error: null,
      durationMs: null,
      ...changes,
    },
  })
const textEvent = (turnId: string, value: string, phase: 'preview' | 'accepted' | 'rejected') =>
  ({
    type: 'notice',
    kind: ConversationTextNotice,
    payload: { id: `conversation:run-1:${turnId}`, runId: 'run-1', turnId, phase, text: value },
  }) as const
const text = (
  session: Session,
  turnId: string,
  value: string,
  phase: 'preview' | 'accepted' | 'rejected' = 'accepted'
) => applyNoticeToSession(session, textEvent(turnId, value, phase))

/** 运行中补充的一句话：先按界面发出时那样接在会话末尾。 */
function guide(session: Session, id: string, value: string): Session {
  const message: ChatMessage = {
    id,
    role: 'user',
    conversationKind: 'run-guidance',
    guidanceStatus: 'accepted',
    blocks: [{ type: 'text', text: value }],
    timestamp: 1,
  }
  return { ...session, messages: [...session.messages, message] }
}

const applied = (session: Session, inputId: string) =>
  applyStreamStateToSession(session, { kind: 'input-applied', inputId }).session

/** 会话里消息的次序：助手段写成它的块，用户消息写成它的 id。 */
function layout(session: Session): string[] {
  return session.messages.map((message) =>
    message.role === 'user'
      ? message.id
      : message.blocks
          .map((block) =>
            block.type === 'script-execution'
              ? `${block.id.replace('conversation:script:', '')}:${block.status}`
              : block.type === 'text'
                ? `text:${block.text}`
                : block.type
          )
          .join(' + ')
  )
}

void test('after a guidance message is applied, the run writes on in a new segment below it', () => {
  let session = script(createSession(), 'card-a')
  session = text(session, 'turn-1', '先装依赖')
  session = guide(session, 'guide-1', '改用 pnpm')
  // 还没纳入：模型没看到这句话，接着写的仍在它上面那一段里
  session = script(session, 'card-b')
  assert.deepEqual(layout(session), ['card-a:running + text:先装依赖 + card-b:running', 'guide-1'])

  session = applied(session, 'guide-1')
  session = script(session, 'card-c')
  session = text(session, 'turn-2', '已改用 pnpm')
  assert.deepEqual(layout(session), [
    'card-a:running + text:先装依赖 + card-b:running',
    'guide-1',
    'card-c:running + text:已改用 pnpm',
  ])
  assert.equal(session.messages[2]?.id, 'conversation:run:run-1:guide-1')
  assert.equal(session.messages[2]?.role, 'assistant')
})

void test('a card that started before the guidance finishes in its own segment, not below the guidance', () => {
  let session = script(createSession(), 'card-a')
  session = guide(session, 'guide-1', '顺便看看测试')
  session = applied(session, 'guide-1')
  session = script(session, 'card-b')
  session = script(session, 'card-a', { status: 'succeeded' })
  session = text(session, 'turn-1', '第一回合说完')
  assert.deepEqual(layout(session), [
    'card-a:succeeded',
    'guide-1',
    'card-b:running + text:第一回合说完',
  ])
  // 逐字揭示按块找现有的字，跨段也找得到
  assert.equal(conversationNoticeText(session, textEvent('turn-1', '', 'preview')), '第一回合说完')
})

void test('two guidance messages: each applied one starts its own segment, a pending one waits at the bottom', () => {
  let session = script(createSession(), 'card-a')
  session = guide(session, 'guide-1', '先别删文件')
  session = applied(session, 'guide-1')
  session = guide(session, 'guide-2', '再跑一遍测试')
  session = script(session, 'card-b')
  assert.deepEqual(layout(session), ['card-a:running', 'guide-1', 'card-b:running', 'guide-2'])

  session = applied(session, 'guide-2')
  session = script(session, 'card-c')
  assert.deepEqual(layout(session), [
    'card-a:running',
    'guide-1',
    'card-b:running',
    'guide-2',
    'card-c:running',
  ])
})

void test('the change card goes on the last segment, and a segment whose blocks are withdrawn goes away', () => {
  let session = script(createSession(), 'card-a')
  session = guide(session, 'guide-1', '只改 README')
  session = applied(session, 'guide-1')
  session = text(session, 'turn-2', '草稿', 'preview')
  assert.equal(session.messages.length, 3)
  // 控制校验失败不撤回正文；与 ConversationTextProjection 的既有合同一致。
  const rejected = text(session, 'turn-2', '草稿', 'rejected')
  assert.deepEqual(layout(rejected), ['card-a:running', 'guide-1', 'text:草稿'])
  assert.deepEqual(text(rejected, 'turn-2', '旧预览', 'preview').messages, rejected.messages)
  // 真正撤回的脚本卡仍应移除空段，保留原有分段清理覆盖。
  session = script(
    applied(guide(script(createSession(), 'card-a'), 'guide-1', '只改 README'), 'guide-1'),
    'card-b'
  )
  session = script(session, 'card-b', { status: 'discarded' })
  assert.deepEqual(layout(session), ['card-a:running', 'guide-1'])

  session = text(session, 'turn-2', '改好了')
  session = applyNoticeToSession(session, {
    type: 'notice',
    kind: ConversationRunChangesNotice,
    payload: {
      runId: 'run-1',
      capturedAt: 5,
      projects: [],
    },
  })
  assert.equal(session.messages[0]?.runChanges, undefined)
  assert.equal(session.messages[2]?.runChanges?.capturedAt, 5)
})

void test('peer notices preserve their chronological boundary while old tools update in place', () => {
  let session = script(createSession(), 'before')
  session = {
    ...session,
    messages: [
      ...session.messages,
      {
        id: 'peer-message',
        role: 'user',
        conversationKind: 'system-notice',
        peerOrigin: { sessionId: 'peer', title: 'Peer' },
        blocks: [{ type: 'text', text: 'peer reply' }],
        timestamp: 2,
      },
    ],
  }
  session = text(session, 'turn-2', 'after peer')
  session = script(session, 'before', { status: 'succeeded' })
  assert.deepEqual(layout(session), ['before:succeeded', 'peer-message', 'text:after peer'])
})
