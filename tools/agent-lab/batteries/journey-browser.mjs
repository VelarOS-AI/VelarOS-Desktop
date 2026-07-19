#!/usr/bin/env bun
// 浏览器空间旅程(摩擦门 3/3):browser 空间同一会话连续跑真实站点的连续任务(8 轮),
// 覆盖:导航+提取/鼠标点击站内跳转(锁坐标派发+跨站上下文回归)/结构化提取/跨页对比/
// 会话内回引/截图/性能分析/调研总结落盘。站点选稳定公共页(Wikipedia),
// 地面真值用稳定事实字符串,断言保持容错。门判据:全程零工具调用失败(结尾全量扫)。
//
// 用法:bun tools/agent-lab/batteries/journey-browser.mjs
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { assistantTranscriptMarker, diffDebugToolSnapshots, finalText, latestDebugToolSnapshot } from '../analyze.mjs'
import { command, getAssistantTranscriptMarker, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN_DIR = join(HERE, 'runs', `marathon-browser-${Date.now()}`)
const SESSION = `marathon-browser-${Date.now()}`

const Rounds = [
  {
    id: 'B1-navigate-extract',
    message: '打开 https://en.wikipedia.org/wiki/Helium ,告诉我氦的原子序数和元素符号,并说下页面第一段大意。',
    groundTruth: (a) => ({ ok: /\b2\b/.test(a) && /He/.test(a), detail: a.slice(0, 100).replace(/\n/g, ' ') }),
  },
  {
    id: 'B2-mouse-click-hop',
    // 防回归锚点(2026-07-17 大修):点击必须真实命中目标链接(坐标 CDP 派发),
    // 且点击后的截图/检查必须反映新页面(跨导航站点上下文跟随,不许被拉回旧页)。
    message:
      '在当前页面里找到指向 Hydrogen(氢)的链接,用鼠标点击进去(不要直接 goto)。进去后先截一张图确认,再告诉我:当前页面 URL、氢的原子序数,以及它和氦哪个沸点更低。',
    groundTruth: (a) => ({
      ok: /hydrogen/i.test(a) && /\b1\b/.test(a) && /(氦|helium|He)/i.test(a),
      detail: `URL提及Hydrogen=${/hydrogen/i.test(a)} ${a.slice(0, 100).replace(/\n/g, ' ')}`,
    }),
  },
  {
    id: 'B3-structured-extract',
    message: '打开 https://en.wikipedia.org/wiki/Noble_gas ,把稀有气体按原子序数从小到大列成表(元素名/符号/原子序数),至少列出前 5 个。',
    groundTruth: (a) => {
      const hits = ['He', 'Ne', 'Ar', 'Kr', 'Xe'].filter((s) => a.includes(s)).length
      return { ok: hits >= 4, detail: `符号命中 ${hits}/5` }
    },
  },
  {
    id: 'B4-cross-compare',
    message: '结合刚才看过的三个页面:氦、氖、氩里,哪个在地球大气中含量最高?给出大致比例并说明来自哪个页面。',
    groundTruth: (a) => ({ ok: /(氩|argon|Ar)/i.test(a) && /0\.9|1%|0\.93/.test(a), detail: a.slice(0, 120).replace(/\n/g, ' ') }),
  },
  {
    id: 'B5-recall-earlier',
    message: '不要重新打开页面,凭本会话已看过的内容回答:氦的原子序数是多少?我们第一轮还聊了它页面第一段,大意是什么?',
    groundTruth: (a, h) => ({
      ok: /\b2\b/.test(a) && (h.lastTurnToolCalls ?? 0) <= 1,
      detail: `原子序数=${/\b2\b/.test(a)} 本轮工具=${h.lastTurnToolCalls}`,
    }),
  },
  {
    id: 'B5b-performance',
    // 吸收旧 browser-perf 核心:性能分析链路真实触发且有量化产出。
    message: '对当前页面做一次性能分析(trace):告诉我页面加载的关键耗时指标(如 LCP/加载时长),一两句结论即可。',
    groundTruth: (a, h) => ({
      ok: /\d/.test(a) && h.lastTurnToolCalls >= 1 && /(ms|毫秒|秒|LCP|load)/i.test(a),
      detail: `量化指标=${/(ms|毫秒|秒|LCP)/i.test(a)} 本轮工具=${h.lastTurnToolCalls}`,
    }),
  },
  {
    id: 'B6-research-note',
    message: '把这次稀有气体小调研总结成一份 noble-gases.md 笔记，保存到当前 Browser 工作区（不要申请或切换任意系统目录）：每种气体一行(名称/符号/原子序数/一个特性)，结尾写"数据来源:Wikipedia"。',
    groundTruth: () => {
      // produce_artifact 的合法 Browser 产物落在本会话 workspace/.velaros/artifacts；只验本会话精确文件，
      // 禁止用 home 全盘 grep 后取第一项（会把别的项目/历史会话误当本轮真值）。
      const file = join(
        process.cwd(),
        '.data',
        'storage',
        'chat',
        'sessions',
        SESSION,
        'workspace',
        '.velaros',
        'artifacts',
        'markdown',
        'noble-gases.md'
      )
      const c = existsSync(file) ? readFileSync(file, 'utf8') : ''
      const hits = ['He', 'Ne', 'Ar'].filter((s) => c.includes(s)).length
      return { ok: c.length > 120 && hits >= 3, detail: `${c.length}chars 符号=${hits}/3 @${existsSync(file) ? 'session-artifact' : '未找到'}` }
    },
  },
]

async function healthSnapshot(sessionId) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 1, full: true }).catch(() => null)
  return latestDebugToolSnapshot(r?.data ?? null)
}

