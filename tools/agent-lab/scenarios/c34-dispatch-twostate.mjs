// 战役三批4 定向走查:主 agent(dispatch_agent 暴露)派 project 子 agent;
// 断言①主 prompt 的 file-placement 是"派遣子 Agent"变体;②子 agent(嵌套硬禁,
// 无 dispatch_agent)读到的是"由主 Agent 处理"变体,不再被误导去找 dispatch_agent。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { check, finalText, toolsUsed } from '../analyze.mjs'
import { makeProject } from './_helpers.mjs'

function readSessionArchiveText(sessionId) {
  const dir = join(process.cwd(), '..', '..', '.data', 'storage', 'chat', 'sessions', sessionId)
  let text = ''
  try {
    for (const f of readdirSync(dir, { recursive: true }).map(String)) {
      if (!f.endsWith('.json') && !f.endsWith('.jsonl')) continue
      try { text += readFileSync(join(dir, f), 'utf8') } catch {}
    }
  } catch {}
  return text
}

export default {
  id: 'c34-dispatch-twostate',
  space: 'system',
  timeoutMs: 300_000,
  async setup({ scenarioDir }) {
    const projectRoot = await makeProject(scenarioDir, {
      'package.json': JSON.stringify({ name: 'labc34', type: 'module' }),
      'src/marker.ts': 'export const TWOSTATE_MARKER = "c34-twostate-517"\n',
    })
    return { projectRoot }
  },
  // harness 对非 workbench 场景也会把 setup 返回的 projectRoot 作为 workspaceRoot 传给 send_task
  task: '派一个 explore 子 agent(dispatch_agent, target:{kind:"project"}, 同步模式)去读已登记项目里的 src/marker.ts,把里面常量的完整值告诉我。',
  async assert({ sessionId }, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    // 两态变体的确定性验证在 tests/main/agent/promptDedupTwoState.test.ts(段渲染层);
    // 子 agent 系统提示词不进会话归档(worker-thread-details 只存生命周期),盘上断言会与
    // 异步归档赛跑,不做。这里只保真机链路两断言。
    void readSessionArchiveText
    return [
      check('调用了 dispatch_agent', tools.includes('dispatch_agent'), tools.join(',')),
      check('子 agent 结果回流', /c34-twostate-517/.test(text), text.slice(-160)),
    ]
  },
}
