/**
 * 「设置/配置单源」修缮批的归一化回归。
 *
 * 锁定辅助模型覆盖、浏览器配置与当前正式版配置形状。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { z } from 'zod'

import { DefaultBrowserSearchEngine } from '@velaros-ai/capabilities/browser/contracts'

import { AuxiliaryModelTaskIds } from '../../../../packages/ipc/src/desktopConfigContracts'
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

void describe('辅助模型覆盖', () => {
  void test('仅上下文管理默认开启，模型配置跟随当前聊天', () => {
    const normalized = normalize({})
    for (const task of AuxiliaryModelTaskIds)
      assert.deepEqual(normalized.system.auxiliaryModels[task], {
        provider: '',
        model: '',
        enabled: task === 'assistant',
      })
  })

  void test('保留配置文件的供应商和模型覆盖', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: { thinkingTranslation: { provider: 'openai', model: 'gpt-5.5-mini' } },
      },
    })
    assert.deepEqual(normalized.system.auxiliaryModels.thinkingTranslation, {
      provider: 'openai',
      model: 'gpt-5.5-mini',
      enabled: false,
    })
  })

  void test('关闭状态与缺省模型继承分别保存', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: { thinkingTranslation: { provider: '', model: '', enabled: false } },
      },
    })
    assert.deepEqual(normalized.system.auxiliaryModels.thinkingTranslation, {
      provider: '',
      model: '',
      enabled: false,
    })
  })
})

void describe('辅助任务表', () => {
  void test('上下文管理默认跟随主模型，允许单独选择或关闭', () => {
    assert.deepEqual(normalize({}).system.auxiliaryModels.assistant, {
      provider: '',
      model: '',
      enabled: true,
    })
    const assistant = {
      provider: 'openai',
      model: 'context-small',
      enabled: false,
      automaticMemory: true,
    }
    assert.deepEqual(
      normalize({ system: { auxiliaryModels: { assistant } } }).system.auxiliaryModels.assistant,
      assistant
    )
  })
  void test('已下线任务盘上留下的配置读时丢掉', () => {
    const normalized = normalize({
      system: {
        auxiliaryModels: {
          gitCommitMessage: { provider: 'openai', model: 'gpt-5.5' },
          webAgentDispatch: { provider: 'openai', model: 'gpt-5.5' },
        },
      },
    })

    assert.deepEqual(
      Object.keys(normalized.system.auxiliaryModels).sort(),
      [...AuxiliaryModelTaskIds].sort()
    )
  })

  void test('任务清单与出厂值表逐格对齐（漏接一个即红）', () => {
    assert.deepEqual(
      Object.keys(DefaultSystemConfig.auxiliaryModels).sort(),
      [...AuxiliaryModelTaskIds].sort()
    )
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
