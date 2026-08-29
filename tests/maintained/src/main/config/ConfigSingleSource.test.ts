/**
 * 「设置/配置单源」修缮批的归一化回归。
 *
 * 锁定辅助任务开关、浏览器配置与当前正式版配置形状。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DefaultBrowserAutomationMode,
  DefaultBrowserSearchEngine,
} from '@velaros-ai/browser/core/contracts'

import { ToggleableAuxiliaryModelTaskIds } from '../../../../../packages/ipc/src/desktopConfigContracts'

import { ConfigNormalizer } from '../../../../../src/main/config/Normalizer'
import {
  DefaultChatConfig,
  DefaultSystemConfig,
} from '../../../../../src/shared/constants/config'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

function normalize(input: Parameters<ConfigNormalizer['normalizeStore']>[0]) {
  return new ConfigNormalizer(createTestModelProviderCollection()).normalizeStore(input)
}

void describe('辅助任务 enabled 轴', () => {
  void test('显式开关值原样保留', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: { thinkingTranslation: { model: '', enabled: false } },
      },
    })

    assert.equal(normalized.system.auxiliaryModels.thinkingTranslation.enabled, false)
  })

  void test('两处都缺席时，可切换辅助功能均落出厂值（关闭）', () => {
    const normalized = normalize({})

    assert.equal(normalized.system.auxiliaryModels.thinkingTranslation.enabled, false)
    assert.equal(normalized.system.auxiliaryModels.chatSuggestions.enabled, false)
  })

  void test('下一步建议已显式开启时保留用户选择', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: { chatSuggestions: { model: '', enabled: true } },
      },
    })

    assert.equal(normalized.system.auxiliaryModels.chatSuggestions.enabled, true)
  })

  void test('开关不影响该任务的 provider/model 选择', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: {
          thinkingTranslation: { provider: 'openai', model: 'gpt-5.5-mini', enabled: true },
        },
      },
    })

    assert.deepEqual(normalized.system.auxiliaryModels.thinkingTranslation, {
      provider: 'openai',
      model: 'gpt-5.5-mini',
      enabled: true,
    })
  })
})

void describe('辅助任务 enabled 轴：只有可切换任务带这条轴', () => {
  void test('不可切换任务盘上写了 enabled 也被丢掉（不留诱饵字段）', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: {
          gitCommitMessage: { model: '', enabled: false },
          subAgentGuidanceRelay: { model: '', enabled: false },
          webAgentDispatch: { model: '', enabled: false },
        },
      },
    })

    assert.equal('enabled' in normalized.system.auxiliaryModels.gitCommitMessage, false)
    assert.equal('enabled' in normalized.system.auxiliaryModels.subAgentGuidanceRelay, false)
    assert.equal('enabled' in normalized.system.auxiliaryModels.webAgentDispatch, false)
  })

  void test('可切换清单与出厂值表逐格对齐（漏接一个即红）', () => {
    const defaults = DefaultSystemConfig.auxiliaryModels
    const withSwitch = Object.entries(defaults)
      .filter(([, config]) => 'enabled' in config)
      .map(([taskId]) => taskId)
      .sort()

    assert.deepEqual(withSwitch, [...ToggleableAuxiliaryModelTaskIds].sort())
  })
})

void describe('浏览器配置单源', () => {
  void test('缺省落浏览器包导出的出厂值', () => {
    const normalized = normalize({})

    assert.deepEqual(normalized.browser, {
      searchEngine: DefaultBrowserSearchEngine,
      automationMode: DefaultBrowserAutomationMode,
    })
  })

  void test('合法值原样保留（不被归一化打回默认）', () => {
    const normalized = normalize({ browser: { searchEngine: 'bing', automationMode: 'external' } })

    assert.deepEqual(normalized.browser, { searchEngine: 'bing', automationMode: 'external' })
  })

  void test('认不出的值回落默认，不拒绝整份配置', () => {
    const normalized = normalize({
      // 持久层 schema 会先把非法枚举吃掉，这里模拟绕过 schema 的直接输入。
      browser: { searchEngine: 'duckduckgo', automationMode: 'cdp' } as never,
    })

    assert.deepEqual(normalized.browser, {
      searchEngine: DefaultBrowserSearchEngine,
      automationMode: DefaultBrowserAutomationMode,
    })
  })
})

void describe('偏好配置当前形状', () => {
  void test('历史编辑器与提示词字段不会进入运行期配置', () => {
    const normalized = normalize({
      chat: { systemPromptAppend: 'legacy prompt' } as never,
      system: { defaultEditor: 'vscode' } as never,
    })

    assert.equal('systemPromptAppend' in normalized.chat, false)
    assert.equal('defaultEditor' in normalized.system, false)
    assert.equal('systemPromptAppend' in DefaultChatConfig, false)
    assert.equal('defaultEditor' in DefaultSystemConfig, false)
  })
})

void describe('OpenAI-compatible Gateway provider identity', () => {
  void test('历史内部 id 只在读取边界迁移，运行态统一使用产品 provider id', () => {
    const normalized = normalize({
      chat: {
        provider: 'freellmapi',
        apiKey: 'gateway-key',
        baseURL: 'https://gateway.example/v1',
        model: 'gateway-model',
      },
      system: {
        providerRuntimeConfigs: [
          {
            provider: 'freellmapi',
            enabled: true,
            apiKey: 'gateway-key',
            baseURL: 'https://gateway.example/v1',
            defaultModel: 'gateway-model',
          },
        ],
      },
    })

    assert.equal(normalized.chat.provider, 'openai-compatible-gateway')
    assert.equal(normalized.chat.apiKey, 'gateway-key')
    assert.equal(normalized.chat.baseURL, 'https://gateway.example/v1')
    assert.equal(normalized.chat.model, 'gateway-model')
    assert.deepEqual(
      normalized.system.providerRuntimeConfigs.filter(
        ({ provider }) => provider === 'openai-compatible-gateway'
      ),
      [
        {
          provider: 'openai-compatible-gateway',
          enabled: true,
          apiKey: 'gateway-key',
          baseURL: 'https://gateway.example/v1',
          defaultModel: 'gateway-model',
          providerScript: undefined,
        },
      ]
    )
    assert.equal(
      normalized.system.providerRuntimeConfigs.some(
        ({ provider }) => provider === ('freellmapi' as never)
      ),
      false
    )
  })
})

void describe('reasoningLanguage 已从配置面删除', () => {
  void test('出厂系统配置里没有这个字段', () => {
    assert.equal('reasoningLanguage' in DefaultSystemConfig, false)
  })

  void test('盘上残留的旧值不会被读回运行期配置', () => {
    const normalized = normalize({ system: { reasoningLanguage: 'zh' } as never })

    assert.equal('reasoningLanguage' in normalized.system, false)
  })
})

void describe('Remote Host 已从运行期配置删除', () => {
  void test('出厂系统配置不再暴露远程主机入口', () => {
    const normalized = normalize({})

    assert.equal('remoteHost' in normalized.system, false)
    assert.equal('remoteHost' in DefaultSystemConfig, false)
  })

  void test('盘上的历史连接配置不会被读回运行期', () => {
    const normalized = normalize({
      system: {
        remoteHost: {
          enabled: true,
          label: ' windows-main ',
          url: ' ws://100.64.0.2/v1/remote-node/ws ',
          pairingCode: ' 123456 ',
        },
      },
    })

    assert.equal('remoteHost' in normalized.system, false)
  })
})
