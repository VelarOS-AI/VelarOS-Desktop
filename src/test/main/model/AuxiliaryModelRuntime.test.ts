/**
 * @test-meta
 * title: 辅助任务模型解析
 * summary: 主进程 · 模型：验证后台辅助任务可从系统配置选择独立模型，并在不可用时回退主聊天模型。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { DefaultSystemConfig } from '@velaros/core/constants/config'
import type { ChatConfig, SystemConfig } from '@velaros/core/types'
import type { AgentModelResolver } from '@velaros/model-runtime'

import { resolveAuxiliaryModelRuntime } from '../../../main/model/AuxiliaryModelRuntime'

const chatConfig: ChatConfig = {
  provider: 'openai',
  apiKey: 'main-key',
  baseURL: '',
  model: 'gpt-main',
  systemPromptAppend: '',
}

function systemConfig(patch: Partial<SystemConfig> = {}): SystemConfig {
  return {
    ...DefaultSystemConfig,
    ...patch,
  }
}

test('resolveAuxiliaryModelRuntime uses the task-specific provider and model', async () => {
  const calls: ChatConfig[] = []
  const modelResolver = {
    resolve: async (config: ChatConfig) => {
      calls.push(config)
      return {
        providerId: config.provider,
        model: config.model,
      }
    },
  } as unknown as AgentModelResolver

  const runtime = await resolveAuxiliaryModelRuntime({
    taskId: 'gitCommitMessage',
    chatConfig,
    systemConfig: systemConfig({
      auxiliaryModels: {
        ...DefaultSystemConfig.auxiliaryModels,
        gitCommitMessage: {
          provider: 'anthropic',
          model: 'claude-haiku-4-6',
        },
      },
    }),
    modelResolver,
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.provider, 'anthropic')
  assert.equal(calls[0]?.model, 'claude-haiku-4-6')
  assert.equal((runtime as any).providerId, 'anthropic')
})

test('resolveAuxiliaryModelRuntime falls back to chat config when a task-specific model fails', async () => {
  const calls: ChatConfig[] = []
  const modelResolver = {
    resolve: async (config: ChatConfig) => {
      calls.push(config)
      if (config.provider === 'anthropic') throw new Error('provider disabled')
      return {
        providerId: config.provider,
        model: config.model,
      }
    },
  } as unknown as AgentModelResolver

  const runtime = await resolveAuxiliaryModelRuntime({
    taskId: 'memoryCuration',
    chatConfig,
    systemConfig: systemConfig({
      auxiliaryModels: {
        ...DefaultSystemConfig.auxiliaryModels,
        memoryCuration: {
          provider: 'anthropic',
          model: 'claude-haiku-4-6',
        },
      },
    }),
    modelResolver,
  })

  assert.equal(calls.length, 2)
  assert.equal(calls[0]?.provider, 'anthropic')
  assert.equal(calls[1]?.provider, 'openai')
  assert.equal((runtime as any).providerId, 'openai')
})
