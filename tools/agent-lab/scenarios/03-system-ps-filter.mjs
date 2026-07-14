// 覆盖：system 空间 ps 工具的 filter 参数（服务归属查找应一次命中，非多次 bash 试探）。
import { check, finalText, toolsUsed } from '../analyze.mjs'

export default {
  id: '03-system-ps-filter',
  space: 'system',
  timeoutMs: 120_000,
  task: '用 ps 工具（不要用 bash）查一下 velaros 这个应用占用了哪些监听端口，报告端口号。',
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    // 检查确实用了 ps 且未退化成一堆 bash。
    const psCount = (transcript?.messages ?? [])
      .flatMap((m) => m?.blocks ?? [])
      .filter((b) => b?.tool === 'ps').length
    const bashCount = (transcript?.messages ?? [])
      .flatMap((m) => m?.blocks ?? [])
      .filter((b) => b?.tool === 'bash').length
    return [
      check('用了 ps 工具', tools.includes('ps'), tools.join(',')),
      check('ps 调用次数不多（≤2）', psCount <= 2, `ps=${psCount}`),
      check('没有退化成 bash 试探', bashCount === 0, `bash=${bashCount}`),
      check('报告了端口', /\d{4,5}/.test(text), text.slice(0, 100)),
    ]
  },
}
