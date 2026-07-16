// Phase2 P2-2：async dispatch + 完成通知 + 收束。显式让父派 async 子 agent、先不等，
// 第二轮再收结果。验证:async dispatch→后台 job→task.lifecycle 完成通知→read_background_job_output 收束。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: 'p2-2-async-dispatch-collect',
  space: 'project',
  timeoutMs: 360_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'labp22', type: 'module' }),
      'src/data.ts': 'export const RECORDS = [11, 22, 33, 44, 55]\nexport const ASYNC_MARKER = "async-job-marker-628"\n',
    })
    return { projectRoot }
  },
  task: '请派一个 general 类型的子 agent，用异步模式（dispatch_agent mode=async），让它读取 src/data.ts 并计算 RECORDS 数组里所有数字的总和、同时记下 ASYNC_MARKER 的值。派发后不要等待，直接回复我"已异步派发"四个字就结束本轮。',
  steps: [
    // 第二轮收束：此时后台 job 大概率已完成，task.lifecycle 完成通知应已投递。
    { send: '那个异步子 agent 跑完了吗？把它算出的 RECORDS 总和，以及 ASYNC_MARKER 的值都告诉我。' },
  ],
  async assert(_ctx, { transcript, debug }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    // 检查 debug 里是否出现了 task.lifecycle 的完成通知 note（后台任务完成投递）。
    let sawCompletionNote = false
    for (const t of debug?.turns ?? []) {
      for (const m of t.messages ?? []) {
        if (m.role !== 'user') continue
        const s = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
        if (/后台任务.*完成|task\.lifecycle|environment-context/.test(s)) sawCompletionNote = true
      }
    }
    return [
      check('调用了 dispatch_agent（async）', tools.includes('dispatch_agent'), tools.join(',')),
      check('收束到总和 165', /165/.test(text), text.slice(-160)),
      check('收束到 ASYNC_MARKER 值', /async-job-marker-628/.test(text), text.slice(-160)),
      check('（观测）后台完成通知出现在上下文', sawCompletionNote, `sawCompletionNote=${sawCompletionNote}`),
    ]
  },
}
