#!/usr/bin/env bun
// 自然转交触发端到端:不用 arm_handoff,纯真实条件压出建议卡。
// 三条件配方:①hook compact ×3 代(真实压缩,generations≥2);②逐代消息数递减(runway 收缩);
// ③重负载让「结构性」压后水位站上阈值。
// ⚠ 关键校准(2026-07):降级判定用的是结构性信号 handoffSuggestion.lastCompactionAfterPercent
// (最近一代压缩产物自身 estimatedAfter,阈值 35),不是实时 lastContextUsageEstimate.percent——
// 后者被路由器/回收阶梯持续泄压(真机 290K 字→33%),永远到不了旧的 70 阈值。旧脚本断言
// percent≥70 是重校准前的陈旧口径,恒失败。见 handoffSuggestion.pure.ts:35 与
// useChatHandoffSuggestion.ts:54 resolveLatestAfterPercent。
// 断言:handoffSuggestion.status=='armed' + dock 出卡,全程零 arm_handoff。
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { command, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function randCjk(chars) {
  let out = ''
  while (out.length < chars) {
    let line = ''
    for (let i = 0; i < 60; i += 1) line += String.fromCharCode(0x4e00 + Math.floor(Math.random() * 20000))
    out += `${line  }\n`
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
console.info('▶ P7 自然转交触发', sid)
// 代1:3 条消息垫底
for (let i = 1; i <= 3; i += 1) await send(`材料${i},只回复"收到${i}":\n${randCjk(40_000)}`)
let c = await compact()
console.info(`  代1: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 代2:2 条
for (let i = 4; i <= 5; i += 1) await send(`材料${i},只回复"收到${i}":\n${randCjk(40_000)}`)
c = await compact()
console.info(`  代2: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 代3:1 条(runway 收缩)
await send(`材料6,只回复"收到6":\n${randCjk(40_000)}`)
c = await compact()
console.info(`  代3: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)}`)
// 代4:末轮大体量 + 压缩,让最重负载进结构性 estimatedAfter(压不下去)。
// 结构性信号只在压缩时更新,故此处必须再压一次(否则 structuralAfter 停在代3)。
await send(`材料7,只回复"收到7":\n${randCjk(120_000)}`)
c = await compact()
console.info(`  代4: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)} structuralAfter=${c.handoffSuggestion?.lastCompactionAfterPercent}`)
// 看门在空闲+压缩已结算时评估;轮询 armed
const deadline = Date.now() + 45_000
for (;;) {
  c = await ctx(sid)
  if (c.handoffSuggestion?.status === 'armed' || Date.now() > deadline) break
  await sleep(2000)
}
const est = c.lastContextUsageEstimate ?? {}
const structuralAfter = c.handoffSuggestion?.lastCompactionAfterPercent
const dock = (Array.isArray(c.stickyDockItems) ? c.stickyDockItems : []).map((x) => x?.id ?? '')
console.info(`  末态: gen=${c.handoffSuggestion?.compactionGenerations} runway=${JSON.stringify(c.handoffSuggestion?.runwaySamples)} structuralAfter=${structuralAfter} livePercent=${est.percent} status=${c.handoffSuggestion?.status}`)
const checks = [
  ['压缩代数≥2(真实压缩)', (c.handoffSuggestion?.compactionGenerations ?? 0) >= 2],
  ['runway 收缩样本落地', (c.handoffSuggestion?.runwaySamples ?? []).length >= 2],
  ['压后结构性高压(lastCompactionAfterPercent≥35)', (structuralAfter ?? 0) >= 35],
  ['自然布防(status=armed,零 arm_handoff)', c.handoffSuggestion?.status === 'armed'],
  ['dock 出转交卡', dock.some((id) => String(id).startsWith('handoff-suggestion:'))],
]
let pass = 0
for (const [n, ok] of checks) { console.info(`  ${ok ? '✅' : '❌'} ${n}`); if (ok) pass += 1 }
await writeFile(join(runDir, 'result.json'), JSON.stringify({ sid, handoff: c.handoffSuggestion, est, dock, checks }, null, 2))
console.info(`▶ 完成:${pass}/${checks.length}`)
process.exit(pass === checks.length ? 0 : 1)