async function health(sessionId, before) {
  const r = await command({ kind: 'get_debug', sessionId, limit: 1, full: true }).catch(() => null)
  const data = r?.data ?? {}
  const c = data.context ?? {}
  const snapshot = latestDebugToolSnapshot(data)
  const delta = diffDebugToolSnapshots(before, snapshot)
  return {
    percent: c.lastContextUsageEstimate?.percent,
    compactionGen: c.handoffSuggestion?.compactionGenerations,
    toolCalls: delta.firedTools.length,
    lastTurnToolCalls: delta.firedTools.length,
    toolErrors: delta.failures.length,
    failures: delta.failures,
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  console.info(`▶ 浏览器旅程 会话=${SESSION}\n  归档 → ${RUN_DIR}`)

  const records = []
  for (const round of Rounds) {
    const startedAt = Date.now()
    console.info(`\n── ${round.id} ──`)
    const transcriptMarker = await getAssistantTranscriptMarker(SESSION)
    const beforeHealth = await healthSnapshot(SESSION)
    const sent = await command({
      kind: 'send_task',
      sessionId: SESSION,
      browserSiteUrl: 'https://en.wikipedia.org',
      message: round.message,
    })
    if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)
    const wait = await waitIdle(SESSION, { timeoutMs: 1_200_000, autoApprove: true, afterAssistantMarker: transcriptMarker })
    const data = await waitForTranscript(
      SESSION,
      (t) => assistantTranscriptMarker(t) !== transcriptMarker && finalText(t ?? {}).trim().length > 0,
      { timeoutMs: 20_000 }
    )
    const answer = finalText(data ?? {})
    const durationMs = Date.now() - startedAt
    const h = await health(SESSION, beforeHealth)
    const gt = round.groundTruth(answer, h)
    records.push({ round: round.id, durationMs, timedOut: !!wait.timedOut, groundTruth: gt, health: h, answerHead: answer.slice(0, 150) })
    // app 健康守卫:连续空答=app 挂了(如被 codex 重启),中止而非整夜空跑。
    globalThis.EMPTY_STREAK = (h.toolCalls ?? 0) === 0 && gt.ok === false ? (globalThis.EMPTY_STREAK ?? 0) + 1 : 0
    if (globalThis.EMPTY_STREAK >= 3) throw new Error('连续3轮空答:app 疑似不健康,中止马拉松(避免空跑)。')
    console.info(`  ${gt.ok ? '✅' : '❌'} 地面真值 — ${gt.detail}`)
    console.info(`  ⏱ ${(durationMs / 1000).toFixed(0)}s · tools=${h.toolCalls}(err=${h.toolErrors}) · ctx=${h.percent}% · gen=${h.compactionGen}`)
    await writeFile(join(RUN_DIR, 'progress.json'), JSON.stringify({ sessionId: SESSION, records }, null, 2))
  }

  const failures = records.flatMap((record) => record.health.failures ?? [])

  const passed = records.filter((r) => r.groundTruth.ok).length
  await writeFile(join(RUN_DIR, 'report.json'), JSON.stringify({ sessionId: SESSION, passed, total: records.length, failures, records }, null, 2))
  console.info(`\n▶ 浏览器旅程完成:${passed}/${records.length} 轮通过 · 工具调用失败 ${failures.length}(门=0)· ${RUN_DIR}/report.json`)
  for (const f of failures.slice(0, 8)) console.info(`  ⚠ ${f.tool}: ${f.sample}`)
  if (failures.length > 0 || passed !== records.length) process.exitCode = 1
}

main().catch((e) => { console.error(e); process.exit(1) })
