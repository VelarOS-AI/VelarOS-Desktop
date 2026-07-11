#!/usr/bin/env bun
// Phase4 P4-3d：转交后状态全检 — 旧会话归档、新会话自校验 + 续跑。  // ✅ 保持原文
// 完整走一遍 arm→approve→handed-off 链路后，验证：
// ① 旧会话 handoffSuggestion.status = 'handed-off' 或 archived；
// ② 新 session 诞生、folder 中有两个成员（旧 + 新）；
// ③ 新会话首条 user 消息为简报，autorun 后产出可读回复；
// ④ 新会话可正常续跑（send 新任务 → agent 正常回答）。
//
// 用法：bun tools/agent-lab/p4-3d-handoff-post-state.mjs
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from './analyze.mjs'
import { command, waitIdle } from './client.mjs'

const HERE = new URL('.', import.meta.url).pathname
const RUNS_DIR = join(HERE, 'runs')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p4-3d-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function getContext(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1 }).catch(() => null)
  return res?.data?.context ?? {}
}

async function waitContext(sessionId, predicate, timeoutMs = 30_000, pollMs = 1_000) {
  const deadline = Date.now() + timeoutMs
  let last = {}
  for (;;) {
    last = await getContext(sessionId)
    if (predicate(last)) return last
    if (Date.now() >= deadline) return last
    await sleep(pollMs)
  }
}

async function listSessions() {
  const res = await command({ kind: 'list_sessions' }).catch(() => null)
  return res?.data ?? { folders: [] }
}

async function sendAndWait(sessionId, message, timeoutMs = 180_000) {
  const sent = await command({ kind: 'send_task', sessionId, message })
  if (!sent?.ok) throw new Error(`send failed: ${JSON.stringify(sent?.error)}`)
  await waitIdle(sessionId, { timeoutMs })
}

async function getTranscript(sessionId) {
  const res = await command({ kind: 'get_transcript', sessionId }).catch(() => null)
  return res?.data ?? null
}

async function main() {
  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  const sessionId = `p4-3d-lab-${id}`
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.log(`▶ P4-3d 转交后状态全检 ${id} → ${runDir}\n`)

  // 0) 建立有实质内容的对话作为 brief 素材。
  await sendAndWait(sessionId, '我们在做 agent-lab 压测清单。目标：覆盖压缩与转交。关键发现：1M token 窗口下 user 正文仅占 3.3%，真正的治理来自 ContextAttentionRouter summarize。回复"已记住"即可。')

  // 1) arm + approve → handed-off。
  const beforeSessions = await listSessions()
  const arm = await command({ kind: 'arm_handoff', sessionId })
  note('arm_handoff 命令接受', !!arm?.ok)
  const armed = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'armed')
  note('armed 状态确认', armed.handoffSuggestion?.status === 'armed')
  await sleep(500)

  const approve = await command({ kind: 'resolve_handoff', sessionId, approved: true })
  note('approve 命令接受', !!approve?.ok)

  // 2) 等待旧会话 handed-off。
  const handedOff = await waitContext(sessionId, (c) => c.handoffSuggestion?.status === 'handed-off', 60_000)
  note('旧会话 handed-off', handedOff.handoffSuggestion?.status === 'handed-off', `status=${handedOff.handoffSuggestion?.status}`)
  note('旧会话 archived', handedOff.metadata?.archived === true || handedOff.metadata?.handedOff === true, JSON.stringify(handedOff.metadata ?? {}))

  // 3) 新 session 诞生 + folder 中有两个成员。
  const afterSessions = await listSessions()
  const afterFolders = afterSessions.folders ?? []
  const handoffFolder = afterFolders.find(
    (f) => (f.members ?? []).some((m) => m.sessionId === sessionId)
  )
  note('转交后 folder 存在', !!handoffFolder, handoffFolder ? `folderId=${handoffFolder.id}` : 'not found')

  if (handoffFolder) {
    const members = handoffFolder.members ?? []
    note('folder 有 ≥2 个成员(旧+新)', members.length >= 2, `members=${members.length}`)

    const newMember = members.find((m) => m.sessionId !== sessionId)
    note('新成员 sessionId 存在', !!newMember, newMember ? `newId=${newMember.sessionId}` : 'not found')
    note('新成员 role=new', newMember?.role === 'new', `role=${newMember?.role}`)

    // 4) 验证新会话有简报作为首条 user 消息。
    if (newMember?.sessionId) {
      await sleep(3_000) // 等 autorun 完成简报发送
      const transcript = await getTranscript(newMember.sessionId)
      note('新会话 transcript 存在', !!transcript, transcript ? `messages=${transcript.messages?.length ?? 0}` : 'not found')
      
      const messages = transcript?.messages ?? []
      const firstUser = messages.find((m) => m?.role === 'user')
      note('新会话有 user 消息(简报)', !!firstUser, firstUser ? `preview=${(firstUser.text ?? '').slice(0, 80)}` : 'not found')

      const firstAssistant = messages.find((m) => m?.role === 'assistant')
      note('新会话有 assistant 回复(autorun)', !!firstAssistant, firstAssistant ? `preview=${(firstAssistant.text ?? '').slice(0, 80)}` : 'not found')
    }

    // 5) 续跑：在新会话中发送新任务 → agent 正常回答。
    if (newMember?.sessionId) {
      await sendAndWait(newMember.sessionId, '列出我们当前已有的所有压测场景清单文件。回复文件名列表即可。')
      const continueTranscript = await getTranscript(newMember.sessionId)
      const continueMsgs = continueTranscript?.messages ?? []
      const lastAssistant = [...continueMsgs].reverse().find((m) => m?.role === 'assistant')
      const lastText = lastAssistant?.text ?? ''
      note('新会话续跑 agent 有回复', lastText.length > 10, `len=${lastText.length} preview=${lastText.slice(0, 120)}`)
    }
  }

  // 汇总。
  const passed = checks.filter((c) => c.ok).length
  console.log(`\n📊 结果：${passed}/${checks.length} 通过`)
  const fatal = checks.filter((c) => !c.ok)
  if (fatal.length) {
    console.log('❌ 失败：')
    fatal.forEach((c) => console.log(`  - ${c.name}`))
  } else {
    console.log('✅ 全部通过')
  }
}

main().catch((err) => {
  console.error('❌ 未捕获错误:', err)
  process.exit(1)
})