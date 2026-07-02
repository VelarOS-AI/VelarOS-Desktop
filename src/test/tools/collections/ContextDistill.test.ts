/**
 * @test-meta
 * title: Context Distill 工具
 * summary: 工具 · 内置：验证 distill_context 的注册、schema 边界与蒸馏台账输出。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ContextDistillToolName } from '@velaros/agent-runtime'

import {
  contextDistillTools,
  distillContextSchema,
} from '../../../main/tools/collections/builtin/ContextDistill.tool'

function createContext(): any {
  return {
    abortSignal: new AbortController().signal,
  }
}

test('distill_context 注册名与 microCompaction 消化边界常量一致', () => {
  assert.ok(contextDistillTools[ContextDistillToolName])
  assert.equal(contextDistillTools.distill_context.name, ContextDistillToolName)
})

test('distill_context 返回蒸馏台账与折叠说明', async () => {
  const output = (await contextDistillTools.distill_context.execute(
    {
      facts: ['折叠逻辑在 microCompaction.ts:169', '决策：边界检测按 toolName'],
      note: '机制完成，下一步补提示词',
    },
    createContext()
  )) as { distilled: boolean; facts: string[]; note: string | null; effect: string }

  assert.equal(output.distilled, true)
  assert.equal(output.facts.length, 2)
  assert.equal(output.note, '机制完成，下一步补提示词')
  assert.match(output.effect, /recall_context/)
})

test('distill_context note 缺省时返回 null', async () => {
  const output = (await contextDistillTools.distill_context.execute(
    { facts: ['fact'] },
    createContext()
  )) as { note: string | null }

  assert.equal(output.note, null)
})

test('distill_context schema 拒绝空事实与超限输入', () => {
  assert.equal(distillContextSchema.safeParse({ facts: [] }).success, false)
  assert.equal(distillContextSchema.safeParse({ facts: ['ok'] }).success, true)
  assert.equal(
    distillContextSchema.safeParse({ facts: Array.from({ length: 11 }, () => 'f') }).success,
    false
  )
  assert.equal(
    distillContextSchema.safeParse({ facts: ['x'.repeat(401)] }).success,
    false
  )
  assert.equal(
    distillContextSchema.safeParse({ facts: ['ok'], note: 'n'.repeat(301) }).success,
    false
  )
})
