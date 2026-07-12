import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DefaultChatConfig } from '@velaros/core/constants/chat'
import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatSendRequest, SystemConfig } from '@velaros/core/types'

import { resolveChatRunPlan } from './RunPlan'

function createRequest(overrides: Partial<ChatSendRequest> = {}): ChatSendRequest {
  return {
    sessionId: 'session-1',
    messages: [],
    ...overrides,
  }
}

function createSystemConfig(
  memoryPageChat: SystemConfig['auxiliaryModels']['memoryPageChat']
): SystemConfig {
  return {
    ...DefaultSystemConfig,
    auxiliaryModels: {
      ...DefaultSystemConfig.auxiliaryModels,
      memoryPageChat,
    },
  }
}

void describe('resolveChatRunPlan memory page model', () => {
  void test('记忆管理面使用设置页指定的模型', () => {
    const plan = resolveChatRunPlan({
      request: createRequest({
        agentSurfaceId: 'memory-manager',
        provider: DefaultChatConfig.provider,
        model: 'session-model',
      }),
      chatConfig: DefaultChatConfig,
      systemConfig: createSystemConfig({
        provider: DefaultChatConfig.provider,
        model: 'memory-page-model',
      }),
    })

    assert.equal(plan.chatConfig.model, 'memory-page-model')
  })

  void test('跟随主聊天时忽略记忆会话残留的模型选择', () => {
    const plan = resolveChatRunPlan({
      request: createRequest({
        agentSurfaceId: 'memory-manager',
        provider: DefaultChatConfig.provider,
        model: 'session-model',
      }),
      chatConfig: DefaultChatConfig,
      systemConfig: createSystemConfig({ provider: 'chat-config', model: '' }),
    })

    assert.equal(plan.chatConfig.model, DefaultChatConfig.model)
  })

  void test('普通聊天仍使用会话请求的模型', () => {
    const plan = resolveChatRunPlan({
      request: createRequest({
        agentSurfaceId: 'chat',
        provider: DefaultChatConfig.provider,
        model: 'session-model',
      }),
      chatConfig: DefaultChatConfig,
      systemConfig: createSystemConfig({
        provider: DefaultChatConfig.provider,
        model: 'memory-page-model',
      }),
    })

    assert.equal(plan.chatConfig.model, 'session-model')
  })
})
