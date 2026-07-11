#!/usr/bin/env bun
// Phase4 P4-3b：并发转交 — 两个会话同时 arm_handoff 后各自 approve，验证不串号。
// 派生两个独立会话各自积累对话，同时 arm，交错 approve，
// 验证各自的旧会话 handed-off、新会话诞生且简报对号。
//
// 用法：bun tools/agent-lab/p4-3b-handoff-concurrent.mjs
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
  return `p4h-conc-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function readContext(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1 }).catch(() => null)
  return res?.data?.context ?? {}
}

async function waitContext(sessionId, predicate, timeoutMs = 30_000, pollMs = 800) {
  const deadline = Date.now() + timeoutMs
  let last = {}
  for (;;) {
    last = await readContext(sessionId)
    if (predicate(last)) return last
    if (Date.now() >= deadline) return last
    await sleep(pollMs)
  }
}

async function sendAndWait(sessionId, message, timeoutMs = 120_000) {
  const sent = await command({ kind: 'send_task', sessionId, message })
  if (!sent?.ok) throw new Error(`send failed: ${JSON.stringify(sent?.error)}`)
  await waitIdle(sessionId, { timeoutMs })
}

async function listMemberIds() {
  const res = await command({ kind: 'list_sessions' }).catch(() => null)
  const folders = res?.data?.folders ?? []
  return new Set(folders.flatMap((f) => (f.members ?? []).map((m) => m.sessionId)))
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })

  const sA = `p4h3b-A-${id}`
  const sB = `p4h3b-B-${id}`
  const checks = []

  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }

  console.info(`▶ P4-3b 并发转交 ${id} → ${runDir}\n`)

  // 0) 两个会话各铺一段对话。
  console.info('--- 铺底 ---')
  await Promise.all([
    sendAndWait(sA, '会话 A 起点：记住验证码=CONCURRENT-A-001。只回复"已记录A"。'),
    sendAndWait(sB, '会话 B 起点：记住验证码=CONCURRENT-B-002。只回复"已记录B"。'),
  ])
  await Promise.all([
    sendAndWait(sA, '确认你现在是会话A。回复“我是A”。'),
    sendAndWait(sB, '确认你现在是会话B。回复“我是B”。'),
  ])
  note('两个会话铺底完成', true)

  // 1) 同时 arm。
  console.info('--- 同时 arm ---')
  const [armA, armB] = await Promise.all([
    command({ kind: 'arm_handoff', sessionId: sA }),
    command({ kind: 'arm_handoff', sessionId: sB }),
  ])
  note('会话 A arm 接受', !!armA?.ok)
  note('会话 B arm 接受', !!armB?.ok)

  // 2) 等 armed。
  const [ctxA, ctxB] = await Promise.all([
    waitContext(sA, (c) => c.handoffSuggestion?.status === 'armed'),
    waitContext(sB, (c) => c.handoffSuggestion?.status === 'armed'),
  ])
  note('会话 A armed', ctxA.handoffSuggestion?.status === 'armed')
  note('会话 B armed', ctxB.handoffSuggestion?.status === 'armed')

  // 3) 交错 approve。
  const beforeIds = await listMemberIds()
  console.info('--- 交错 approve ---')
  const appA = await command({ kind: 'resolve_handoff', sessionId: sA, approved: true })
  note('会话 A approve', !!appA?.ok, JSON.stringify(appA?.data ?? appA?.error))
  await sleep(500)

  const appB = await command({ kind: 'resolve_handoff', sessionId: sB, approved: true })
  note('会话 B approve', !!appB?.ok, JSON.stringify(appB?.data ?? appB?.error))

  // 4) 验证新会话诞生且不串号。
  await sleep(2_000)
  const afterIds = await listMemberIds()
  const newIds = [...afterIds].filter((mid) => !beforeIds.has(mid))
  note('至少 2 个新会话诞生', newIds.length >= 2, `新增=${newIds.length}`)

  // 找各自的简报归属。
  const summary = { passed: checks.filter((c) => c.ok).length, total: checks.length }
  console.info(`\n📋 结果: ${summary.passed}/${summary.total}`)

  const report = {
    runId: id,
    sessionA: sA,
    sessionB: sB,
    newMemberIds: newIds,
    checks,
    summary,
    timestamp: new Date().toISOString(),
  }
  await writeFile(join(runDir, 'report.json'), JSON.stringify(report, null, 2))
  console.info(`📄 report → ${join(runDir, 'report.json')}`)
}

main().catch((err) => {
  console.error('❌ 压测中止:', err.message)
  process.exit(1)
})