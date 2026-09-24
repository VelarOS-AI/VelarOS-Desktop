import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import type { ChatMessage } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { rewindSessionBeforeMessage } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { readMessage } from '../../../../../../src/renderer/src/i18n'
import {
  resolveRewindFidelity,
  resolveRewindFileCapability,
  surveyRewindRemoval,
} from '../../../../../../src/renderer/src/utils/chat/chatHistoryRewind.utils'
import { buildRewindNoticeText } from '../../../../../../src/renderer/src/utils/chat/chatRewindNotice.utils'

function message(id: string, role: 'user' | 'assistant', text = id): ChatMessage {
  const built = { id, role, blocks: [{ type: 'text', text }], timestamp: 1 } as ChatMessage
  if (role === 'user') built.conversationKind = 'turn-input'
  return built
}

function toolMessage(id: string, result: unknown, isRunning = false): ChatMessage {
  return {
    ...message(id, 'assistant'),
    blocks: [
      {
        type: 'tool-call',
        toolCallId: `${id}-call`,
        toolName: 'project:edit',
        args: {},
        result,
        isRunning,
      },
    ],
  } as ChatMessage
}

const notice = { ...message('notice', 'user'), conversationKind: 'system-notice' } as ChatMessage

void describe('rewind preview', () => {
  void test('counts the files that finished tool calls changed', () => {
    const survey = surveyRewindRemoval([
      message('u1', 'user'),
      toolMessage('a1', { changedFiles: ['src/a.ts'] }),
      toolMessage('a2', { transactions: [{ changedFiles: ['src/b.ts', 'src/a.ts'] }] }),
      toolMessage('a3', undefined, true),
    ])

    assert.deepEqual(survey.changedFilePaths, ['src/a.ts', 'src/b.ts'])
    assert.equal(survey.toolCallCount, 2)
    assert.equal(survey.removedTurnCount, 1)
    assert.equal(survey.removedMessageCount, 4)
  })

  void test('mentions files only in project spaces after tools ran, and never offers to restore them', () => {
    const touched = { changedFilePaths: ['src/a.ts'], toolCallCount: 1 }

    assert.deepEqual(
      resolveRewindFileCapability({ ...touched, space: WorkspaceSpaceKind.System }),
      { kind: 'out-of-scope' }
    )
    assert.deepEqual(
      resolveRewindFileCapability({
        space: WorkspaceSpaceKind.Project,
        changedFilePaths: [],
        toolCallCount: 0,
      }),
      { kind: 'nothing-to-restore' }
    )
    assert.deepEqual(
      resolveRewindFileCapability({ ...touched, space: WorkspaceSpaceKind.Project }),
      { kind: 'no-snapshot', changedFileCount: 1 }
    )
    assert.equal(
      readMessage('zh-CN', 'chat.rewindDialogNoSnapshot'),
      '检测到 {files} 个文件已更改；回退只撤回对话，这些文件保持当前内容。'
    )
  })
})

void describe('rewind notice', () => {
  void test('a rewind without tool calls leaves no trace', () => {
    const survey = surveyRewindRemoval([message('u1', 'user'), message('a1', 'assistant')])

    assert.equal(resolveRewindFidelity(survey), 'clean')
    assert.equal(buildRewindNoticeText({ locale: 'zh-CN', fidelity: 'clean', survey }), null)
  })

  void test('tells the model the files kept their changes', () => {
    const survey = surveyRewindRemoval([
      message('u1', 'user'),
      toolMessage('a1', { changedFiles: ['src/a.ts'] }),
    ])
    const text = buildRewindNoticeText({
      locale: 'zh-CN',
      fidelity: resolveRewindFidelity(survey),
      survey,
    })

    assert.equal(text?.summary, '已回退 1 轮对话（2 条消息）· 文件未回退')
    assert.match(
      text?.detail ?? '',
      /文件未回退：以下文件在被移除的那几轮里被改动过.*—— src\/a\.ts。/u
    )
  })

  void test('a removed earlier notice keeps the rewind from counting as clean', () => {
    const survey = surveyRewindRemoval([message('u1', 'user'), notice])
    const text = buildRewindNoticeText({
      locale: 'en-US',
      fidelity: resolveRewindFidelity(survey),
      survey,
    })

    assert.equal(resolveRewindFidelity(survey), 'diverged')
    assert.match(text?.detail ?? '', /earlier rewind notice/u)
  })
})

void describe('rewinding the session', () => {
  void test('removes the target message and everything after it', () => {
    const session = {
      ...createSession(),
      messages: [message('u1', 'user'), message('a1', 'assistant'), message('u2', 'user')],
    }
    const result = rewindSessionBeforeMessage(session, 'a1', 10)

    assert.deepEqual(
      result?.session.messages.map((entry) => entry.id),
      ['u1']
    )
    assert.deepEqual(
      result?.removedMessages.map((entry) => entry.id),
      ['a1', 'u2']
    )
    assert.equal(rewindSessionBeforeMessage(session, 'missing'), null)
  })
})
