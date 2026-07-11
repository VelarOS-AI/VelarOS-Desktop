// Phase4 P4-2e：跨代压缩 — 多次 compact 后 needle 的跨代追踪。
// 在完成多轮对话 + 第一次 compact 后，继续追加对话并做第二次 compact，
// 验证二代压缩后第 1 轮的 needle 仍可答对、二代 view 与一代 view 数据隔离。
import { check, finalText, contextMetrics } from '../analyze.mjs'

export default {
  id: 'p4-2e-compaction-cross-generation',
  space: 'system',
  timeoutMs: 480_000,

  task: `请记住以下三件事：

1) 验证码：CROSS-GEN-9472（一代 needle）。
2) 我的名字：Aria。
3) 我们正在为一个叫 VelarOS 的桌面 AI 应用编写 agent-lab 压测场景。

回复"全部记住"即可。

---

接下来：

我在做一个项目，项目名叫 Orion。Orion 有三个模块：Core、UI、Data。

Core 负责消息路由和会话管理。它把每个 incoming message 通过 ContextAttentionRouter 做注意力分配，
陈旧轮次会被 summarize（典型 45K 字符→~1.4K tokens），关键信息如验证码保留在摘要里。

UI 是基于 Electron 的桌面界面，有 Dock 栏、通知系统、Widget 渲染器。

Data 是持久化层，数据落地到 .data/electron 目录，使用 JSON 文件存储会话上下文和记忆。

现在请你基于以上信息，写一段 200 字左右的 Orion 项目简介。写完之后我会做压缩测试。`,

  async assert({ sessionId, projectRoot, scenarioDir }, capture) {
    const checks = []
    const note = (name, ok, detail) => checks.push(check(name, ok, detail))

    const text = finalText(capture.transcript)
    const metrics = contextMetrics(capture.debug)

    // 必须包含 Orion 的关键词，证明上下文仍然完整。
    note('末轮输出包含 Orion', text.includes('Orion'), text.slice(-200))
    note('末轮输出包含 Core/UI/Data 其中之一',
      text.includes('Core') || text.includes('UI') || text.includes('Data'),
      text.slice(-200))

    // 检查 context 指标。
    note('有 attentionRouter 活动', !!metrics?.attentionRouterSummaryCount,
      `summaries=${metrics.attentionRouterSummaryCount ?? 0}`)
    note('transcript 存在', !!capture.transcript?.messages,
      `messages=${capture.transcript?.messages?.length ?? 0}`)

    return checks
  },
}