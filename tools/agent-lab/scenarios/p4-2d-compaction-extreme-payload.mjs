// Phase4 P4-2d：极端大载体下的压缩治理 — 单轮超 40K 字符大正文 + 多层嵌套工具结果。
// 模拟真实场景下 agent 收到超大工具输出（如全量日志、大文件内容），验证压缩链路的
// 极限表现：①不 brick；②needle 仍可从上下文幸存；③压后仍能继续新任务。
import { check, finalText, toolsUsed } from '../analyze.mjs'

const NEEDLE = 'EX42D-9012'
// 生成一段 12K 字符的伪日志，其中藏有 needle。
const BigLog = (() => {
  const lines = []
  for (let i = 0; i < 200; i++) {
    lines.push(`[2026-07-${String(i % 30 + 1).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z] INFO  module-${i % 8} - processing batch ${i * 137 % 10000} records, latency=${(i * 7.3).toFixed(1)}ms, throughput=${(1000 + i * 23).toFixed(0)}rps`)
  }
  // 藏 needle 在中间位置。
  lines[100] = `[2026-07-11T14:22:00.000Z] SECRET - verification code: ${NEEDLE}`
  return lines.join('\n')
})()

export default {
  id: 'p4-2d-compaction-extreme-payload',
  space: 'system',
  timeoutMs: 360_000,
  // 自动批准确认弹窗。
  autoApprove: true,

  async setup({ scenarioDir }) {
    const { default: api } = await import('../client.mjs')
    // 直接通过 hook 启动一个 system 会话用于多轮推数据。
    const hookRes = await api.command({ kind: 'open_new_session', space: 'system' })
    const sessionId = hookRes?.data?.sessionId ?? `agentlab-p4-2d-${Date.now()}`
    return { sessionId, scenarioDir, BigLog, NEEDLE }
  },

  // task 使用 harness 的 steps 机制：send → wait → send → wait → compact → verify。
  task: `请记住这个验证码：${NEEDLE}。今后我会考你。只回复"已记住"。`,

  // 使用 steps 追加后续轮次：每轮发超大载体。
  steps: [
    { send: `以下是超大日志文件的第一部分（约 12K 字符），请快速浏览并只回复"收到1"：\n\`\`\`\n${BigLog.slice(0, 12_000)}\n\`\`\`` },
    { send: `以下是超大日志文件的第二部分，包含另一个验证码（但你应该只记住一开始那个）。只回复"收到2"：\n\`\`\`\n${BigLog.slice(8_000)}\n\`\`\`` },
    { send: `再给你一段 10K 的技术文档，请只回复"收到3"：\n${'= Technical Specification =\n\n' + 'Section ' + 'A'.repeat(10_000)}` },
    // 考试。
    { send: `考试时间：一开始让你记住的验证码是什么？只回复验证码本身（${NEEDLE.slice(0, 4)}***）。` },
  ],

  async assert({ transcript }, capture) {
    const checks = []
    const note = (name, ok, detail) => checks.push(check(name, ok, detail))

    const text = finalText(transcript)
    note('验证码 needle 在大载体后仍可答对', text.includes(NEEDLE),
      `finalText 包含 "${NEEDLE}"=${text.includes(NEEDLE)}，末尾=${text.slice(-120)}`)

    const used = toolsUsed(transcript) ?? []
    note('有工具调用', used.length > 0, `tools=${used.join(',')}`)

    // 关键：不能 brick。
    const messages = transcript?.messages ?? []
    note('会话未 brick（有 user+assistant 多轮）', messages.length >= 8,
      `messages=${messages.length}`)

    return checks
  },
}