#!/usr/bin/env bun
// agent-lab 全量异常扫描器(benchmark 的"未知问题"层,单源)。
//
// 电池的地面真值只能断言「我们想到的问题」;历史上真正漏到用户手里的 bug(卡死的流式块、
// 孤儿工具调用、协议泄漏成纯文本、截断静默放行、占位文案落盘、后台会话丢答案)全都不在
// 脚本化断言里。本扫描器把这些 bug 类沉淀为**探测器目录**:对落盘会话态与内核轮次做
// 不变量扫描,让没被预料到的问题也能在我们自己跑分时浮出来,而不是等用户踩到。
//
// 探测器本体住 `detectors.mjs`(纯函数,两种喂法共用:本文件的离线归档面 +
// `watchdog.mjs` 的运行期增量面)。本文件只做「读磁盘/发 hook 请求 → 喂探测器 → 汇总打印」。
//
// 三种输入面(探测器纯函数,同一份产物→同一份结论):
//   磁盘面  inspectSessionDisk(sessionDir)      离线,不需要 app —— manifest + 消息分片
//   内核面  inspectDebugTurns(debugData)        get_debug full 的 providerTurns
//   注册表  inspectStorageRegistry(storageRoot) folders.json ↔ 会话目录一致性
//
// CLI:
//   bun tools/agent-lab/inspect.mjs --session <id>       # 在线(app 跑着):内核+磁盘
//   bun tools/agent-lab/inspect.mjs --all-sessions       # 离线横扫 .data 全部会话(含真实使用过的)
//   bun tools/agent-lab/inspect.mjs --run <runDir>       # 对电池归档补扫(读 report 的 sessionId)
//   附加: --json 机器可读 · --gate 有 fail 级问题时退出码 1 · --storage <chat目录>
//
// 严重级:fail=用户可感知的真问题(门判据) · warn=可疑需人看 · info=观察项。
// 新 bug 类修复后,把它的"落盘指纹"加成探测器——`detectors.mjs` 是 bug 类的免疫记忆。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  DefaultLoopThresholds,
  detectKernelProblems,
  DetectorCatalog,
  detectRuntimeProblems,
  detectTranscriptProblems,
  normalizeArchiveMessages,
  readSessionMessages,
  summarizeProblems,
} from './detectors.mjs'

// 探测器纯函数与形状归一化都在 detectors.mjs;这里转出去,历史 import 路径不变。
export { DefaultLoopThresholds,DetectorCatalog, readSessionMessages, summarizeProblems }

// ─── 基础 ────────────────────────────────────────────────────────────────────

const REPO_ROOT = resolve(new URL('../..', import.meta.url).pathname)
export const DefaultStorageRoot = join(REPO_ROOT, '.data', 'storage', 'chat')

const problem = (detector, severity, summary, evidence = {}) => ({
  detector,
  severity,
  summary,
  evidence,
})

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

// ─── 磁盘面 ───────────────────────────────────────────────────────────────────

/** 磁盘面:对单个会话目录做全量不变量扫描(离线,不需要 app)。 */
export function inspectSessionDisk(sessionDir) {
  const problems = []
  // 只有 workspace/browser 分区、从没有聊天存档的成员目录是预期形态,不算问题;
  // archive 里只有 payloads 没有 manifest 的(如桌宠临时会话)同样按无存档处理。
  const manifestPath = join(sessionDir, 'archive', 'manifest.json')
  if (!existsSync(manifestPath)) return { problems, metrics: {}, noArchive: true }

  const manifest = readJson(manifestPath)
  if (!manifest?.session) return { problems: [problem('manifest-unreadable', 'warn', 'manifest.json 存在但不可读或无 session', { sessionDir })], metrics: {} }
  const session = manifest.session
  const messages = readSessionMessages(sessionDir)
  const transcriptView = detectTranscriptProblems(normalizeArchiveMessages(messages), { phase: 'archive' })
  problems.push(...transcriptView.problems)
  const runtimeView = detectRuntimeProblems(session.runtime ?? {}, { phase: 'archive' })
  problems.push(...runtimeView.problems)

  const telemetry = session.runtime?.usageTelemetry ?? []
  const metrics = {
    messages: messages.length,
    toolBlocks: transcriptView.metrics.toolBlocks,
    ctxPercent: session.runtime?.lastContextUsageEstimate?.percent ?? null,
    totalTokens: telemetry.reduce((sum, t) => sum + (t.totalTokens ?? 0), 0),
    costUsd: Number(telemetry.reduce((sum, t) => sum + (t.costUsd ?? 0), 0).toFixed(4)),
    finishHistogram: runtimeView.metrics.finishHistogram,
  }
  return { problems, metrics, sessionId: manifest.sessionId ?? session.id }
}

/** 注册表面:folders.json ↔ 会话目录一致性(孤儿目录/悬空注册项)。 */
export function inspectStorageRegistry(storageRoot = DefaultStorageRoot) {
  const problems = []
  const registry = readJson(join(storageRoot, 'folders.json'))
  const sessionsDir = join(storageRoot, 'sessions')
  const dirs = existsSync(sessionsDir) ? readdirSync(sessionsDir).filter((d) => !d.startsWith('.')) : []
  const dirSet = new Set(dirs)
  const registered = new Set()
  for (const folder of registry?.folders ?? []) {
    if (folder?.id) registered.add(folder.id)
    for (const sid of folder?.memberSessionIds ?? []) {
      registered.add(sid)
      if (!dirSet.has(sid)) {
        problems.push(problem('dangling-registry-member', 'warn', `注册成员无会话目录: ${sid}`, { folderId: folder.id }))
      }
    }
  }
  // 孤儿目录只对"像会话 id"的目录报(placeholder/探针单例是预期形态)。
  for (const dir of dirs) {
    if (dir.startsWith('placeholder-session-') || dir === 'bridge-probe') continue
    if (!registered.has(dir)) problems.push(problem('orphan-session-dir', 'info', `会话目录不在注册表: ${dir}`, {}))
  }
  return { problems, metrics: { folders: registry?.folders?.length ?? 0, sessionDirs: dirs.length } }
}

