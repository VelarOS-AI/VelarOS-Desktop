import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildHostInstructionManifest,
  buildHostInstructions,
} from '@main/domain/rules/ConversationRules'
import {
  memoryCandidateFromEvidence,
  MemoryExtractionInstructions,
  validateMemoryExtraction,
} from '@main/domain/rules/MemoryCaptureRules'

void test('direct execution and conditional delegation apply to both locales', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    const instructions = buildHostInstructions({ locale })
    assert.match(instructions, /默认由当前 agent 直接完成任务/)
    assert.match(instructions, /不把调研、计划、委派和全量验证当作每次任务的固定前置流程/)
    assert.match(instructions, /单次搜索、读几个文件、局部修改不先派子 agent 调研/)
    assert.match(instructions, /用户明确要求协作时可委派/)
    assert.match(instructions, /子 agent 同样遵守，避免层层转派/)
    assert.match(instructions, /完整门禁遵守项目及运行时要求/)
    assert.match(instructions, /准确完成任务/)
    assert.match(instructions, /不猜测成功，不隐藏失败/)
    assert.doesNotMatch(instructions, /当前启用计划模式|memory.recall/)
  }
})

void test('efficiency policy preserves explicit modes, memory and reply language', () => {
  const instructions = buildHostInstructions({
    locale: 'en-US',
    executionModes: ['goal', 'plan'],
    memoryEnabled: true,
  })
  assert.match(instructions, /面向用户的回复使用English/)
  assert.match(instructions, /当前启用目标模式/)
  assert.match(instructions, /当前启用计划模式：先列出可验证的步骤/)
  assert.match(instructions, /memory.recall/)
  assert.match(instructions, /默认由当前 agent 直接完成任务/)
})

void test('only explicitly xhigh or max reasoning permits proactive delegation', () => {
  for (const reasoningLevel of ['low', 'medium', 'high', undefined] as const) {
    const instructions = buildHostInstructions({ reasoningLevel })
    assert.match(instructions, /默认自己完成，不主动派子 agent/)
    assert.match(instructions, /用户明确要求协作时可委派/)
    assert.doesNotMatch(instructions, /允许主动委派/)
  }
  for (const reasoningLevel of ['xhigh', 'max'] as const) {
    const instructions = buildHostInstructions({ reasoningLevel })
    assert.match(instructions, /允许主动委派/)
    assert.match(instructions, /高深度不等于必须委派/)
    assert.match(instructions, /单次搜索、读几个文件、局部修改不先派子 agent 调研/)
    assert.doesNotMatch(instructions, /默认自己完成，不主动派子 agent/)
  }
})

void test('memory recall is driven by missing information rather than trigger words', () => {
  const instructions = buildHostInstructions({ memoryEnabled: true })
  assert.match(instructions, /仅当当前上下文缺少影响本次决策/)
  assert.match(instructions, /不因“之前、继续”等词机械召回/)
  assert.match(instructions, /不新增授权或确认要求/)
  assert.match(instructions, /memory.recall/)
  assert.doesNotMatch(buildHostInstructions({ memoryEnabled: false }), /memory.recall/)
})

void test('extraction instructions distinguish quotations from inferred authority', () => {
  assert.match(
    MemoryExtractionInstructions,
    /不得将助手建议、previousSummary 或 existing 中的推断升级为用户约束或授权条件/
  )
  assert.match(MemoryExtractionInstructions, /用户说“分析并修改”不等于“必须先征求确认”/)
  assert.match(MemoryExtractionInstructions, /引用存在不证明整条推断成立/)
  assert.match(MemoryExtractionInstructions, /assistant 来源只更新摘要，memories 返回空数组/)
})

