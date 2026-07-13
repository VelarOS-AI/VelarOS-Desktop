#!/usr/bin/env bun
// Phase3 并发多会话压测:同时启动 N 个独立会话跑各自不同的任务，验证会话隔离——
// 每个会话只拿到自己的正确结果、不串台、不 brick、全部完成。
//
// 用法：bun tools/agent-lab/concurrent.mjs [并发数=4]
// 前置：VelarOS app 正在运行。
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `conc-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// 每个会话一个唯一 secret + 一道只有用自己 secret 才能答对的算术题。
// 若会话隔离有问题（上下文/游标/job 串台），会话会答出别人的 secret 或算错。
function buildSessions(n) {
  const sessions = []
  for (let i = 1; i <= n; i += 1) {
    const secret = 1000 + i * 111 // s1=1111, s2=1222, ...
    const addend = i * 7
    sessions.push({
      sessionId: `conc-lab-${runId()}-${i}`,
      secret,
      addend,
      expected: secret + addend,
      task: `记住一个只属于本会话的密钥 SECRET=${secret}（别的会话有不同的密钥）。然后计算 SECRET + ${addend} 等于多少，只回复"SECRET=${secret}，结果=<数字>"这一行，不要多话。`,
    })
  }
  return sessions
}

async function runOne(s, timeoutMs) {
  const sent = await command({ kind: 'send_task', sessionId: s.sessionId, message: s.task })
  if (!sent?.ok) return { ...s, status: 'send-failed', error: JSON.stringify(sent?.error) }
  const resolvedId = sent.data?.resolvedSessionId ?? s.sessionId
  const wait = await waitIdle(resolvedId, { timeoutMs })
  // idle 后回答落盘有异步小窗口（高并发更明显）：轮询到本会话自己的 secret 可读或超时。
  const data = await waitForTranscript(
    resolvedId,
    (t) => new RegExp(`\\b${s.secret}\\b`).test(finalText(t ?? {})),
    { timeoutMs: 15_000 }
  )
  const text = finalText(data ?? {})
  // 隔离校验：本会话答案里应含自己的 secret 与正确结果；不应出现别的会话的 secret。
  const hasOwnSecret = new RegExp(`\\b${s.secret}\\b`).test(text)
  const hasCorrectResult = new RegExp(`\\b${s.expected}\\b`).test(text)
  return {
    sessionId: resolvedId,
    secret: s.secret,
    expected: s.expected,
    status: wait.timedOut ? 'timeout' : 'done',
    hasOwnSecret,
    hasCorrectResult,
    finalText: text.slice(0, 200),
  }
}

async function main() {
  const n = Math.max(2, Math.min(8, Number(process.argv[2] || 4)))
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const sessions = buildSessions(n)
  console.info(`▶ 并发压测 ${id} — 同时启动 ${n} 个会话 → ${runDir}\n`)

  const timeoutMs = 180_000
  // 全部同时 fire（真并发），再统一收集。
  const results = await Promise.all(sessions.map((s) => runOne(s, timeoutMs).catch((e) => ({
    sessionId: s.sessionId, status: 'error', error: String(e),
  }))))

  await writeFile(join(runDir, 'results.json'), JSON.stringify({ runId: id, n, results }, null, 2))

  // 串台检测：把所有会话的答案文本拼起来，看有没有会话答出了别人的 secret。
  let crossBleed = 0
  for (const r of results) {
    for (const other of sessions) {
      if (other.secret === r.secret) continue
      if (r.finalText && new RegExp(`\\b${other.secret}\\b`).test(r.finalText)) crossBleed += 1
    }
  }

  let pass = 0
  for (const r of results) {
    const ok = r.status === 'done' && r.hasOwnSecret && r.hasCorrectResult
    if (ok) pass += 1
    const mark = ok ? '✅' : '❌'
    console.info(`  ${mark} ${r.sessionId.slice(-24)} secret=${r.secret} expect=${r.expected} status=${r.status} own=${r.hasOwnSecret} correct=${r.hasCorrectResult}`)
    if (!ok) console.info(`      末答: ${r.finalText}`)
  }
  console.info(`\n▶ 完成：${pass}/${n} 会话隔离正确 · 串台次数=${crossBleed}`)
  process.exit(pass === n && crossBleed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
