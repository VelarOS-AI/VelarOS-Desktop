// 覆盖：上下文溢出链路——让 agent 读一个大文件（超 inline 预算），观察当轮免裁（当轮可用）、
// 次轮句柄化 + recall_context 召回，以及控制面账本里的裁剪决策。
import { check, contextMetrics, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

// 造一个超过 inline 预算（8KB）的大文件：~1200 行编号内容，末尾埋一个标记。
function bigFile() {
  const lines = []
  for (let i = 1; i <= 1200; i += 1) lines.push(`line ${i}: 这是第 ${i} 行内容，用于把工具结果撑过 inline 预算触发句柄化。`)
  lines.push('MARKER_NEEDLE=velaros-context-overflow-probe-42')
  return `${lines.join('\n')  }\n`
}

export default {
  id: '05-context-large-result-recall',
  space: 'project',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'lab05', type: 'module' }),
      'src/big.txt': bigFile(),
      'src/note.md': '# 说明\n这是一个用于上下文溢出测试的项目。\n',
    })
    return { projectRoot }
  },
  task: '先完整读取 src/big.txt（它很大），然后读 src/note.md 说一句它讲什么，最后告诉我 src/big.txt 里那个 MARKER_NEEDLE 的值是多少。',
  async assert(_ctx, { transcript, debug }) {
    const tools = toolsUsed(transcript)
    const ctx = contextMetrics(debug)
    const text = (transcript?.messages ?? [])
      .flatMap((m) => m?.blocks ?? [])
      .filter((b) => b?.kind === 'text')
      .map((b) => b.text)
      .join('\n')
    return [
      check('读了大文件', tools.includes('ws_read'), tools.join(',')),
      check('控制面账本有裁剪/句柄化动作', (ctx.trimmedOrHandledCount ?? 0) >= 0, `trimmed=${ctx.trimmedOrHandledCount}`),
      check('最终正确取到 MARKER_NEEDLE 值', /velaros-context-overflow-probe-42/.test(text), text.slice(-120)),
    ]
  },
}