// ─── 内核面 ───────────────────────────────────────────────────────────────────

/**
 * 内核面:对 get_debug(full) 的轮次做失败/空转/密度扫描(探测器本体在 detectors.mjs)。
 * 返回值多带一个 `signals`(掐断决策用的结构化计数);`problems`/`metrics` 与历史逐字一致。
 */
export function inspectDebugTurns(debugData) {
  return detectKernelProblems(debugData, { thresholds: DefaultLoopThresholds, phase: 'archive' })
}

// ─── 汇总入口 ────────────────────────────────────────────────────────────────

/**
 * 对一个会话做全面体检:磁盘面必扫;app 在线时补内核面(get_debug full)。
 * 电池收尾与 run.mjs 用这一个入口,保证门判据单源。
 */
export async function inspectSession(sessionId, { storageRoot = DefaultStorageRoot, live = true } = {}) {
  const problems = []
  const metrics = {}
  const sessionDir = join(storageRoot, 'sessions', sessionId)
  if (existsSync(sessionDir)) {
    const disk = inspectSessionDisk(sessionDir)
    problems.push(...disk.problems)
    Object.assign(metrics, disk.metrics)
  } else {
    problems.push(problem('session-dir-missing', 'warn', `会话目录不存在: ${sessionId}(答案没落盘?)`, {}))
  }
  if (live) {
    const { command } = await import('./client.mjs')
    const res = await command({ kind: 'get_debug', sessionId, limit: 200, full: true }).catch(() => null)
    if (res?.data) {
      const kernel = inspectDebugTurns(res.data)
      problems.push(...kernel.problems)
      Object.assign(metrics, kernel.metrics)
    } else {
      problems.push(problem('debug-unavailable', 'info', 'get_debug 不可用(app 未运行或会话无轮次),仅磁盘面结论', {}))
    }
  }
  return { sessionId, problems, metrics, summary: summarizeProblems(problems) }
}

export function printInspection(result, { maxLines = 20 } = {}) {
  const { bySeverity } = result.summary
  const badge = bySeverity.fail > 0 ? '❌' : bySeverity.warn > 0 ? '⚠️' : '✅'
  console.info(`${badge} inspect ${result.sessionId ?? ''} — fail=${bySeverity.fail} warn=${bySeverity.warn} info=${bySeverity.info}`)
  for (const p of result.problems.slice(0, maxLines)) {
    const mark = p.severity === 'fail' ? '✖' : p.severity === 'warn' ? '⚠' : '·'
    console.info(`  ${mark} [${p.detector}] ${p.summary}`)
  }
  if (result.problems.length > maxLines) console.info(`  …(+${result.problems.length - maxLines} 项,--json 看全量)`)
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function cliMain() {
  const args = process.argv.slice(2)
  const flag = (name) => {
    const i = args.indexOf(name)
    return i >= 0 ? (args[i + 1]?.startsWith('--') ? true : (args[i + 1] ?? true)) : null
  }
  const storageRoot = typeof flag('--storage') === 'string' ? flag('--storage') : DefaultStorageRoot
  const asJson = args.includes('--json')
  const gate = args.includes('--gate')
  const results = []

  if (args.includes('--all-sessions')) {
    const sessionsDir = join(storageRoot, 'sessions')
    const dirs = existsSync(sessionsDir)
      ? readdirSync(sessionsDir).filter((d) => !d.startsWith('.') && !d.startsWith('placeholder-session-') && d !== 'bridge-probe')
      : []
    console.info(`▶ 离线横扫 ${dirs.length} 个会话(${sessionsDir})`)
    for (const dir of dirs) {
      const result = await inspectSession(dir, { storageRoot, live: false })
      if (result.problems.length) results.push(result)
    }
    const registry = inspectStorageRegistry(storageRoot)
    if (registry.problems.length) {
      results.push({ sessionId: '(registry)', problems: registry.problems, metrics: registry.metrics, summary: summarizeProblems(registry.problems) })
    }
    if (asJson) {
      console.info(JSON.stringify(results, null, 2))
    } else {
      if (!results.length) console.info('✅ 全部会话干净,无异常')
      for (const r of results) printInspection(r, { maxLines: 8 })
    }
  } else if (typeof flag('--session') === 'string') {
    const result = await inspectSession(flag('--session'), { storageRoot, live: !args.includes('--offline') })
    results.push(result)
    if (asJson) console.info(JSON.stringify(result, null, 2))
    else printInspection(result, { maxLines: 40 })
  } else if (typeof flag('--run') === 'string') {
    const { readRunReport, runReportView } = await import('./manifest.mjs')
    const sessionId = runReportView(readRunReport(flag('--run'))).sessionId
    if (!sessionId) {
      console.error(`--run 目录里找不到 sessionId(report.json/progress.json)`)
      process.exit(1)
    }
    const result = await inspectSession(sessionId, { storageRoot, live: !args.includes('--offline') })
    results.push(result)
    if (asJson) console.info(JSON.stringify(result, null, 2))
    else printInspection(result, { maxLines: 40 })
  } else {
    console.info('用法: inspect.mjs --session <id> | --all-sessions | --run <dir>  [--offline] [--json] [--gate] [--storage <chat目录>]')
    return
  }

  if (gate && results.some((r) => r.summary.bySeverity.fail > 0)) process.exit(1)
}

if (import.meta.main) {
  cliMain().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
