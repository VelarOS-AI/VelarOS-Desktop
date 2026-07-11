#!/usr/bin/env bun
// Phase4 P4-3c：转交至不存在的目标 — 边界与错误处理压测。
// 对活跃会话先 arm_handoff，然后调用 resolve_handoff 时传入一个不存在的 targetSessionId，
// 验证系统返回明确错误而不是静默挂起或 brick。
// 断言：①arm 正常布防；②非法 target 被拒绝（ok=false 或明确 error）；
// ③原始会话仍处于 armed 状态、未被错误地 handed-off；④reject 后可恢复正常。
//
// 用法：bun tools/agent-lab/p4-3c-handoff-missing-target.mjs

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p43c-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function readContext(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1 }).catch(() => null)
  return res?.data?.context ?? {}
}

async function waitContext(sessionId, predicate, timeoutMs = 30_000, pollMs = 1_000) {
  const deadline = Date.now() + timeoutMs
  let last = {}
  for (;;) {
    last = await readContext(sessionId)
    if (predicate(last)) return last
    if (Date.now() >= deadline) return last
    await sleep(pollMs)
  }
}

async function sendAndWait(sessionId, message, timeoutMs = 180_000) {
  const sent = await command({ kind: 'send_task', sessionId, message })
  if (!sent?.ok) throw new Error(`send failed: ${JSON.stringify(sent?.error)}`)
  await waitIdle(sessionId, { timeoutMs })
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const sessionId = `p43c-lab-${id}`
  const FAKE_TARGET = `p43c-nonexistent-${id}-xxxxxxxx`
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.info(`▶ P4-3c 转交至不存在的目标 ${id} → ${runDir}\n`)

  // 0) 铺对话。
  await sendAndWait(sessionId, '记录任务目标：压测场景清单覆盖压缩与转交。回复"已记录"即可。')

  // 1) arm。
  const arm = await command({ kind: 'arm_handoff', sessionId })
  note('arm 命令接受', !!arm?.ok)
  const armedCtx = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  note('布防成功(status=armed)', armedCtx.handoffSuggestion?.status === 'armed', `status=${armedCtx.handoffSuggestion?.status}`)

  // 2) approve → 非法 target（期望被拒绝）。
  const badApprove = await command({ kind: 'resolve_handoff', sessionId, approved: true, targetSessionId: FAKE_TARGET })
  note(
    '非法 target 被拒绝',
    badApprove?.ok === false || (badApprove?.error != null),
    `ok=${badApprove?.ok} err=${JSON.stringify(badApprove?.error ?? 'none')}`
  )

  // 3) 原始会话不应被标记为 handed-off。
  const postCtx = await readContext(sessionId)
  note(
    '原始会话未被错误 handed-off',
    postCtx.handoffSuggestion?.status !== 'handed-off',
    `status=${postCtx.handoffSuggestion?.status}`
  )

  // 4) 仍可正常 reject 并恢复。
  const reject = await command({ kind: 'resolve_handoff', sessionId, approved: false })
  note('reject 成功', !!reject?.ok)
  const snoozedCtx = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'snoozed')
  note('进入 snoozed 状态', snoozedCtx.handoffSuggestion?.status === 'snoozed', `status=${snoozedCtx.handoffSuggestion?.status}`)

  // 5) 会话仍可收发消息（未 brick）。
  console.info('  发送恢复验证消息...')
  try {
    await sendAndWait(sessionId, '会话恢复后验证：回复"P4-3c-RECOVERED"即可。', 120_000)
    note('非法 target 后会话可恢复通信', true)
  } catch (e) {
    note('会话可恢复通信', false, String(e))
  }

  // 写结果。
  const passed = checks.every((c) => c.ok)
  await writeFile(join(runDir, 'results.json'), JSON.stringify({ id, sessionId, checks, passed, ts: Date.now() }, null, 2))
  console.info(`\n${passed ? '✅ 全部通过' : '❌ 有失败'} — 结果已写入 ${runDir}\n`)
}

main().catch((err) => {
  console.error('❌ 脚本级错误:', err)
  process.exitCode = 1
})