#!/usr/bin/env bun
// agent-lab benchmark 练习场统一入口。
//
// 用法:
//   bun tools/agent-lab/run.mjs                       # 列出全部套件与用法
//   bun tools/agent-lab/run.mjs friction              # 跑一个套件(可多个,空格分隔)
//   bun tools/agent-lab/run.mjs quick                 # PR 级快速信心集(friction+resilience)
//   bun tools/agent-lab/run.mjs full                  # 全量跑分(约 4 小时)
//   bun tools/agent-lab/run.mjs scenario <id...>      # 只跑指定场景(scenarios/ 下的 id)
//   bun tools/agent-lab/run.mjs scenario --list       # 列出全部场景
//
// 前置:VelarOS app 正在运行(bun run dev),hook 桥可达。
// 产物:runs/<runId>/ 下逐场景归档 + report.md;电池自带各自的 runs 目录与报告。
import { spawn } from 'node:child_process'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ensureBridgeAlive } from './client.mjs'
import { runScenario } from './harness.mjs'
import { renderReport } from './report.mjs'
import { FullSet, QuickSet, Suites } from './suites.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCENARIOS_DIR = join(HERE, 'scenarios')
const RUNS_DIR = join(HERE, 'runs')

function runId() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

async function loadScenarios() {
  const files = (await readdir(SCENARIOS_DIR)).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort()
  const scenarios = []
  for (const file of files) {
    const mod = await import(join(SCENARIOS_DIR, file))
    const list = Array.isArray(mod.default) ? mod.default : [mod.default]
    for (const s of list) if (s?.id) scenarios.push(s)
  }
  return scenarios
}

function printUsage() {
  console.info('agent-lab benchmark 练习场\n')
  console.info('套件(bun tools/agent-lab/run.mjs <套件名...>):')
  for (const [name, suite] of Object.entries(Suites)) {
    console.info(`  ${name.padEnd(12)} ${suite.label.padEnd(10)} ~${String(suite.minutes).padStart(3)}min  ${suite.desc}`)
  }
  console.info('\n组合:')
  console.info(`  quick        PR 级快速信心集(${QuickSet.join('+')})`)
  console.info('  full         全量跑分(全部套件,约 4 小时)')
  console.info('\n单场景:')
  console.info('  scenario --list            列出全部场景')
  console.info('  scenario <id...>           只跑指定场景')
  console.info('\n前置:app 正在运行(bun run dev)。会话垃圾清理:bun tools/agent-lab/clean.mjs(需 app 停机)。')
}

async function runScenarioSet(ids, label) {
  const all = await loadScenarios()
  const selected = ids.length ? all.filter((s) => ids.includes(s.id)) : all
  if (!selected.length) {
    console.error('没有匹配的场景。用 scenario --list 查看。')
    process.exit(1)
  }

  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  console.info(`▶ ${label} — ${selected.length} 个场景 → ${runDir}\n`)

  const results = []
  for (const scenario of selected) {
    process.stdout.write(`  · ${scenario.id} … `)
    const result = await runScenario(scenario, runDir)
    const failed = (result.assertions ?? []).filter((a) => !a.ok)
    const mark = result.status === 'pass' ? '✅' : result.status === 'error' ? '💥' : '❌'
    console.info(`${mark} ${result.status} (${Math.round(result.durationMs / 1000)}s)`)
    for (const f of failed) console.info(`      ✗ ${f.name}${f.detail ? ` — ${f.detail}` : ''}`)
    if (result.error) console.info(`      💥 ${result.error.split('\n')[0]}`)
    results.push(result)
  }

  await writeFile(join(runDir, 'summary.json'), JSON.stringify({ runId: id, results }, null, 2))
  await writeFile(join(runDir, 'report.md'), renderReport(id, results))
  const pass = results.filter((r) => r.status === 'pass').length
  console.info(`\n▶ ${label} 完成:${pass}/${results.length} 通过。报告:${join(runDir, 'report.md')}`)
  return pass === results.length
}

function runBattery(file) {
  return new Promise((resolve) => {
    console.info(`\n━━ 电池 ${file} ━━`)
    const child = spawn('bun', [join(HERE, file)], { stdio: 'inherit' })
    child.on('exit', (code) => resolve(code === 0))
  })
}

async function runSuite(name) {
  const suite = Suites[name]
  console.info(`\n════ 套件 ${name}(${suite.label},预计 ~${suite.minutes}min)════`)
  let ok = true

  if (suite.kind === 'scenarios' || suite.kind === 'mixed') {
    const all = await loadScenarios()
    const prefixes = suite.prefixes ?? []
    const ids = all
      .filter((s) => (prefixes.length ? prefixes.some((p) => s.id.startsWith(p)) : true))
      .map((s) => s.id)
    if (ids.length) ok = (await runScenarioSet(ids, `套件 ${name}/场景`)) && ok
  }
  if (suite.kind === 'batteries' || suite.kind === 'mixed') {
    for (const entry of suite.entries ?? []) {
      ok = (await runBattery(entry)) && ok
    }
  }
  return ok
}

async function main() {
  const args = process.argv.slice(2)
  if (!args.length || args.includes('--help')) {
    printUsage()
    return
  }

  if (args[0] === 'scenario') {
    const rest = args.slice(1)
    if (rest.includes('--list')) {
      for (const s of await loadScenarios()) console.info(`${s.id.padEnd(36)} [${s.space}]`)
      return
    }
    await ensureBridgeAlive({ autoHeal: true })
    const ok = await runScenarioSet(rest.filter((a) => !a.startsWith('--')), 'agent-lab scenario')
    process.exit(ok ? 0 : 1)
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
  for (const name of names) outcome[name] = await runSuite(name)

  console.info('\n════ 跑分总结 ════')
  for (const [name, ok] of Object.entries(outcome)) {
    console.info(`  ${ok ? '✅' : '❌'} ${name}(${Suites[name].label})`)
  }
  process.exit(Object.values(outcome).every(Boolean) ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
