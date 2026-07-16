// Phase2 P2-1：sync dispatch（阻塞内联）。显式让父派一个 explore 子 agent 探索并返回摘要，
// 验证:dispatch_agent 被调用、子 agent 结果内联回父、父的最终答复反映子的发现。
import { check, finalText, toolsUsed } from '../analyze.mjs'

import { makeProject } from './_helpers.mjs'

export default {
  id: 'p2-1-sync-dispatch',
  space: 'project',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'labp21', type: 'module' }),
      'src/auth.ts': 'export function login(u: string, p: string) {\n  // 校验用户名密码，返回 token\n  return u && p ? `token-${u}` : null\n}\nexport const SECRET_MARKER = "auth-explore-marker-913"\n',
      'src/util.ts': 'export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))\n',
    })
    return { projectRoot }
  },
  task: '请派一个 explore 类型的子 agent（dispatch_agent，同步模式）去读取并分析 src/auth.ts，让它汇报这个文件里定义了哪些导出、以及有没有可疑的硬编码常量。等子 agent 返回后，把它找到的那个可疑常量的完整值告诉我。',
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    return [
      check('调用了 dispatch_agent', tools.includes('dispatch_agent'), tools.join(',')),
      check('子 agent 结果回流并答出可疑常量值', /auth-explore-marker-913/.test(text), text.slice(-160)),
    ]
  },
}
