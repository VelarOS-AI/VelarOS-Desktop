// 韧性 R1：mid-run 中止 → 重发 → 会话恢复（不 brick）。最高价值——证明中止不会锁死会话。
// 先派一个多步任务，跑到一半中止，然后重发一个简单可完成的任务，验证它真的跑完并作答。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: 'r1-abort-resend-recovery',
  space: 'project',
  timeoutMs: 300_000,
  // 初始任务跑 ~12 秒后中止（此时大概率正在读文件/跑命令的 mid-tool-call）。
  abortInitialAfterMs: 12_000,
  async setup({ scenarioDir }) {
    const files = { 'package.json': JSON.stringify({ name: 'labr1', type: 'module' }) }
    for (let i = 1; i <= 8; i += 1) files[`src/f${i}.ts`] = `export const F${i} = ${i}\n// 文件 ${i} 占位注释。\n`
    const projectRoot = await makeProject(scenarioDir, files)
    return { projectRoot }
  },
  task: '请非常仔细地逐个读取 src 下全部 8 个文件，每读一个写一段详细分析，最后汇总。慢慢来，务必详尽。',
  steps: [
    // 中止后重发一个简单确定能完成的任务，检验会话从中止里恢复。
    { send: '刚才那个先不做了。现在只做一件简单的事：读 src/f1.ts，告诉我 F1 的值是多少。' },
  ],
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    // 关键：重发的简单任务真的完成了（会话没被中止 brick），且最终答复正确取到 F1=1。
    return [
      check('中止后重发的任务完成了（会话未 brick）', text.length > 0, `finalText 长度 ${text.length}`),
      check('重发任务读了文件', tools.includes('ws_read'), tools.join(',')),
      check('正确答出 F1=1', /\bF1\b[^0-9]*1|值.*1|是\s*1/.test(text) || /\b1\b/.test(text.slice(-40)), text.slice(-80)),
    ]
  },
}
