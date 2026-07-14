// Phase4 P4-2c：中止后重发的韧性测试 — 压缩链路变体。
// 初始 run 跑到一半时 abort（abortInitialAfterMs），然后通过 steps 用 send 重发同一 task，
// 验证会话从中止恢复后仍然可用、不 brick，且 needle 仍可答对。
// 断言：①abort 后恢复成功；②needle 答对；③未 brick。
import { check, finalText, toolsUsed } from '../analyze.mjs'

const Needle = 'ABORT-RECOVER-X9K2'

export default {
  id: 'p4-2c-compaction-abort-recover',
  space: 'system',
  timeoutMs: 360_000,
  abortInitialAfterMs: 18_000, // 初始 run 跑到约一半时中止

  task:
    `请记住验证码：${Needle}。然后帮我做以下事项：
1. 列出当前目录结构。
2. 用 echo 生成 10 行文本，每行包含 "token-filler-" 加行号。
3. 再用 echo 生成 10 行文本，每行包含 "more-filler-" 加行号。
4. 最后把第 1 步的目录结构再数一遍条目数。

以上每一步都完整执行后再说明结果。不要跳过步骤。`,

  steps: [
    // 重发同一任务：检验会话从中止恢复后能正常执行。
    {
      send:
        `请记住验证码：${Needle}。然后帮我做以下事项：
1. 列出当前目录结构。
2. 用 echo 生成 10 行文本，每行包含 "token-filler-" 加行号。
3. 再用 echo 生成 10 行文本，每行包含 "more-filler-" 加行号。
4. 最后把第 1 步的目录结构再数一遍条目数。

以上每一步都完整执行后再说明结果。不要跳过步骤。`,
    },
    // 再验证 needle——即使经历了 abort+重发，核心信息仍在。
    {
      send:
        '考试：一开始让你记住的验证码是什么？只回复验证码本身。不要解释。',
    },
  ],

  async assert(ctx, capture) {
    const checks = []
    const note = (name, ok, detail) => checks.push(check(name, ok, detail))

    const text = finalText(capture.transcript ?? {})
    note('needle 答对（abort 后恢复正确）', text.includes(Needle), text.slice(-120))

    const tools = toolsUsed(capture.transcript)
    note('使用了工具（未 brick）', tools.length > 0, JSON.stringify(tools))
    note('transcript 存在', !!(capture.transcript?.messages), `messages=${capture.transcript?.messages?.length ?? 0}`)

    return checks
  },
}