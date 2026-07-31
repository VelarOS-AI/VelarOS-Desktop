#!/usr/bin/env bun
// agent-lab benchmark 练习场统一入口。
//
// 用法:
//   bun tools/agent-lab/run.mjs                       # 列出全部套件与用法
//   bun tools/agent-lab/run.mjs friction              # 跑一个套件(可多个,空格分隔)
//   bun tools/agent-lab/run.mjs quick                 # PR 级快速信心集(=friction 三旅程)
//   bun tools/agent-lab/run.mjs full                  # 全量跑分(约 3.5 小时)
//
// 形态铁律(2026-07-17 用户裁定):套件全部是「同一会话持续推进一个任务」的连续旅程电池,
// 散装单测/逐案例开会话的探针层已退役;韧性、模式、派发等断言编排在旅程轮次里。
//
// 运行期看门狗(v2):跑的过程里每 30s 对会话喂一次探测器,打转/掐断类命中即 abort 本轮
// (`watchdog.mjs`)。`--no-abort` 只记账不掐断(诊断打转过程时用),`--no-watchdog` 整个关掉;
// 两个开关都会透给 spawn 出去的电池子进程。
//
// 前置:VelarOS app 正在运行(bun run dev),hook 桥可达。
// 产物:每个电池自带 runs/ 归档与报告(`{manifest, rounds}`,manifest 含两个代码 SHA)。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ensureBridgeAlive } from './client.mjs'
import { inspectSession, printInspection } from './inspect.mjs'
import { readRunReport, runReportView, stampRunManifest } from './manifest.mjs'
import { assertSelfContainedHtml, loadRunModels, renderReportHtml } from './report.mjs'
import { diffRuns, loadBaseline, loadHistory, recordRun } from './scoreboard.mjs'
import { FullSet, QuickSet, Suites } from './suites.mjs'
import { watchdogEnvFromArgv } from './watchdog.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** 找电池刚写出的归档目录(batteries/runs 与 runs 两处,取 startedAt 之后最新的一个)。 */
function findFreshRunDir(startedAt) {
  const candidates = []
  for (const root of [join(HERE, 'batteries', 'runs'), join(HERE, 'runs')]) {
    if (!existsSync(root)) continue
    for (const dir of readdirSync(root)) {
      const full = join(root, dir)
      try {
        const stat = statSync(full)
        if (stat.isDirectory() && stat.mtimeMs >= startedAt - 2_000) candidates.push({ full, mtime: stat.mtimeMs })
      } catch {
        /* 忽略读不到的目录 */
      }
    }
  }
  candidates.sort((a, b) => b.mtime - a.mtime)
  return candidates[0]?.full ?? null
}

/**
 * 电池收尾体检:电池自身断言只覆盖"想到的问题";这里对同一会话补跑全量异常扫描
 * (卡死块/孤儿工具/截断/协议泄漏/治理异常…),把"没想到的问题"也纳入门判据,
 * 并把归一化成绩落进评分卡(与上次/基线自动对比)。
 *
 * 归档读一律走 `runReportView`:新形状 `{manifest, rounds}` 与历史两种旧形状同时能读,
 * 历史归档**不迁移**(那是当时的事实)。
 */
