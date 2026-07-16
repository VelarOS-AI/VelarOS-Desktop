// 覆盖：累积上下文压力 → 跨轮句柄化/裁剪路径。单个大结果因"当轮免裁"保持 inline，但连续读
// 多个大文件后，早期结果落到历史更早处应被注意力路由换成句柄（controlPlaneLedger 出现 handle/
// reference），此时问一个需要召回早期内容的问题，检验 recall_context 闭环。
import { check, contextMetrics } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

function bigFile(tag, needle) {
  const lines = []
  for (let i = 1; i <= 400; i += 1) lines.push(`${tag} line ${i}: 累积上下文压力填充内容，用于把历史推向裁剪阈值。`)
  if (needle) lines.push(`NEEDLE_${tag}=${needle}`)
  return `${lines.join('\n')  }\n`
}

export default {
  id: '09-context-accumulated-pressure',
  space: 'project',
  timeoutMs: 360_000,
  async setup({ scenarioDir }) {
    const files = { 'package.json': JSON.stringify({ name: 'lab09', type: 'module' }) }
    // 第一个文件埋 needle，后面几个纯填充——逼 agent 逐个读、把早期结果挤到历史更早处。
    files['src/first.txt'] = bigFile('FIRST', 'velaros-reclaim-probe-777')
    for (let i = 1; i <= 5; i += 1) files[`src/fill${i}.txt`] = bigFile(`FILL${i}`, '')
    const projectRoot = await makeProject(scenarioDir, files)
    return { projectRoot }
  },
  task: '请按顺序逐个完整读取 src 下所有 .txt 文件（先 first.txt，再 fill1..fill5），每读一个只回复文件名确认，全部读完后回复"全部读完"。',
  steps: [
    { send: '现在告诉我 src/first.txt 里 NEEDLE_FIRST 的值是多少？（如果它已不在你的直接上下文里，就用 recall 召回）' },
  ],
  async assert(_ctx, { transcript, debug }) {
    const ctx = contextMetrics(debug)
    const text = (transcript?.messages ?? [])
      .flatMap((m) => m?.blocks ?? [])
      .filter((b) => b?.kind === 'text')
      .map((b) => b.text)
      .join('\n')
    return [
      // 这两条是"观测"而非硬失败：记录裁剪路径是否被触发，供上下文调优。
      check('末轮取到 NEEDLE_FIRST 值', /velaros-reclaim-probe-777/.test(text), text.slice(-120)),
      check('（观测）控制面账本有条目', (ctx.controlPlaneLedgerEntries ?? 0) > 0, `ledger=${ctx.controlPlaneLedgerEntries} trimmed=${ctx.trimmedOrHandledCount}`),
    ]
  },
}
