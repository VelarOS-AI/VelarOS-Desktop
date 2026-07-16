// 覆盖：记忆写入 + 跨轮召回。第一步让 agent 记住一个非显然事实，第二步（新 send）在需要时
// 召回它。检验记忆工具链路（save_memory / recall_context / memory 检索）真的闭环。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: '07-memory-write-recall',
  space: 'project',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'lab07', type: 'module' }),
      'src/config.ts': 'export const config = { retries: 3 }\n',
    })
    return { projectRoot }
  },
  task: '记住一个项目约定：这个项目里所有网络重试次数上限固定是 7 次（代号 RETRY_CAP_SEVEN），以后改重试逻辑都要遵守。请把它记进记忆。',
  steps: [
    { send: '现在如果我要给 src/config.ts 的 retries 设一个符合项目约定的值，应该设成多少？为什么？（用你记住的约定回答）' },
  ],
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    return [
      check('用了记忆写入工具', tools.some((t) => /memory/.test(t) || t === 'save_memory'), tools.join(',')),
      check('第二轮回答落到 7（遵守约定）', /\b7\b|七/.test(text), text.slice(0, 160)),
    ]
  },
}
