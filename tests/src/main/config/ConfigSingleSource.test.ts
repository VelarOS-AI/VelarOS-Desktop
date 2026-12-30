/**
 * 「设置/配置单源」修缮批的归一化回归。
 *
 * 锁定辅助模型覆盖、浏览器配置与当前正式版配置形状。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { z } from 'zod'

import { DefaultBrowserSearchEngine } from '@velaros-ai/capabilities/browser/contracts'

import { createConfigNormalizer } from '../../../../src/main/application/services/ConfigNormalizer'
import { PersistedConfigStoreSchema } from '../../../../src/main/domain/rules/ConfigSchema'
import { DefaultChatConfig, DefaultSystemConfig } from '../../../../src/shared/constants/config'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

function normalize(input: z.input<typeof PersistedConfigStoreSchema>) {
  return createConfigNormalizer(createTestModelProviderCollection()).normalizeStore(
    PersistedConfigStoreSchema.parse(input)
  )
}

void test('empty and unfinished custom endpoints do not block settings startup', () => {
  for (const baseURL of ['', 'unfinished-endpoint']) {
    const normalized = normalize({
      system: { providerRuntimeConfigs: [{ provider: 'anthropic-messages', baseURL }] },
    })
    assert.equal(
      normalized.system.providerRuntimeConfigs.find((row) => row.provider === 'anthropic-messages')
        ?.baseURL,
      baseURL
    )
  }
})

void describe('统一辅助模型', () => {
  void test('默认跟随主模型，下一步建议开启', () => {
    assert.deepEqual(normalize({}).system.auxiliaryModel, DefaultSystemConfig.auxiliaryModel)
    assert.deepEqual(DefaultSystemConfig.auxiliaryModel, {
      enabled: true,
      provider: '',
      model: '',
      reasoningLevel: 'auto',
      nextSuggestions: true,
      skillCapture: true,
    })
  })

  void test('关闭后保留模型选择和独立的功能授权', () => {
    const auxiliaryModel = {
      provider: 'openai',
      model: 'context-small',
      reasoningLevel: 'high' as const,
      enabled: false,
      nextSuggestions: true,
      skillCapture: true,
    }
    assert.deepEqual(
      normalize({ system: { auxiliaryModel } }).system.auxiliaryModel,
      auxiliaryModel
    )
  })

  void test('不读取旧的任务模型表，残缺的模型选择恢复为跟随主模型', () => {
    const system = normalize({
      system: {
        auxiliaryModels: {
          chatSuggestions: { provider: 'openai', model: 'obsolete', enabled: true },
        },
        auxiliaryModel: { provider: 'openai', model: '  ' },
      },
    }).system
    assert(!('auxiliaryModels' in system))
    assert.deepEqual(system.auxiliaryModel, DefaultSystemConfig.auxiliaryModel)
  })
})

void describe('浏览器配置单源', () => {
  void test('缺省落浏览器包导出的出厂值', () => {
    const normalized = normalize({})

    assert.deepEqual(normalized.browser, {
      searchEngine: DefaultBrowserSearchEngine,
    })
  })

  void test('合法值原样保留（不被归一化打回默认）；旧配置里的浏览器承载模式丢掉', () => {
    const normalized = normalize({
      // 用内置还是外部浏览器已经不是设置（按工作区定），旧配置文件里还留着这一项。
      browser: { searchEngine: 'bing', automationMode: 'external' } as never,
    })

    assert.deepEqual(normalized.browser, { searchEngine: 'bing' })
  })

  void test('非法枚举在持久化边界拒绝，不交给归一化器重复校验', () => {
    assert.throws(() =>
      normalize({
        browser: { searchEngine: 'duckduckgo' } as never,
      })
    )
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
