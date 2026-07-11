#!/usr/bin/env bun
// Phase4 P4-3：会话转交(handoff)全链路（hook arm_handoff / resolve_handoff 驱动）。
// 触发数学（≥2代压缩+压后≥70%+runway收缩）由纯函数单测覆盖；本脚本验证卡片后链路：
// ① arm → 建议卡布防（handoffSuggestion.status=armed + stickyDock 出卡，立即落盘可读）;
// ② reject → snoozed（暂不，冷却后可重弹）;
// ③ 再 arm → approve → 旧会话 handed-off、新 folder+成员诞生、简报作为新会话首条 user 消息
//    autorun 发出、新会话跑出首个回答（续跑成立）。
//
// 用法：bun tools/agent-lab/p4-handoff.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from './analyze.mjs'
import { command, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p4h-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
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

async function listMemberIds() {
  const res = await command({ kind: 'list_sessions' }).catch(() => null)
  const folders = res?.data?.folders ?? []
  return new Set(folders.flatMap((f) => (f.members ?? []).map((m) => m.sessionId)))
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
  const sessionId = `p4h-lab-${id}`
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.log(`▶ P4-3 handoff 全链路 ${id} → ${runDir}\n`)

  // 0) 铺一段有实质内容的对话（简报要有的写）。
  await sendAndWait(
    sessionId,
    '我们在做一个小任务：给 VelarOS 的 agent-lab 起一个新的压测场景清单。先记住目标：覆盖压缩与转交。回复"目标已记录"即可。'
  )

  // 1) arm → armed + 卡在 dock。
  const arm1 = await command({ kind: 'arm_handoff', sessionId })
  note('arm_handoff 命令接受', !!arm1?.ok)
  const armedCtx = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  note('建议卡布防(status=armed)', armedCtx.handoffSuggestion?.status === 'armed', `status=${armedCtx.handoffSuggestion?.status}`)
  const dockItems = Array.isArray(armedCtx.stickyDockItems) ? armedCtx.stickyDockItems : []
  note(
    'stickyDock 出现转交卡',
    dockItems.some((item) => String(item?.id ?? '').startsWith('handoff-suggestion:')),
    `dock=${dockItems.map((item) => item?.id).join(',')}`
  )

  // 2) reject → snoozed。
  const reject = await command({ kind: 'resolve_handoff', sessionId, approved: false })
  note('resolve_handoff(reject) 接受', !!reject?.ok)
  const snoozedCtx = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'snoozed')
  note('拒绝后 snoozed', snoozedCtx.handoffSuggestion?.status === 'snoozed', `status=${snoozedCtx.handoffSuggestion?.status}`)

  // 3) 再 arm → approve → 完整续跑链。
  const beforeMembers = await listMemberIds()
  const arm2 = await command({ kind: 'arm_handoff', sessionId })
  note('二次 arm_handoff 接受', !!arm2?.ok)
  await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  const approve = await command({ kind: 'resolve_handoff', sessionId, approved: true })
  note('resolve_handoff(approve) 接受', !!approve?.ok)

  // 旧会话置 handed-off（简报生成最长 45s，宽限 90s）。
  const handedCtx = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'handed-off', 90_000, 2_000)
  note('旧会话 handed-off', handedCtx.handoffSuggestion?.status === 'handed-off', `status=${handedCtx.handoffSuggestion?.status}`)

  // 新成员会话诞生。
  let newMemberId = null
  {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline && !newMemberId) {
      const current = await listMemberIds()
      for (const memberId of current) {
        if (!beforeMembers.has(memberId)) newMemberId = memberId
      }
      if (!newMemberId) await sleep(2_000)
    }
  }
  note('新成员会话诞生', !!newMemberId, newMemberId ?? '(none)')

  // 新会话首条 user 消息=简报（autorun 已发出），并等它跑出首个回答。
  if (newMemberId) {
    await waitIdle(newMemberId, { timeoutMs: 240_000 })
    const deadline = Date.now() + 30_000
    let transcript = null
    for (;;) {
      const res = await command({ kind: 'get_transcript', sessionId: newMemberId, limit: 10 }).catch(() => null)
      transcript = res?.data ?? null
      const hasUser = (transcript?.messages ?? []).some((m) => m.role === 'user')
      const hasAssistant = (transcript?.messages ?? []).some((m) => m.role === 'assistant')
      if ((hasUser && hasAssistant) || Date.now() >= deadline) break
      await sleep(2_000)
    }
    const messages = transcript?.messages ?? []
    const firstUser = messages.find((m) => m.role === 'user')
    const firstUserText = (firstUser?.blocks ?? [])
      .filter((b) => b?.kind === 'text')
      .map((b) => b.text)
      .join('\n')
    note('简报 autorun 已作为新会话首条消息发出', !!firstUser && firstUserText.trim().length > 0, firstUserText.slice(0, 120))
    note('新会话跑出首个回答(续跑成立)', messages.some((m) => m.role === 'assistant'), `messages=${messages.length}`)
    await writeFile(join(runDir, 'new-session-transcript.json'), JSON.stringify(transcript, null, 2))
  }

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, sessionId, newMemberId, checks }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.log(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
