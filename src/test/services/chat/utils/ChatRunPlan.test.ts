/**
 * @test-meta
 * title: 聊天运行计划
 * summary: 服务 · 聊天：验证单次聊天执行的模型、surface、run profile 与编排器开关在同一处解析。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatConfig, ChatSendRequest, SystemConfig } from '@velaros/core/types'

import { resolveChatRunPlan } from '../../../../main/chat/RunPlan'

function requestWithSpace(
  request: ChatSendRequest,
  space: 'system' | 'project' | 'browser'
): ChatSendRequest {
  return { ...request, space } as ChatSendRequest
}

function createChatConfig(): ChatConfig {
  return {
    provider: 'openrouter',
    model: 'deepseek/deepseek-v3.2',
    apiKey: 'chat-key',
    baseURL: 'https://example.test/v1',
    systemPromptAppend: '',
  }
}

function createSystemConfig(
  advancedRuntime: Partial<SystemConfig['advancedRuntime']> = {}
): Pick<SystemConfig, 'providerRuntimeConfigs' | 'advancedRuntime'> {
  return {
    providerRuntimeConfigs: [],
    advancedRuntime: {
      runProfileOverride: 'auto',
      autoMemoryEnabled: true,
      workspaceSandboxEnabled: true,
      contextAttentionRouterEnabled: false,
      contextAttentionRouterMode: 'off',
      permissionConfirmationMode: 'standard-open',
      ...advancedRuntime,
    },
  }
}

test('resolveChatRunPlan gates orchestrator defaults through the resolved surface policy', () => {
  const plan = resolveChatRunPlan({
    request: {
      sessionId: 'session-memory-plan',
      messages: [],
      agentSurfaceId: 'memory-manager',
      runProfile: 'expanded',
      orchestratorMode: 'on',
    } as ChatSendRequest,
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(plan.surfaceProfile.id, 'memory-manager')
  assert.equal(plan.requestOptions.runProfile, 'expanded')
  assert.equal(plan.orchestratorMode, 'off')
})

test('resolveChatRunPlan treats explicit agentSurfaceId as the canonical surface decision', () => {
  const plan = resolveChatRunPlan({
    request: {
      sessionId: 'session-surface-plan',
      messages: [],
      agentSurfaceId: 'chat',
      developerContext: 'memory-manager',
      orchestratorMode: 'on',
    } satisfies ChatSendRequest,
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(plan.surfaceProfile.id, 'chat')
  assert.equal(plan.orchestratorMode, 'on')
})

test('resolveChatRunPlan uses the project-scoped request orchestrator selection', () => {
  const projectOn = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-project-orchestrator-on',
        messages: [],
        agentSurfaceId: 'chat',
        orchestratorMode: 'on',
      } satisfies ChatSendRequest,
      'project'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })
  const projectOff = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-project-orchestrator-off',
        messages: [],
        agentSurfaceId: 'chat',
        orchestratorMode: 'off',
      } satisfies ChatSendRequest,
      'project'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(projectOn.orchestratorMode, 'on')
  assert.equal(projectOff.orchestratorMode, 'off')
})

test('resolveChatRunPlan disables orchestrator outside the project workspace space', () => {
  const browserPlan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-browser-orchestrator',
        messages: [],
        agentSurfaceId: 'chat',
        orchestratorMode: 'on',
      } satisfies ChatSendRequest,
      'browser'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(browserPlan.requestOptions.space, 'browser')
  assert.equal(browserPlan.orchestratorMode, 'off')
})

test('resolveChatRunPlan 不再由 system space 推断纯聊天', () => {
  const plan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-system-space',
        messages: [],
      } satisfies ChatSendRequest,
      'system'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  // 解耦：System 工作区默认是完整 Agent，未显式传 pureChatMode 即 false。
  assert.equal(plan.requestOptions.space, 'system')
  assert.equal(plan.requestOptions.pureChatMode, false)
})

test('resolveChatRunPlan 按显式 pureChatMode 进入纯聊天（与 space 无关）', () => {
  const plan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-pure',
        messages: [],
        pureChatMode: true,
        goalMode: true,
        promptFeatures: ['plan'],
      } as ChatSendRequest,
      'system'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(plan.requestOptions.pureChatMode, true)
  assert.equal(plan.requestOptions.goalMode, false)
  assert.deepEqual(plan.requestOptions.promptFeatures, [])
})

test('resolveChatRunPlan keeps workspace space on the agent path and ignores old disabling fields', () => {
  const plan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-project-space',
        messages: [],
        autoMemoryEnabled: false,
        workspaceSandboxEnabled: false,
        webSearchEnabled: false,
        runProfile: 'tiny',
        goalMode: true,
        promptFeatures: ['plan'],
      } as ChatSendRequest,
      'project'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(plan.requestOptions.space, 'project')
  assert.equal(plan.requestOptions.pureChatMode, false)
  assert.equal(plan.requestOptions.autoMemoryEnabled, true)
  assert.equal(plan.requestOptions.workspaceSandboxEnabled, true)
  assert.equal(Object.hasOwn(plan.requestOptions, 'webSearchEnabled'), false)
  assert.equal(plan.requestOptions.runProfile, 'tiny')
  assert.equal(plan.requestOptions.goalMode, true)
  assert.deepEqual(plan.requestOptions.promptFeatures, ['plan'])
})

test('resolveChatRunPlan preserves browser space while leaving browser control as stage state', () => {
  const plan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-browser-space',
        messages: [],
        browserControlMode: 'screen-first',
      } satisfies ChatSendRequest,
      'browser'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig(),
  })

  assert.equal(plan.requestOptions.space, 'browser')
  assert.equal(plan.requestOptions.pureChatMode, false)
  assert.equal(plan.requestOptions.browserControlMode, 'code-first')
})

test('resolveChatRunPlan preserves run profile while applying global advanced runtime booleans', () => {
  const plan = resolveChatRunPlan({
    request: requestWithSpace(
      {
        sessionId: 'session-project-advanced-runtime',
        messages: [],
        autoMemoryEnabled: true,
        workspaceSandboxEnabled: true,
        runProfile: 'tiny',
      } as ChatSendRequest,
      'project'
    ),
    chatConfig: createChatConfig(),
    systemConfig: createSystemConfig({
      runProfileOverride: 'compact',
      autoMemoryEnabled: false,
      workspaceSandboxEnabled: false,
    }),
  })

  assert.equal(plan.requestOptions.runProfile, 'tiny')
  assert.equal(plan.requestOptions.autoMemoryEnabled, false)
  assert.equal(plan.requestOptions.workspaceSandboxEnabled, false)
})
