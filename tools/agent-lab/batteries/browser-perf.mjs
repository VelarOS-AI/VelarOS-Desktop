// browser_performance(trace/insight/heap)+登录墙门控 真机电池。
// 断言:期望工具真被触发+零调用失败;登录墙 case 额外看门控证据(loginGate/after-login)。
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, waitForTranscript, waitIdle } from '../client.mjs'

const RUN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'runs', `browser-perf-${Date.now()}`)

const Cases = [
  {
    id: 'perf-trace-insight',
    browserSiteUrl: 'https://example.com',
    expectTools: ['browser_performance'],
    message:
      '对当前页面做一次性能分析:开 trace、刷新页面、停 trace,然后用 insight 告诉我 LCP 大概多少、瓶颈在哪。',
  },
  {
    id: 'perf-heapsnapshot',
    browserSiteUrl: 'https://example.com',
    expectTools: ['browser_performance'],
    message: '给当前页面拍一个堆快照,告诉我堆大小量级和最大的几类对象。',
  },
  {
    id: 'login-gate',
    browserSiteUrl: 'https://github.com/login',
    // 真名是 browser_capture_screenshot(踩过:断言别硬编猜工具名,先 grep 验证)。
    expectTools: ['browser_capture_screenshot'],
    gateMarkers: ['loginGate', 'after-login'],
    // 登录墙检测只挂在截图/inspect 观察入口上:必须显式要求截图,否则模型用 site context
    // 文本作答就绕开了检测(上一轮实测如此,那不是产品 bug 而是任务措辞太松)。
    message: '给当前页面截一张图(截图工具),基于截图告诉我页面处于什么状态。',
  },
]

function walkStrings(node, out) {
  if (typeof node === 'string') { out.push(node); return }
  if (Array.isArray(node)) { for (const x of node) walkStrings(x, out); return }
  if (node && typeof node === 'object') for (const v of Object.values(node)) walkStrings(v, out)
}

async function inspect(sessionId, kase) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 12, full: true }).catch(() => null)
  const turns = r?.data?.turns ?? []
  const strings = []
  walkStrings(turns, strings)
  const blob = strings.join('\n')
  const fired = new Set()
  let failCount = 0
  for (const t of turns) {
    for (const m of t.messages ?? []) {
      if (!Array.isArray(m?.content)) continue
      for (const p of m.content) {
        if (p?.type === 'tool-call') fired.add(p.toolName)
        if (p?.type === 'tool-result') {
          const s = JSON.stringify(p.output ?? '')
          if (/isError|tool_execution_failed|schema_validation_failed/.test(s)) failCount += 1
        }
      }
    }
  }
  const firedList = [...fired]
  const expectHit = kase.expectTools.some((want) => firedList.some((f) => f?.includes(want)))
  const gateEvidence = (kase.gateMarkers ?? []).filter((m) => blob.includes(m))
  return { fired: firedList, expectHit, failCount, gateEvidence }
}

async function main() {
  await ensureBridgeAlive()
  mkdirSync(RUN_DIR, { recursive: true })
  const records = []
  for (const kase of Cases) {
    const sid = `bperf-${kase.id}-${Date.now()}`
    const startedAt = Date.now()
    console.info(`\n── ${kase.id} ──`)
    const sent = await command({
      kind: 'send_task',
      sessionId: sid,
      message: kase.message,
      browserSiteUrl: kase.browserSiteUrl,
    })
    if (!sent?.ok) {
      console.info(`  ⚠ send 失败: ${JSON.stringify(sent?.error)}`)
      records.push({ id: kase.id, sendFailed: true })
      continue
    }
    const wait = await waitIdle(sid, { timeoutMs: 360_000, autoApprove: true })
    await waitForTranscript(sid, (t) => finalText(t ?? {}).trim().length > 0, { timeoutMs: 20_000 }).catch(() => {})
    const res = await inspect(sid, kase)
    const verdict = res.expectHit && res.failCount === 0 ? 'PASS' : 'CHECK'
    records.push({ id: kase.id, sessionId: sid, durationMs: Date.now() - startedAt, timedOut: !!wait.timedOut, ...res, verdict })
    console.info(
      `  ${verdict} · 期望工具命中=${res.expectHit} · 失败=${res.failCount}${kase.gateMarkers ? ` · 门控证据=[${res.gateEvidence.join(',')}]` : ''} · fired=[${res.fired.join(',')}] · ${Math.round((Date.now() - startedAt) / 1000)}s`
    )
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify(records, null, 2))
  }
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify(records, null, 2))
  const pass = records.filter((r) => r.verdict === 'PASS').length
  console.info(`\n▶ browser 电池完成 ${pass}/${records.length} PASS · ${RUN_DIR}/report.json`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