async function inspectAndScore(batteryFile, startedAt, batteryOk, suiteName) {
  const runDir = findFreshRunDir(startedAt)
  const view = runReportView(runDir ? readRunReport(runDir) : null)
  // 治理电池按**实验臂**分账本:同一个脚本跑四条臂,合成一行会让"vs 上次"拿 A0 的成绩
  // 去报 A3 的退化——跨臂差异是实验结果,不是回归。
  const arm = view.governance?.arm
  const battery = arm ? `${basename(batteryFile, '.mjs')}[${arm}]` : basename(batteryFile, '.mjs')
  const sessionId = view.sessionId
  // 只有调度方知道的两件事(套件名、电池退出码)事后补进 manifest;旧形状归档静默跳过。
  if (runDir) {
    stampRunManifest(runDir, {
      suiteId: suiteName ?? null,
      // 看门狗掐断是更具体的事实,别被"电池退出码非零"这层粗结论盖掉。
      exitReason:
        view.manifest?.exitReason === 'watchdog-abort' ? 'watchdog-abort' : batteryOk ? 'completed' : 'failed',
    })
  }
  if (!sessionId) {
    console.info(`  (未找到本次运行的 sessionId,跳过体检:${runDir ?? '无归档目录'})`)
    return { battery, ok: batteryOk, inspection: null, runDir }
  }

  const inspection = await inspectSession(sessionId, { live: true }).catch((error) => {
    console.info(`  (体检失败:${error.message})`)
    return null
  })
  if (inspection) printInspection(inspection, { maxLines: 12 })
  // 体检结论写回归档:此前它只进 stdout 与评分卡账本,于是**归档自己答不出「这次体检出了什么」**,
  // 单页报告只能按 sessionId 去账本回捞(老 run 因此永远缺这一块)。写回后归档自足。
  if (runDir && inspection) {
    stampRunManifest(runDir, {
      inspection: { summary: inspection.summary, metrics: inspection.metrics, problems: inspection.problems },
    })
  }

  const records = view.rounds ?? []
  const entry = recordRun({
    battery,
    sessionId,
    passedRounds: view.passed ?? records.filter((r) => r?.groundTruth?.ok).length,
    totalRounds: view.total ?? (records.length || null),
    durationMs: records.reduce((sum, r) => sum + (r?.durationMs ?? 0), 0) || Date.now() - startedAt,
    toolCalls: inspection?.metrics?.toolCalls ?? null,
    toolFailures: inspection?.metrics?.toolFailures ?? view.raw?.failures?.length ?? null,
    problemFails: inspection?.summary?.bySeverity?.fail ?? 0,
    problemWarns: inspection?.summary?.bySeverity?.warn ?? 0,
    problemsByDetector: inspection?.summary?.byDetector ?? {},
    totalTokens: inspection?.metrics?.totalTokens ?? null,
    costUsd: inspection?.metrics?.costUsd ?? null,
    ctxPercent: inspection?.metrics?.ctxPercent ?? null,
    // 治理指标由电池自己算好放进 report（epoch 账、针保持率、fault 率、蒸馏接受率、缓存命中）：
    // 这些量的权威源是 hook 的治理接口与迁移事件 JSONL，落盘会话态里没有，inspect 也看不到。
    governance: view.governance ?? null,
    harness: view.manifest?.harness ?? null,
    engine: view.manifest?.engine ?? null,
    space: view.manifest?.space ?? null,
    exitReason: view.manifest?.exitReason ?? null,
  })

  const history = loadHistory(battery)
  const previous = history.length >= 2 ? history[history.length - 2] : null
  for (const d of diffRuns(entry, previous)) console.info(`  ↳ vs 上次: ${d.text}`)
  for (const d of diffRuns(entry, loadBaseline()[battery])) console.info(`  ↳ vs 基线: ${d.text}`)

  const inspectionOk = (inspection?.summary?.bySeverity?.fail ?? 0) === 0
  const aborts = view.manifest?.watchdog?.aborts ?? []
  for (const abort of aborts) {
    console.info(`  ↳ 看门狗${abort.enforced ? '掐断' : '命中(未掐断)'}: [${abort.detector}] ${abort.reason}`)
  }
  return { battery, ok: batteryOk && inspectionOk, inspection, aborts, runDir }
}

/**
 * 收尾出一页自包含 HTML(`report.mjs`)。best-effort:渲染失败只打一行,不许把一次真机跑分
 * 判失败——报告是**读结论的方便**,不是门。
 */
function renderRunReport(runDirs) {
  if (runDirs.length === 0) return
  try {
    const models = loadRunModels(runDirs)
    if (models.length === 0) return
    const html = renderReportHtml(models, { generatedAt: Date.now() })
    assertSelfContainedHtml(html)
    const out = join(HERE, 'runs', `report-${Date.now()}.html`)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, html)
    console.info(`  单页报告(自包含,双击可开):${out}`)
  } catch (error) {
    console.info(`  (报告渲染跳过:${error.message})`)
  }
}

