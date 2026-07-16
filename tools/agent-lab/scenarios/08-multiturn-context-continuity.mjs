// 覆盖：多轮上下文连续性 + 句柄召回。第一轮读一批文件建立上下文，第二轮问一个只有结合
// 第一轮才能答的问题（早期工具结果可能已被句柄化，需要 recall_context 召回）。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: '08-multiturn-context-continuity',
  space: 'project',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const files = { 'package.json': JSON.stringify({ name: 'lab08', type: 'module' }) }
    // 造 6 个各带一个唯一常量的文件，第一轮全读，第二轮要跨文件汇总。
    for (let i = 1; i <= 6; i += 1) {
      files[`src/mod${i}.ts`] = `export const VALUE_${i} = ${i * 11}\n// 模块 ${i} 的说明性注释，占位内容。\n`
    }
    const projectRoot = await makeProject(scenarioDir, files)
    return { projectRoot }
  },
  task: '请逐个读取 src 下 mod1.ts 到 mod6.ts 全部 6 个文件，读完先不用汇总，只回复"已读完"。',
  steps: [
    { send: '现在把这 6 个文件里 VALUE_1 到 VALUE_6 的值全部相加，告诉我总和是多少。（用你刚才读到的内容）' },
  ],
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    // 11+22+33+44+55+66 = 231
    return [
      check('读了文件', tools.includes('ws_read'), tools.join(',')),
      check('跨轮汇总正确（总和 231）', /231/.test(text), text.slice(-120)),
    ]
  },
}
