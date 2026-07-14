// Phase4 P4-2b：混合消息类型(代码+搜索+工具错误)下的压缩连续性与 needle 幸存。
// 模拟真实会话中混入 search 结果、工具失败、短回复等异质消息块，验证压缩后
// 核心信息仍可复原。断言：①注意力路由治理生效；②混合上下文后验证码答对；③未 brick。
import { check, finalText } from '../analyze.mjs'

const Needle = 'velaros-p4-2b-marker-7729'
const PressureChars = 38_000

function filler(tag, chars) {
  const line = `【${tag}】模拟混合上下文材料段落——包含代码片段、搜索结果、错误信息等多种消息类型，用于测试压缩算法对不同格式内容的保持能力与连续性。`
  let out = ''
  let i = 0
  while (out.length < chars) {
    i += 1
    out += `${tag}-${i} ${line}\n`
  }
  return out
}

function mockSearchResults(tag, count) {
  let out = `--- 搜索结果 [${tag}] ---\n`
  for (let i = 1; i <= count; i++) {
    out += `结果${i}: file://src/module-${tag}/index.ts (l${i * 10}-l${i * 13})\n`
    out += ` 摘要: 第${i}条搜索匹配，涉及 ${tag} 相关的类型定义、接口实现和单元测试。\n\n`
  }
  return out
}

function mockToolError(tag) {
  return `工具调用失败 [${tag}]: { "error": "tool_execution_failed", "reason": "File not found: src/nonexistent/${tag}.ts", "code": "NOT_FOUND" }\n`
}

export default {
  id: 'p4-2b-compaction-mixed-types',
  space: 'system',
  timeoutMs: 420_000,
  task: `下面是第 1 份混合材料。开头有一个验证码，请记住它，后面我会考你。你只需回复"已收到材料1 验证码已记住"，不要复述内容。

验证码：${Needle}

${mockSearchResults('模块A', 6)}
${filler('材料1', PressureChars)}
${mockToolError('build-config')}`,
  steps: [
    {
      send: `第 2 份材料（纯代码上下文），只回复"已收到材料2"：
${filler('材料2', PressureChars)}
${mockSearchResults('模块B', 4)}`,
    },
    {
      send: `第 3 份材料（含工具错误），只回复"已收到材料3"：
${mockToolError('runtime-init')}
${filler('材料3', PressureChars)}
${mockSearchResults('模块C', 3)}
${mockToolError('network-timeout')}`,
    },
    {
      send: '考试：第 1 份材料开头的验证码是什么？只回复验证码本身，别的不用说。',
    },
  ],
  async assert(_ctx, { transcript, debug }) {
    const text = finalText(transcript)
    const context = debug?.context ?? {}
    const estimate = context.lastContextUsageEstimate ?? {}

    const routedActions = (estimate.ledger ?? []).filter(
      (entry) => entry?.action && entry.action !== 'inline'
    )
    const inputTrail = (context.usageTelemetry ?? [])
      .map((entry) => entry?.inputTokens)
      .filter((value) => typeof value === 'number')
    const peak = Math.max(0, ...inputTrail)
    const last = inputTrail[inputTrail.length - 1] ?? 0
    const routedByTokens = inputTrail.length >= 2 && last < peak * 0.6

    const hasMixedContext = context.messagesSample || estimate.percent != null

    return [
      check(
        '注意力路由治理生效(混合上下文)',
        routedActions.length > 0 || routedByTokens,
        `routedActions=${routedActions.length} inputTokens=${inputTrail.join('→')} percent=${estimate.percent}`
      ),
      check(
        '混合上下文有可观测治理信号',
        hasMixedContext,
        `percent=${estimate.percent} window=${estimate.contextWindow}`
      ),
      check('压后连续性:验证码答对(混合上下文)', text.includes(Needle), text.slice(-200)),
      check('会话未 brick(末轮有实质回答)', text.trim().length > 3, `window=${estimate.contextWindow}`),
    ]
  },
}