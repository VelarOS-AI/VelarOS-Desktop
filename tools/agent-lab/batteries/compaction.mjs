#!/usr/bin/env bun
// Phase4 P4-2：真实 view 压缩链路（hook compact_session 驱动）。
// 大窗口(1M)下压缩水位不可达，headless 用 hook 驱动 renderer 的 compactSessionContext(sessionId,'manual')
// 走完整链路：renderer→main 压缩→contextViewStore 落 view→转交代数/runway 记账→立即落盘。
// 验证：①view 生成且前后 token 下降;②压后连续性(下一轮用 view 供史仍答对 needle);
// ③二次压缩后 compactionGenerations=2 且 runwaySamples 有真实样本。
//
// 用法：bun tools/agent-lab/p4-compaction.mjs
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUNS_DIR = join(HERE, 'runs')
const Needle = 'velaros-p4-view-needle-2718'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function runId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p4c-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function filler(tag, chars) {
  const sentence = `【${tag}】材料段落，接收确认即可。`
  let out = ''
  let i = 0
  while (out.length < chars) {
    i += 1
    out += `${tag}-${i} ${sentence}\n`
  }
  return out
}

async function readContext(sessionId) {
  const res = await command({ kind: 'get_debug', sessionId, limit: 1 }).catch(() => null)
  return res?.data?.context ?? {}
}

/** 轮询直到 context 投影满足 predicate 或超时；返回最后一次 context。 */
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
  const sessionId = `p4c-lab-${id}`
  const checks = []
  const note = (name, ok, detail) => {
    checks.push({ name, ok, detail })
    console.info(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  console.info(`▶ P4-2 view 压缩链路 ${id} → ${runDir}\n`)

  // 1) 铺 3 轮带体量的历史（needle 在第 1 轮），确保有可压边界（压最后一轮 run 之前）。
  await sendAndWait(
    sessionId,
    `记住这个验证码，后面考你：${Needle}\n只回复"记住了"。\n${filler('A', 9_000)}`
  )
  await sendAndWait(sessionId, `第 2 段材料，只回复"收到2"：\n${filler('B', 9_000)}`)
  await sendAndWait(sessionId, `第 3 段材料，只回复"收到3"：\n${filler('C', 9_000)}`)

  // 2) 第一次 hook 压缩。
  const compact1 = await command({ kind: 'compact_session', sessionId })
  note('compact_session 命令接受', !!compact1?.ok, JSON.stringify(compact1?.data ?? compact1?.error))
  const ctx1 = await waitContext(sessionId, (c) => (c.contextViews ?? []).length >= 1)
  const view1 = (ctx1.contextViews ?? [])[0]
  note('生成第 1 代压缩视图', !!view1, view1 ? `view=${view1.id} trigger=${view1.trigger}` : JSON.stringify(ctx1).slice(0, 200))
  if (view1) {
    const before = view1.estimatedBefore?.estimatedTokens ?? 0
    const after = view1.estimatedAfter?.estimatedTokens ?? 0
    note('压缩后 token 下降', after < before && before > 0, `before=${before} after=${after}`)
  }
  note(
    '转交记账 generations=1',
    ctx1.handoffSuggestion?.compactionGenerations === 1,
    `generations=${ctx1.handoffSuggestion?.compactionGenerations}`
  )

  // 3) 压后连续性：下一轮发送会附 contextView（覆盖段被 view.messages 替换），needle 必须仍可答。
  await sendAndWait(sessionId, '考试：一开始让你记住的验证码是什么？只回复验证码本身。')
  const data = await waitForTranscript(sessionId, (t) => new RegExp(Needle).test(finalText(t ?? {})))
  const answer = finalText(data ?? {})
  note('压后连续性:验证码答对', answer.includes(Needle), answer.slice(-120))

  // 4) 第二次压缩：代数 2 + runway 样本落地。
  const compact2 = await command({ kind: 'compact_session', sessionId })
  note('第二次 compact_session 接受', !!compact2?.ok)
  const ctx2 = await waitContext(
    sessionId,
    (c) => (c.handoffSuggestion?.compactionGenerations ?? 0) >= 2
  )
  note(
    '转交记账 generations=2',
    ctx2.handoffSuggestion?.compactionGenerations === 2,
    `generations=${ctx2.handoffSuggestion?.compactionGenerations}`
  )
  note(
    'runway 样本已记录',
    (ctx2.handoffSuggestion?.runwaySamples ?? []).length >= 1,
    `samples=${JSON.stringify(ctx2.handoffSuggestion?.runwaySamples)}`
  )
  note('生成第 2 代压缩视图', (ctx2.contextViews ?? []).length >= 2, `views=${(ctx2.contextViews ?? []).length}`)

  await writeFile(join(runDir, 'result.json'), JSON.stringify({ runId: id, sessionId, checks, ctx2 }, null, 2))
  const pass = checks.filter((c) => c.ok).length
  console.info(`\n▶ 完成：${pass}/${checks.length} 通过`)
  process.exit(pass === checks.length ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
