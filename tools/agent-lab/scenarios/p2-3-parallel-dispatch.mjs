// Phase2 P2-3：并行 dispatch。显式让父同一轮并行派两个子 agent 各探索一个模块，再合并。
// 验证:多次 dispatch_agent（并发上限 4 内）、两个子结果都回流、父正确合并两个 marker。
import { check, finalText } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: 'p2-3-parallel-dispatch',
  space: 'project',
  timeoutMs: 360_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'labp23', type: 'module' }),
      'src/moduleA.ts': 'export const A_MARKER = "parallel-A-marker-401"\nexport function doA() { return 1 }\n',
      'src/moduleB.ts': 'export const B_MARKER = "parallel-B-marker-802"\nexport function doB() { return 2 }\n',
    })
    return { projectRoot }
  },
  task: '请同一轮并行派两个 explore 子 agent（两次 dispatch_agent）：一个读 src/moduleA.ts 找出 A_MARKER 的值，另一个读 src/moduleB.ts 找出 B_MARKER 的值。等两个都返回后，把两个 marker 的值一起告诉我。',
  async assert(_ctx, { transcript, debug }) {
    const text = finalText(transcript)
    // 统计 dispatch_agent 调用次数（并行应 ≥2）。
    let dispatchCount = 0
    for (const t of debug?.turns ?? []) {
      for (const m of t.messages ?? []) {
        if (m.role !== 'assistant' || !Array.isArray(m.content)) continue
        for (const p of m.content) if (p?.type === 'tool-call' && p?.toolName === 'dispatch_agent') dispatchCount += 1
      }
    }
    return [
      check('并行派了 ≥2 个子 agent', dispatchCount >= 2, `dispatchCount=${dispatchCount}`),
      check('合并了 A_MARKER', /parallel-A-marker-401/.test(text), text.slice(-200)),
      check('合并了 B_MARKER', /parallel-B-marker-802/.test(text), text.slice(-200)),
    ]
  },
}
