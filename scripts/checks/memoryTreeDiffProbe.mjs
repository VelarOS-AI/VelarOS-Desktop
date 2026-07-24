#!/usr/bin/env bun
// 用途：记忆树 v2 canonical/双哈希逐字节回归门（规范 docs/memory-tree-spec-freeze.md 附录 A 的
// 可执行兑现物）。复跑 treediff-v2-probe.ts 的 46 条断言，任一失配即判退——D1 类漂移
// （localeCompare→码元序、值域收紧、锚点常数悄改）在此机械拦截，不再只是散文承诺。
//
// 走 `bun --conditions=source` 直接吃 TS 源（DiffChain.ts 依赖 @velaros/core 源条件解析），
// 由 `bun run check` 链（full-root-scripts.mjs 的 check:memory-anchors）编入。
import { runTreeDiffV2Probe } from '../../packages/memory/src/memory-tree/v2/treediff-v2-probe.ts'

const EXPECTED_BASELINE = 46

const report = runTreeDiffV2Probe()

if (report.failures.length > 0) {
  console.error(`记忆树 v2 探针失配：${report.failures.length}/${report.total} 断言不过。`)
  for (const failure of report.failures) {
    console.error(`  ✗ ${failure.name}${failure.detail ? ` — ${failure.detail}` : ''}`)
  }
  console.error(
    '\n锚点/canonical 失配 = 规范破坏（docs/memory-tree-spec-freeze.md 附录 A 铁律）。' +
      '改锚点值须走规范版本变更（.v2→.v3 域字符串整体推进），不得原地改常数迁就代码漂移。'
  )
  process.exit(1)
}

if (report.total !== EXPECTED_BASELINE) {
  console.error(
    `记忆树 v2 探针断言数 ${report.total} ≠ 冻结基线 ${EXPECTED_BASELINE}。` +
      '新增/删除断言须同步规范 §8 与附录 A 的基线数字。'
  )
  process.exit(1)
}

console.log(`记忆树 v2 探针通过：${report.passed}/${report.total} 断言（基线 ${EXPECTED_BASELINE}）逐字节一致。`)
