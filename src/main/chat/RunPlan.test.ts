import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DefaultChatConfig } from '@velaros/core/constants/chat'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatSendRequest } from '@velaros/core/types'

import { resolveChatRunPlan } from './RunPlan'

function createRequest(overrides: Partial<ChatSendRequest> = {}): ChatSendRequest {
  return {
    sessionId: 'session-1',
    messages: [],
    ...overrides,
  }
}

void describe('resolveChatRunPlan', () => {
  void test('聊天使用当前会话请求的模型', () => {
    const plan = resolveChatRunPlan({
      request: createRequest({
        agentSurfaceId: 'chat',
        provider: DefaultChatConfig.provider,
        model: 'session-model',
      }),
      chatConfig: DefaultChatConfig,
      systemConfig: DefaultSystemConfig,
    })

    assert.equal(plan.chatConfig.model, 'session-model')
  })
})
