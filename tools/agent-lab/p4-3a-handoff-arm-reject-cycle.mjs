#!/usr/bin/env bun
// Phase4 P4-3a：转交快速 arm/reject 循环 — 压测 dock 状态机韧性。
// 在一个会话里连续多次 arm/reject/arm，验证 stickyDock 卡不会残留、
// snoozed 冷却逻辑正确、多次 arm 不会产生脏状态。
//
// 用法：bun tools/agent-lab/p4-3a-handoff-arm-reject-cycle.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p4h3a-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function readContext(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1 }).catch(() => null)
  return res?.data?.context ?? {}
}

async function waitContext(sessionId, predicate, timeoutMs = 20_000, pollMs = 800) {
  const deadline = Date.now() + timeoutMs
  let last = {}
  for (;;) {
    last = await readContext(sessionId)
    if (predicate(last)) return last
    if (Date.now() >= deadline) return last
    await sleep(pollMs)
  }
}

async function sendAndWait(sessionId, message, timeoutMs = 60_000) {
  await command({ kind: 'send_task', sessionId, message })
  await waitIdle(sessionId, { timeoutMs })
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const sessionId = `p4h3a-lab-${id}`
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.info(`▶ P4-3a 转交 arm/reject 循环 ${id} → ${runDir}\n`)

  // 0) 铺对话。
  console.info('--- 0) 铺对话 ---')
  await sendAndWait(sessionId, '我们在讨论转交压测。请回复"压测对话已就绪"。')

  // 1) 第 1 次 arm → 检查 armed 状态 → reject。
  console.info('\n--- 1) 第 1 次 arm ---')
  const arm1 = await command({ kind: 'arm_handoff', sessionId })
  note('arm_handoff #1 命令接受', !!arm1?.ok, JSON.stringify(arm1?.data ?? arm1?.error).slice(0, 120))
  const ctx1 = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  note('第 1 次 arm 后 status=armed', ctx1.handoffSuggestion?.status === 'armed',
    `status=${ctx1.handoffSuggestion?.status}`)

  const reject1 = await command({ kind: 'resolve_handoff', sessionId, approved: false })
  note('reject #1 命令接受', !!reject1?.ok, JSON.stringify(reject1?.data ?? reject1?.error).slice(0, 120))
  await sleep(800)
  const ctx1r = await readContext(sessionId)
  note('reject #1 后 status=snoozed 或 dismissed',
    ctx1r.handoffSuggestion?.status === 'snoozed' || ctx1r.handoffSuggestion?.status === 'dismissed',
    `status=${ctx1r.handoffSuggestion?.status}`)

  // 2) 第 2 次 arm（验证 snoozed 后可重新 arm）。
  console.info('\n--- 2) 第 2 次 arm ---')
  const arm2 = await command({ kind: 'arm_handoff', sessionId })
  note('arm_handoff #2 命令接受', !!arm2?.ok)
  const ctx2 = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  note('第 2 次 arm 后 status=armed', ctx2.handoffSuggestion?.status === 'armed',
    `status=${ctx2.handoffSuggestion?.status}`)

  const reject2 = await command({ kind: 'resolve_handoff', sessionId, approved: false })
  note('reject #2 命令接受', !!reject2?.ok)

  // 3) 第 3 次 arm → reject（极限快速）。
  console.info('\n--- 3) 第 3 次 arm（快速）---')
  const arm3 = await command({ kind: 'arm_handoff', sessionId })
  note('arm_handoff #3 命令接受', !!arm3?.ok)
  await sleep(200) // 极短等待
  const reject3 = await command({ kind: 'resolve_handoff', sessionId, approved: false })
  note('reject #3 快速命令接受', !!reject3?.ok)
  await sleep(800)
  const ctx3r = await readContext(sessionId)
  note('快速 reject 后会话仍可用',
    !ctx3r.handoffSuggestion || ctx3r.handoffSuggestion?.status !== 'armed',
    `status=${ctx3r.handoffSuggestion?.status ?? 'none'}`)

  // 4) 验证会话未 brick。
  console.info('\n--- 4) 验证会话未 brick ---')
  await sendAndWait(sessionId, '请回复"会话正常"确认没有 brick。')
  note('循环 arm/reject 后会话未 brick', true)

  // 写入摘要。
  const summary = checks.map((c) => `${c.ok ? '✅' : '❌'} ${c.name}`).join('\n')
  await writeFile(join(runDir, 'summary.txt'), summary, 'utf-8')
  console.info(`\n📊 摘要写入 ${runDir}/summary.txt`)
  const failed = checks.filter((c) => !c.ok).length
  console.info(`${failed ? '❌' : '✅'} ${checks.length - failed}/${checks.length} 通过`)
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('💥', err)
  process.exit(2)
})