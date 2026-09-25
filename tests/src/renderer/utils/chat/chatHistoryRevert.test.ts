import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  buildRevertMessageText,
  buildRevertPlan,
  surveyRevertedMessages,
} from '../../../../../src/renderer/src/utils/chat/chatHistoryRevert.utils'

function message(id: string, role: 'user' | 'assistant', text = id): ChatMessage {
  const built = { id, role, blocks: [{ type: 'text', text }], timestamp: 1 } as ChatMessage
  if (role === 'user') built.conversationKind = 'turn-input'
  return built
}

function scriptMessage(id: string, effects: Array<'none' | 'committed' | 'unknown'>): ChatMessage {
  return {
    ...message(id, 'assistant'),
    blocks: [
      {
        type: 'script-execution',
        id: `${id}-script`,
        turnId: id,
        status: 'succeeded',
        source: '',
        sourceTruncated: false,
        error: null,
        calls: effects.map((effect) => ({
          module: 'velaros:project',
          operation: 'edit',
          status: 'succeeded',
          effect,
          input: '{}',
          output: '{}',
          inputTruncated: false,
          outputTruncated: false,
        })),
      },
    ],
  } as ChatMessage
}

void describe('revert', () => {
  void test('counts the turns and the calls whose effects stay in place', () => {
    const survey = surveyRevertedMessages([
      message('u1', 'user'),
      scriptMessage('a1', ['none', 'committed']),
      message('u2', 'user'),
      scriptMessage('a2', ['unknown']),
    ])

    assert.deepEqual(survey, { messageCount: 4, turnCount: 2, effectCount: 2 })
    assert.deepEqual(buildRevertPlan(survey).files, { kind: 'no-snapshot', changedFileCount: 2 })
  })

  void test('a pure conversation says nothing about changes', () => {
    const survey = surveyRevertedMessages([message('u1', 'user'), message('a1', 'assistant')])

    assert.deepEqual(buildRevertPlan(survey).files, { kind: 'nothing-to-restore' })
    assert.equal(
      buildRevertMessageText({
        locale: 'zh-CN',
        from: message('u1', 'user', '帮我改 README'),
        survey,
      }),
      '撤回：请把从「帮我改 README」开始的 1 轮对话当作没有发生，之后以这条消息为准。'
    )
  })

  void test('the revert message tells the model the changes were not undone', () => {
    const from = message('u1', 'user', `${'很长的一句需求'.repeat(10)}`)
    const survey = surveyRevertedMessages([from, scriptMessage('a1', ['committed'])])
    const text = buildRevertMessageText({ locale: 'zh-CN', from, survey })

    assert.match(text, /^撤回：请把从「很长的一句需求.*…」开始的 1 轮对话/u)
    assert.match(text, /那几轮做过的 1 个改动（改文件、跑命令等）没有还原/u)
    assert.match(
      buildRevertMessageText({ locale: 'en-US', from, survey }),
      /^Revert: .* The 1 change\(s\) made in those turns/u
    )
  })
})
