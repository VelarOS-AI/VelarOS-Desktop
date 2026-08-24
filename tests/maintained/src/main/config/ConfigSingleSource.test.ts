/**
 * 「设置/配置单源」修缮批的归一化回归。
 *
 * 三件事各锁一组，全部是纯函数断言（读入旧形状 → 写出新形状）：
 *  ① 思考翻译开关从 `system.autoTranslateThinking` 迁进任务表的 `enabled`，写只写新位置；
 *  ② `enabled` 轴是结构性的——不可切换的任务即使盘上写了也不得出现在归一化结果里；
 *  ③ 浏览器枚举/默认值单源到浏览器包，非法值回落默认而不是被抹成别的合法值。
 * 外加 `reasoningLanguage` 已从配置面整条删除的形状断言（它曾是"只写不读"的死旋钮）。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DefaultBrowserAutomationMode,
  DefaultBrowserSearchEngine,
} from '@velaros-ai/browser/core/contracts'

import { ToggleableAuxiliaryModelTaskIds } from '../../../../../packages/ipc/src/desktopConfigContracts'

import { ConfigNormalizer } from '../../../../../src/main/config/Normalizer'
import { DefaultSystemConfig } from '../../../../../src/shared/constants/config'
import { createTestModelProviderCollection } from '../model/modelProviderFixture'

function normalize(input: Parameters<ConfigNormalizer['normalizeStore']>[0]) {
  return new ConfigNormalizer(createTestModelProviderCollection()).normalizeStore(input)
}

void describe('辅助任务 enabled 轴：思考翻译开关迁移', () => {
  void test('旧顶层字段 autoTranslateThinking=true 迁进 thinkingTranslation.enabled', () => {
    const normalized = normalize({ system: { autoTranslateThinking: true } })

    assert.equal(normalized.system.auxiliaryModels.thinkingTranslation.enabled, true)
    // 旧字段不再是运行期配置的一部分——只在归一化时被读一次。
    assert.equal('autoTranslateThinking' in normalized.system, false)
  })

  void test('新位置显式写了就赢过旧字段（迁移只在缺席时兜底）', () => {
    const normalized = normalize({
      system: {
        autoTranslateThinking: true,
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

  void test('旧字段迁移不影响该任务的 provider/model 选择', () => {
    const normalized = normalize({
      system: {
        autoTranslateThinking: true,
        auxiliaryModels: { thinkingTranslation: { provider: 'openai', model: 'gpt-5.5-mini' } },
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