void test('structured manifest identifies every enabled block and excludes specialist rules', () => {
  const manifest = buildHostInstructionManifest({ locale: 'zh-CN', memoryEnabled: true })
  const enabled = manifest.blocks.filter((block) => block.enabled)
  assert.equal(new Set(enabled.map((block) => block.id)).size, enabled.length)
  for (const block of enabled) {
    assert.equal(block.chars, block.text.length)
    assert.ok(manifest.text.includes(block.text))
    assert.ok(block.source.endsWith('ConversationInstructions.ts'))
    assert.ok(block.enabledReason)
  }
  assert.doesNotMatch(manifest.text, /内联 JavaScript|浏览器 v 标志|共享页单人操作|子任务说明首行/)
  assert.equal(manifest.blocks.find((block) => block.id === 'desktop.mode.plan')?.enabled, false)
})

void test('memory preserves useful summaries alongside exact evidence', () => {
  const candidate = memoryCandidateFromEvidence({
    id: 'authorization',
    type: 'user',
    title: '修改偏好',
    description: '用户希望直接分析并修复问题',
    content: '用户希望分析问题后直接修改。',
    evidence: { quote: '请分析并修改这个问题' },
  })
  assert.equal(candidate.title, '修改偏好')
  assert.equal(candidate.content, '用户希望分析问题后直接修改。')
  assert.equal(candidate.description, '用户希望直接分析并修复问题')
  assert.equal(candidate.evidence.quote, '请分析并修改这个问题')
})

void test('worker manifest records the worker audience', () => {
  const manifest = buildHostInstructionManifest({ locale: 'zh-CN' }, 'worker')
  assert.ok(manifest.blocks.every((block) => block.audience === 'worker'))
  assert.doesNotMatch(manifest.text, /audience=|enabledReason=|<!--/)
})

void test('validateMemoryExtraction retains summaries and validates evidence', () => {
  const result = validateMemoryExtraction(
    {
      id: 'job',
      sequence: 1,
      account: 'account',
      scope: 'scope',
      sessionId: 'session',
      sourceId: 'source',
      role: 'user',
      text: '请分析并修改这个问题',
      timestamp: '2026-11-02T00:00:00.000Z',
      outcome: 'submitted',
      attempts: 0,
      retryAt: 0,
      plan: null,
      revisions: {},
    },
    {
      summary: '',
      memories: [
        {
          id: 'authorization',
          type: 'user',
          title: '修改偏好',
          description: '分析并修复',
          content: '用户希望分析后直接修复当前问题。',
          evidence: { quote: '请分析并修改这个问题' },
        },
      ],
    }
  )
  assert.deepEqual(result.memories[0], {
    id: 'authorization',
    type: 'user',
    title: '修改偏好',
    description: '分析并修复',
    content: '用户希望分析后直接修复当前问题。',
    evidence: { quote: '请分析并修改这个问题' },
  })
})

void test('model text contains only enabled rule bodies, not audit metadata', () => {
  for (const audience of ['main', 'worker'] as const) {
    const manifest = buildHostInstructionManifest({ memoryEnabled: true }, audience)
    assert.equal(
      manifest.text,
      manifest.blocks
        .filter((block) => block.enabled)
        .map((block) => block.text)
        .join('\n')
    )
    assert.doesNotMatch(manifest.text, /<!--|enabledReason=|revision=|source=|### desktop\./)
    assert.match(manifest.text, /最小充分检查/)
    assert.match(manifest.text, /必要检查通过即收尾/)
  }
})

void test('instruction revisions follow content without manual version maintenance', () => {
  const zh = buildHostInstructionManifest({ locale: 'zh-CN' })
  const en = buildHostInstructionManifest({ locale: 'en-US' })
  const again = buildHostInstructionManifest({ locale: 'zh-CN' })
  assert.deepEqual(zh, again)
  for (const block of zh.blocks) {
    assert.match(block.revision, /^[a-f0-9]{64}$/)
    const other = en.blocks.find((item) => item.id === block.id)!
    assert.equal(block.revision === other.revision, block.text === other.text)
  }
})
