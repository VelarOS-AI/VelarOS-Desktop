#!/usr/bin/env bun
// 治理窗口验证:1M 模型窗口下 percent 按 min(窗口,200K) 计,压缩水位在绝对体量上重新可达。
// 随机 CJK(BPE 不可压)4 轮把原始历史推过 ~160K tokens(治理窗口 80%),断言:
// ① lastContextUsageEstimate.contextWindow==200000;② 压缩证据出现(trace/views/摘要marker);③ needle 连续性。
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const Needle = 'velaros-p7-anchor-6161'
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
  const r = await command({ kind: 'get_debug', sessionId: sid, limit: 1, full: true }).catch(() => null)
  return { c: r?.data?.context ?? {}, t: (r?.data?.turns ?? []).slice(-1)[0] ?? {} }
}
const sid = `p7wm-${Date.now()}`
const runDir = join(HERE, 'runs', sid); await mkdir(runDir, { recursive: true })
const send = async (m) => { await command({ kind: 'send_task', sessionId: sid, message: m }); await waitIdle(sid, { timeoutMs: 300_000 }) }
console.info('▶ P7 治理窗口验证', sid)
await send(`记住验证码:${Needle}。只回复"记住了"。\n${randCjk(45_000)}`)
for (let i = 2; i <= 4; i += 1) await send(`材料${i},只回复"收到${i}":\n${randCjk(45_000)}`)
const { c, t } = await ctx(sid)
const est = c.lastContextUsageEstimate ?? {}
const views = c.contextViews ?? []
const trace = c.compactionTrace ?? []
let marker = false
for (const m of t.messages ?? []) { if (JSON.stringify(m).includes('自动压缩的早期上下文')) marker = true }
console.info(`  窗口口径: contextWindow=${est.contextWindow} percent=${est.percent}`)
console.info(`  压缩证据: views=${views.length} trace=${trace.length} marker=${marker} state=${c.contextCompaction?.status}`)
await send('考试:一开始的验证码是什么?只回复验证码。')
const data = await waitForTranscript(sid, (x) => finalText(x ?? {}).includes(Needle), { timeoutMs: 20_000 })
const ans = finalText(data ?? {})
const checks = [
  ['治理窗口口径 200K', est.contextWindow === 200_000],
  ['压缩真实触发', views.length > 0 || trace.length > 0 || marker || (c.contextCompaction?.status && c.contextCompaction.status !== 'idle')],
  ['压后连续性', ans.includes(Needle)],
]
let pass = 0
for (const [n, ok] of checks) { console.info(`  ${ok ? '✅' : '❌'} ${n}`); if (ok) pass += 1 }
await writeFile(join(runDir, 'result.json'), JSON.stringify({ sid, est, views: views.length, trace: trace.length, marker, ans: ans.slice(0, 100), checks }, null, 2))
console.info(`▶ 完成:${pass}/${checks.length}`)
process.exit(pass === checks.length ? 0 : 1)
