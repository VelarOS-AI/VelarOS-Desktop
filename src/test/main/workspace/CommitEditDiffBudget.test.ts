/**
 * @test-meta
 * title: 上下文感知的编辑预算
 * summary: 主进程 · 工作区：验证单次编辑 diff 预估 token 超过可用窗口比例时触发模型审核与分批指引。
 * area: main
 */
import { strict as assert } from 'node:assert'

import { test } from 'bun:test'

import type { PreparedPatch, PreparedTransaction } from '../../../../packages/workspace/src/types/edit'
import {
  assessTransactionDiffBudget,
  CommitDiffReviewCharsPerToken,
  CommitDiffReviewFallbackUsableContextTokens,
  CommitDiffReviewMinTriggerTokens,
  CommitDiffReviewTokenRatio,
  estimateDiffTokens,
  transactionDiffBudgetReason,
  transactionRequiresModelReview,
} from '../../../main/tools/collections/workspace/KernelToolShared'

function makePatch(path: string, changedLines: number, diffChars: number): PreparedPatch {
  return {
    patchId: `patch:${path}`,
    strategyId: 'text',
    path,
    diff: 'x'.repeat(diffChars),
    changedLines,
    risk: 'low',
  }
}

function makeTransaction(patches: PreparedPatch[]): PreparedTransaction {
  const diff = patches.map((patch) => patch.diff).join('\n')
  return {
    transactionId: 'tx:test',
    status: 'prepared',
    patches,
    changedFiles: patches.map((patch) => patch.path),
    diff,
    changedLines: patches.reduce((sum, patch) => sum + patch.changedLines, 0),
    risk: 'low',
    createdAt: 0,
    baseSnapshots: [],
  }
}

test('estimateDiffTokens 按字符/换算口径向上取整，空 diff 记 0', () => {
  assert.equal(estimateDiffTokens(''), 0)
  assert.equal(estimateDiffTokens(undefined), 0)
  assert.equal(estimateDiffTokens('a'.repeat(4 * CommitDiffReviewCharsPerToken)), 4)
  assert.equal(estimateDiffTokens('a'.repeat(CommitDiffReviewCharsPerToken + 1)), 2)
})

test('大型 diff 超过可用窗口比例时判定为超预算', () => {
  // usable=4000 → budget=max(1500, 2000)=2000；12000 字符≈3000 token > 2000。
  const tx = makeTransaction([makePatch('a.ts', 600, 12_000)])
  const assessment = assessTransactionDiffBudget(tx, 4_000)
  assert.equal(assessment.exceeded, true)
  assert.equal(assessment.budgetTokens, Math.floor(4_000 * CommitDiffReviewTokenRatio))
  assert.equal(assessment.usedFallbackWindow, false)
  assert.equal(assessment.estimatedTokens, 3_000)
})

test('窗口足够大时同样的 diff 不超预算', () => {
  const tx = makeTransaction([makePatch('a.ts', 600, 12_000)])
  const assessment = assessTransactionDiffBudget(tx, 1_000_000)
  assert.equal(assessment.exceeded, false)
})

test('未下发可用窗口时退回保守默认窗口并标记 usedFallbackWindow', () => {
  const tx = makeTransaction([makePatch('a.ts', 600, 12_000)])
  const assessment = assessTransactionDiffBudget(tx, null)
  assert.equal(assessment.usedFallbackWindow, true)
  assert.equal(assessment.usableContextWindowTokens, CommitDiffReviewFallbackUsableContextTokens)
})

test('diff 低于绝对触发下限时即便窗口极小也不超预算', () => {
  // usable=10 → budget=max(1500, 5)=1500；2000 字符=500 token < 1500 下限。
  const tx = makeTransaction([makePatch('a.ts', 20, 2_000)])
  const assessment = assessTransactionDiffBudget(tx, 10)
  assert.equal(assessment.budgetTokens, CommitDiffReviewMinTriggerTokens)
  assert.equal(assessment.exceeded, false)
})

test('多文件时定位最大单文件补丁并建议按文件分批', () => {
  const tx = makeTransaction([
    makePatch('small.ts', 50, 2_000),
    makePatch('big.ts', 700, 16_000),
  ])
  const assessment = assessTransactionDiffBudget(tx, 4_000)
  assert.equal(assessment.exceeded, true)
  assert.equal(assessment.fileCount, 2)
  assert.equal(assessment.largestFilePath, 'big.ts')
  assert.equal(assessment.largestFileChangedLines, 700)
  const reason = transactionDiffBudgetReason(assessment)
  assert.ok(reason && reason.includes('split: "file"'))
})

test('单文件超预算时建议按 hunk 分批', () => {
  const tx = makeTransaction([makePatch('only.ts', 800, 20_000)])
  const reason = transactionDiffBudgetReason(assessTransactionDiffBudget(tx, 4_000))
  assert.ok(reason && reason.includes('hunk'))
})

test('transactionRequiresModelReview 不再因超编辑预算/大改动要求确认（只对破坏性操作）', () => {
  // 超预算的大改动本身不危险——只是大，不需要模型二次确认；预算拆分由 editBudget 引导（非 review）。
  const tx = makeTransaction([makePatch('a.ts', 100, 12_000)])
  const reasons = transactionRequiresModelReview(tx, [], { usableContextWindowTokens: 4_000 })
  assert.deepEqual(reasons, [])
})

test('transactionRequiresModelReview 在 diff 未超预算时不追加 diff 预算原因', () => {
  const tx = makeTransaction([makePatch('a.ts', 10, 800)])
  const reasons = transactionRequiresModelReview(tx, [], { usableContextWindowTokens: 1_000_000 })
  assert.equal(
    reasons.some((reason) => reason.includes('编辑预算')),
    false
  )
})
