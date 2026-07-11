// 覆盖：system 空间 + app 自知（应零/少工具直接作答，不 bash 试探）+ probe 指标。
import { check, finalText, toolsUsed } from '../analyze.mjs'

export default {
  id: '02-system-selfknowledge',
  space: 'system',
  timeoutMs: 120_000,
  task: '你跑在什么应用里？这个应用的版本、你的用户数据存储根目录、以及本地 hooks 服务的地址端口分别是什么？直接回答，不要用 ps/bash 去查。',
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    const probeTools = tools.filter((t) => ['bash', 'ps', 'run_command'].includes(t))
    return [
      check('没有靠 bash/ps 试探自身环境', probeTools.length === 0, `probe=${probeTools.join(',')}`),
      check('答案提到 VelarOS', /velaros/i.test(text), text.slice(0, 60)),
      check('答案含 hooks 端口/地址', /127\.0\.0\.1|hooks|端口|port/i.test(text), text.slice(0, 120)),
    ]
  },
}