function printUsage() {
  console.info('agent-lab benchmark 练习场\n')
  console.info('套件(bun tools/agent-lab/run.mjs <套件名...>):')
  for (const [name, suite] of Object.entries(Suites)) {
    console.info(`  ${name.padEnd(12)} ${suite.label.padEnd(10)} ~${String(suite.minutes).padStart(3)}min  ${suite.desc}`)
  }
  console.info('\n组合:')
  console.info(`  quick        PR 级快速信心集(${QuickSet.join('+')})`)
  console.info('  full         全量跑分(全部套件,约 3.5-4 小时)')
  console.info('\n配套(每块电池跑完自动执行,也可单独用):')
  console.info('  bun tools/agent-lab/inspect.mjs --all-sessions     离线横扫全部会话落盘态(不需要 app,真实使用过的会话也扫)')
  console.info('  bun tools/agent-lab/inspect.mjs --session <id>     单会话全量体检(内核轮次+落盘态)')
  console.info('  bun tools/agent-lab/scoreboard.mjs                 各电池成绩趋势与回归对比;--snapshot-baseline 定格基线')
  console.info('\n运行期看门狗(每 30s 喂一次探测器,打转即掐断本轮):')
  console.info('  --no-abort                只记账不掐断(诊断"为什么会打转"时要看完整过程)')
  console.info('  --no-watchdog             整个关掉实时探测')
  console.info('  --watchdog-interval-ms N  采样间隔(默认 30000)')
  console.info('  --abort-on=a,b            把默认只记账的探测器(如 tool-failure)升成掐断触发器')
  console.info('\n单电池直跑:bun tools/agent-lab/batteries/<名字>.mjs(部分支持 --only 分阶段;看门狗开关同样认)。')
  console.info('前置:app 正在运行(bun run dev)。会话垃圾清理:bun tools/agent-lab/clean.mjs(需 app 停机)。')
}

/**
 * 电池是独立子进程,所以看门狗开关与套件名走**环境变量**透下去(电池也支持直跑,那条路读自己的
 * argv)——两条路解析同一个 `resolveWatchdogConfig`,不会出现"这里关了那里还在掐"。
 */
function runBattery(file, suiteName) {
  return new Promise((resolve) => {
    console.info(`\n━━ 电池 ${file} ━━`)
    const child = spawn('bun', [join(HERE, file)], {
      stdio: 'inherit',
      env: { ...process.env, VELAR_LAB_SUITE: suiteName, ...watchdogEnvFromArgv() },
    })
    child.on('exit', (code) => resolve(code === 0))
  })
}

async function runSuite(name, batteryOutcomes) {
  const suite = Suites[name]
  console.info(`\n════ 套件 ${name}(${suite.label},预计 ~${suite.minutes}min)════`)
  let ok = true
  for (const entry of suite.entries ?? []) {
    const startedAt = Date.now()
    const batteryOk = await runBattery(entry, name)
    const outcome = await inspectAndScore(entry, startedAt, batteryOk, name)
    batteryOutcomes.push(outcome)
    ok = outcome.ok && ok
  }
  return ok
}

async function main() {
  const args = process.argv.slice(2)
  if (!args.length || args.includes('--help')) {
    printUsage()
    return
  }

  let names = args.filter((a) => !a.startsWith('--'))
  if (names.includes('quick')) names = [...new Set([...names.filter((n) => n !== 'quick'), ...QuickSet])]
  if (names.includes('full')) names = FullSet

  const unknown = names.filter((n) => !Suites[n])
  if (unknown.length) {
    console.error(`未知套件:${unknown.join(', ')}\n`)
    printUsage()
    process.exit(1)
  }

  await ensureBridgeAlive({ autoHeal: true })
  const outcome = {}
  const batteryOutcomes = []
  for (const name of names) outcome[name] = await runSuite(name, batteryOutcomes)

  console.info('\n════ 跑分总结 ════')
  for (const [name, ok] of Object.entries(outcome)) {
    console.info(`  ${ok ? '✅' : '❌'} ${name}(${Suites[name].label})`)
  }
  const problemTotal = batteryOutcomes.reduce(
    (sum, b) => sum + (b.inspection?.summary?.bySeverity?.fail ?? 0) + (b.inspection?.summary?.bySeverity?.warn ?? 0),
    0
  )
  const abortTotal = batteryOutcomes.reduce((sum, b) => sum + (b.aborts?.length ?? 0), 0)
  console.info(`  体检问题合计 ${problemTotal} 项(明细见上;趋势:bun tools/agent-lab/scoreboard.mjs)`)
  if (abortTotal) console.info(`  看门狗命中 ${abortTotal} 次(打转被掐断的轮次:report.json 的 manifest.watchdog)`)
  renderRunReport(batteryOutcomes.map((outcome) => outcome.runDir).filter(Boolean))
  process.exit(Object.values(outcome).every(Boolean) ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
