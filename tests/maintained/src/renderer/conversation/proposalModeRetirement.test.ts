// 用途：方案模式（proposal）2026-08-05 降级为技能后的两条防回潮断言。
//
//  ① 存量数据自愈：磁盘上粘着 `proposal` 的会话/配置读进来时必须被剥除——feature 已不在
//     Desktop 目录里，留着会让输入区显示点不亮的芯片，并被 hook send 的「省略字段回落 session
//     默认」一路送回内核。
//  ② 历史不许坏：模式没了，但 `proposal:get` / `proposal:review` 两个工具和它们的审批卡是资产。
//     历史会话里已经存在的方案卡必须照常投影进渲染契约（工具名、卡片动作、文档产物一个不丢）。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../apps/desktop/src/shared/capabilities/DesktopCapabilityScopes'
import {
  DesktopPluginPromptFeatures,
  filterDesktopPromptFeaturesForScope,
  normalizeDesktopPromptFeatures,
  shouldDescribeDesktopPromptFeatureAsSelected,
} from '../../../../../apps/desktop/src/shared/capabilities/DesktopPromptFeatures'
import type { ProductConversationMessage } from '../../../../../apps/desktop/src/shared/conversation/ProductConversation'
import {
  projectProductConversationMessageForUi,
  projectPromptFeaturesForConversationUi,
  restoreConversationMessageForProduct,
} from '../../../../../apps/desktop/src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('retired proposal prompt feature is stripped from stored state', () => {
  void test('normalizer drops the retired id and keeps live features', () => {
    // 2026-08-06 拆轴后 `plan` 也不在能力目录里了（它是执行模式，走 executionModes），
    // 因此与已退役的 proposal 走同一条剥除路径——模式那一半由 resolveStoredChatSessionFields
    // 折进模式轴，两条路径合起来才是完整的存量迁移。
    assert.deepEqual(
      normalizeDesktopPromptFeatures(['plan', 'proposal', 'html-artifact']),
      ['html-artifact', 'widget']
    )
  })

  void test('normalizer also drops ids no host feature ever declared', () => {
    // 工具结果是模型可影响的输入；未登记的 id 与已退役的 id 走同一条剥除路径。
    assert.deepEqual(normalizeDesktopPromptFeatures(['proposal', 'not-a-feature']), [
      'widget',
      'html-artifact',
    ])
  })

  void test('keeps rendering protocols built in without presenting them as selected plugins', () => {
    assert.deepEqual(normalizeDesktopPromptFeatures([]), ['widget', 'html-artifact'])
    assert.deepEqual(filterDesktopPromptFeaturesForScope([], WorkspaceSpaceKind.System), [
      'widget',
      'html-artifact',
    ])
    assert.deepEqual(filterDesktopPromptFeaturesForScope([], WorkspaceSpaceKind.Project), [
      'widget',
    ])
    assert.deepEqual(filterDesktopPromptFeaturesForScope([], WorkspaceSpaceKind.Browser), [
      'widget',
    ])
    assert.deepEqual(filterDesktopPromptFeaturesForScope([], WorkspaceSpaceKind.Engine), [])
    assert.equal(DesktopPluginPromptFeatures.includes('widget'), false)
    assert.equal(DesktopPluginPromptFeatures.includes('html-artifact'), false)
    assert.equal(shouldDescribeDesktopPromptFeatureAsSelected('widget'), false)
    assert.equal(shouldDescribeDesktopPromptFeatureAsSelected('html-artifact'), false)
    assert.equal(shouldDescribeDesktopPromptFeatureAsSelected('office'), true)
  })

  void test('scope filter inherits the strip, so a stuck feature cannot survive one more hop', () => {
    assert.deepEqual(
      filterDesktopPromptFeaturesForScope(
        ['proposal', 'plan', 'html-artifact'],
        WorkspaceSpaceKind.System
      ),
      ['html-artifact', 'widget']
    )
  })

  void test('conversation ui projection no longer forwards the retired id', () => {
    assert.deepEqual(
      projectPromptFeaturesForConversationUi(['html-artifact', 'proposal']),
      ['html-artifact']
    )
  })
})

void describe('historical proposal review cards still render', () => {
  const historicalMessage: ProductConversationMessage = {
    id: 'msg-proposal-history',
    role: 'assistant',
    timestamp: 1_700_000_000_000,
    blocks: [
      {
        type: 'tool-call',
        toolCallId: 'call-1',
        toolName: 'proposal:review',
        categoryId: 'planning',
        args: { title: '统一认证改造方案' },
        result: { approved: true, proposalStatus: 'complete' },
        isRunning: false,
      },
      {
        type: 'user-action-card',
        card: {
          id: 'proposal-review:1:1700000000000',
          title: '统一认证改造方案',
          description: '收敛到单一会话来源，分两阶段迁移。',
          tone: 'info',
          icon: 'plan',
          blocking: true,
          artifact: {
            path: '/workspace/.velaros/artifacts/markdown/auth-proposal.md',
            label: '查看完整方案',
          },
          actions: [
            { kind: 'acknowledge', label: '批准方案', icon: 'confirm', disableAfterClick: true },
            { kind: 'reject', label: '退回修改', icon: 'reject', disableAfterClick: true },
          ],
          createdAt: 1_700_000_000_000,
        },
      },
    ],
  }

  void test('projects the proposal tool call and its approval card intact', () => {
    const projected = projectProductConversationMessageForUi(historicalMessage)
    const [toolBlock, cardBlock] = projected.blocks

    assert.equal(toolBlock?.type, 'tool-call')
    assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.toolName : null, 'proposal:review')
    // planning 是闭集里的合法分类；投影把它丢掉就意味着卡片失去分类图标。
    assert.equal(toolBlock?.type === 'tool-call' ? toolBlock.categoryId : null, 'planning')

    assert.equal(cardBlock?.type, 'user-action-card')
    if (cardBlock?.type !== 'user-action-card') return
    assert.equal(cardBlock.card.id, 'proposal-review:1:1700000000000')
    assert.equal(cardBlock.card.icon, 'plan')
    assert.deepEqual(
      cardBlock.card.actions.map((action) => action.kind),
      ['acknowledge', 'reject']
    )
    assert.equal(
      cardBlock.card.artifact?.path,
      '/workspace/.velaros/artifacts/markdown/auth-proposal.md'
    )
  })

  void test('round-trips back to the host model without losing the card', () => {
    const restored = restoreConversationMessageForProduct(
      projectProductConversationMessageForUi(historicalMessage)
    )
    const cardBlock = restored.blocks.find((block) => block.type === 'user-action-card')

    assert.ok(cardBlock)
    assert.equal(
      cardBlock.type === 'user-action-card' ? cardBlock.card.title : null,
      '统一认证改造方案'
    )
  })
})
