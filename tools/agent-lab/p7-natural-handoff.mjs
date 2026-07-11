#!/usr/bin/env bun
// 自然转交触发端到端:不用 arm_handoff,纯真实条件压出建议卡。
// 三条件配方:①hook compact ×3 代(真实压缩,generations≥2);②逐代消息数递减(runway 收缩);
// ③末轮 120K 字随机 CJK(当轮免裁,估算≈75%:≥70 压不下去,<80 不被自动压缩抢跑)。
// 断言:handoffSuggestion.status=='armed' + dock 出卡,全程零 arm_handoff。
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command, waitIdle } from './client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function randCjk(chars) {
  let out = ''
  while (out.length < chars) {
    let line = ''
    for (let i = 0; i < 60; i += 1) line += String.fromCharCode(0x4e00 + Math.floor(Math.random() * 20000))
    out += line + '\n'
  }
  return out
}
async function ctx(sid) {
  const r = await command({ kind: 'get_debug', sessionId: sid, limit: 1 }).catch(() => null)
  return r?.data?.context ?? {}
}
const sid = `p7nh-${Date.now()}`
const runDir = join(HERE, 'runs', sid); await mkdir(runDir, { recursive: true })
const send = async (m) => { await command({ kind: 'send_task', sessionId: sid, message: m }); await waitIdle(sid, { timeoutMs: 300_000 }) }
const compact = async () => {
  await command({ kind: 'compact_session', sessionId: sid })
  const deadline = Date.now() + 40_000
  let c = {}
  for (;;) {
    c = await ctx(sid)
    if (c.contextCompaction?.status === 'completed' || Date.now() > deadline) return c
    await sleep(1500)
  }
}
console.log('▶ P7 自然转交触发', sid)
// 代1:3 条消息垫底
for (let i = 1; i <= 3; i += 1) await send(`材料${i},只回复"收到${i}":\n${randCjk(40_000)}`)
let c = await compact()
console.log(`  代1: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 代2:2 条
for (let i = 4; i <= 5; i += 1) await send(`材料${i},只回复"收到${i}":\n${randCjk(40_000)}`)
c = await compact()
console.log(`  代2: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 代3:1 条(runway 收缩)
await send(`材料6,只回复"收到6":\n${randCjk(40_000)}`)
c = await compact()
console.log(`  代3: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 压不下去:末轮大体量,估算 ~75%
await send(`材料7,只回复"收到7":\n${randCjk(120_000)}`)
// 看门在空闲+压缩已结算时评估;轮询 armed
let armed = null
const deadline = Date.now() + 45_000
for (;;) {
  c = await ctx(sid)
  if (c.handoffSuggestion?.status === 'armed' || Date.now() > deadline) break
  await sleep(2000)
}
const est = c.lastContextUsageEstimate ?? {}
const dock = (Array.isArray(c.stickyDockItems) ? c.stickyDockItems : []).map((x) => x?.id ?? '')
console.log(`  末态: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)} percent=${est.percent} status=${c.handoffSuggestion?.status}`)
const checks = [
  ['压缩代数≥2(真实压缩)', (c.handoffSuggestion?.compactionGenerations ?? 0) >= 2],
  ['runway 收缩样本落地', (c.handoffSuggestion?.runwaySamples ?? []).length >= 2],
  ['压后仍高压(percent≥70)', (est.percent ?? 0) >= 70],
  ['自然布防(status=armed,零 arm_handoff)', c.handoffSuggestion?.status === 'armed'],
  ['dock 出转交卡', dock.some((id) => String(id).startsWith('handoff-suggestion:'))],
]
let pass = 0
for (const [n, ok] of checks) { console.log(`  ${ok ? '✅' : '❌'} ${n}`); if (ok) pass += 1 }
await writeFile(join(runDir, 'result.json'), JSON.stringify({ sid, handoff: c.handoffSuggestion, est, dock, checks }, null, 2))
console.log(`▶ 完成:${pass}/${checks.length}`)
process.exit(pass === checks.length ? 0 : 1)
