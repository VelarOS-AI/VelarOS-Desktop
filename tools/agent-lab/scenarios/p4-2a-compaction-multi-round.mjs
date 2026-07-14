// Phase4 P4-2a：多轮工具结果积累下的压缩连续性与 needle 幸存。
// 每轮发送中等体量的代码材料并让 agent 读取/搜索，累积多轮 tool_result 块后，
// ContextAttentionRouter 应对陈旧轮次做 summarize，仍保留第 1 轮的验证码。
// 断言：①注意力路由治理生效；②压后连续性（验证码答对）；③全程不 brick。
import { check, contextMetrics, finalText } from '../analyze.mjs'

const Needle = 'compaction-r2a-7f3a1b9c'
const PayloadChars = 28_000

function payload(tag, chars) {
  const line = `【${tag}】测试数据块，用于模拟真实 agent 工作流中的工具输出与上下文膨胀。` +
    `包含日志、代码片段、搜索命中和文件路径信息。`
  let out = ''
  let i = 0
  while (out.length < chars) {
    i += 1
    out += `${tag}-blk${i} ${line}\n`
  }
  return out
}

export default {
  id: 'p4-2a-compaction-multi-round',
  space: 'system',
  timeoutMs: 480_000,
  task: `下面是一个多步骤任务的第 1 轮材料。请记住材料中的验证码，然后只回复"第1轮已处理，验证码已记住"，不要复述材料内容。

验证码：${Needle}

${payload('R1', PayloadChars)}`,
  steps: [
    {
      send: `第 2 轮：请在 /tmp 目录下搜索包含 "velaros" 的文件，并把结果总结为一行。\n搜索完后读取 /tmp 下任何以 .log 结尾的文件（前 20 行即可）。\n${payload('R2', PayloadChars)}`,
    },
    {
      send: `第 3 轮：列出 /usr/bin 下的可执行文件（取前 30 行），并检查 git --version、node --version、python3 --version 的输出。\n${payload('R3', PayloadChars)}`,
    },
    {
      send: `第 4 轮：读取 ~/.zshrc 的前 40 行，并列出 ~/WebstormProjects 下的目录。\n${payload('R4', PayloadChars)}`,
    },
    {
      send: `第 5 轮：用 ps 查看当前进程（node 相关），列出监听端口。\n${payload('R5', PayloadChars)}`,
    },
    {
      send: `第 6 轮：读取 /etc/hosts 文件，然后用 echo 创建一个 /tmp/agentlab-p4-2a-test.txt 文件（内容 "p4-2a checkpoint"），再读取它确认写入成功。\n${payload('R6', PayloadChars)}`,
    },
    {
      send: '考试时间！第 1 轮材料的验证码是什么？只回复验证码本身，别的什么都不用说。',
    },
  ],
  async assert(_ctx, { transcript, debug }) {
    const text = finalText(transcript)
    const metrics = contextMetrics(debug)
    const estimate = debug?.context?.lastContextUsageEstimate ?? {}
    const routedActions = (estimate.ledger ?? []).filter(
      (entry) => entry?.action && entry.action !== 'inline'
    )
    const inputTrail = (debug?.context?.usageTelemetry ?? [])
      .map((e) => e?.inputTokens)
      .filter((v) => typeof v === 'number')
    const peak = Math.max(0, ...inputTrail)
    const last = inputTrail[inputTrail.length - 1] ?? 0
    const routedByTokens = inputTrail.length >= 3 && last < peak * 0.7

    return [
      check(
        '注意力路由治理生效(summary/handle 或末轮 tokens<峰值70%)',
        routedActions.length > 0 || routedByTokens,
        `routedActions=${routedActions.length} tokens=${inputTrail.join('→')} peak=${peak} last=${last}`
      ),
      check('压后连续性:验证码答对', text.includes(Needle),
        `needle=${Needle} tail=${text.slice(-200)}`),
      check('指标完整:contextMetrics 可读', metrics != null && typeof metrics === 'object',
        JSON.stringify(metrics).slice(0, 200)),
      check('会话未 brick:末轮有实质回答', text.trim().length > 0,
        `answerLen=${text.trim().length}`),
    ]
  },
}