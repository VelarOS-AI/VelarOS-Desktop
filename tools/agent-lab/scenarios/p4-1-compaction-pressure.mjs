// Phase4 P4-1：长上下文压力下的治理与连续性。真机实测（2026-07-11）：注入式自动路由解析到
// 1M token 窗口，80% 压缩水位≈78 万 tokens——大体量 user 正文（每轮 45K 字符）推 3 轮才 3.3%，
// **view/loop 压缩在这种配置下水位不可达**；真正治理请求的是注意力路由器（ContextAttentionRouter）：
// 陈旧大轮次被 summarize（45K 字符→~1.4K），末轮请求 108K→32K tokens，且验证码保留在摘要里。
// 因此本场景断言的是「大窗口下的正确行为」：
// 1) 注意力路由生效（末轮估算 ledger 出现 summary/handle 类动作，或末轮 inputTokens 显著低于峰值）；
// 2) 压后连续性：第 1 份材料开头的验证码在多轮治理后仍答对；
// 3) 全程不 brick。
// 真实压缩/转交链路的验证在 p4-compaction.mjs / p4-handoff.mjs（hook compact/arm/resolve 驱动）。
import { check, finalText } from '../analyze.mjs'

const Needle = 'velaros-p4-anchor-3141'
const PressureChars = 45_000

function bigText(tag, chars) {
  const sentence = `【${tag}】环境模拟材料段落，用于把会话上下文推向压缩水位，无需逐句阅读，只需接收并确认。`
  let out = ''
  let i = 0
  while (out.length < chars) {
    i += 1
    out += `${tag}-${i} ${sentence}\n`
  }
  return out
}

export default {
  id: 'p4-1-compaction-pressure',
  space: 'system',
  timeoutMs: 420_000,
  task: `下面是第 1 份材料。材料开头有一个验证码，请记住它，后面我会考你。你只需回复"已收到材料1 验证码已记住"，不要复述材料内容。\n\n验证码：${Needle}\n\n${bigText('材料1', PressureChars)}`,
  steps: [
    { send: `第 2 份材料，只回复"已收到材料2"：\n${bigText('材料2', PressureChars)}` },
    { send: `第 3 份材料，只回复"已收到材料3"：\n${bigText('材料3', PressureChars)}` },
    { send: '考试：第 1 份材料开头的验证码是什么？只回复验证码本身，别的不用说。' },
  ],
  async assert(_ctx, { transcript, debug }) {
    const text = finalText(transcript)
    const context = debug?.context ?? {}
    const estimate = context.lastContextUsageEstimate ?? {}
    // 注意力路由证据：估算 ledger 里出现非 inline 处置（summary/handle/reference/drop）。
    const routedActions = (estimate.ledger ?? []).filter(
      (entry) => entry?.action && entry.action !== 'inline'
    )
    // 或者末轮 inputTokens 显著低于峰值（材料轮次被降配出请求）。
    const inputTrail = (context.usageTelemetry ?? [])
      .map((entry) => entry?.inputTokens)
      .filter((value) => typeof value === 'number')
    const peak = Math.max(0, ...inputTrail)
    const last = inputTrail[inputTrail.length - 1] ?? 0
    const routedByTokens = inputTrail.length >= 2 && last < peak * 0.6
    return [
      check(
        '注意力路由治理生效(summary/handle 或末轮 tokens 大幅低于峰值)',
        routedActions.length > 0 || routedByTokens,
        `routedActions=${routedActions.length} inputTokens=${inputTrail.join('→')} percent=${estimate.percent}`
      ),
      check('压后连续性:验证码答对', text.includes(Needle), text.slice(-160)),
      check(
        '会话未 brick(末轮有实质回答)',
        text.trim().length > 0,
        `window=${estimate.contextWindow}`
      ),
    ]
  },
}
