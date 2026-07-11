#!/usr/bin/env bun
// agent-lab 运行入口：跑一批场景，全量归档到 runs/<runId>/，生成汇总报告。
//
// 用法：
//   bun tools/agent-lab/run.mjs                      # 跑 scenarios/ 下全部
//   bun tools/agent-lab/run.mjs project-fix-bug ...  # 只跑指定 id
//   bun tools/agent-lab/run.mjs --list               # 列出可用场景
//
// 前置：VelarOS app 正在运行（velar-hooks endpoint 文件存在）。
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runScenario } from './harness.mjs'
import { renderReport } from './report.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCENARIOS_DIR = join(HERE, 'scenarios')
const RUNS_DIR = join(HERE, 'runs')

// 稳定 runId：不依赖随机/时钟精度冲突，用秒级时间戳 + 短序。
function runId() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

async function loadScenarios() {
  const files = (await readdir(SCENARIOS_DIR)).filter((f) => f.endsWith('.mjs')).sort()
  const scenarios = []
  for (const file of files) {
    const mod = await import(join(SCENARIOS_DIR, file))
    const list = Array.isArray(mod.default) ? mod.default : [mod.default]
    for (const s of list) if (s?.id) scenarios.push(s)
  }
  return scenarios
}

async function main() {
  const args = process.argv.slice(2)
  const all = await loadScenarios()

  if (args.includes('--list')) {
    for (const s of all) console.info(`${s.id.padEnd(32)} [${s.space}]`)
    return
  }

  const filter = args.filter((a) => !a.startsWith('--'))
  const selected = filter.length ? all.filter((s) => filter.includes(s.id)) : all
  if (!selected.length) {
    console.error('没有匹配的场景。用 --list 查看可用场景。')
    process.exit(1)
  }

  const id = runId()
  const runDir = join(RUNS_DIR, id)
  await mkdir(runDir, { recursive: true })
  console.info(`▶ agent-lab run ${id} — ${selected.length} 个场景 → ${runDir}\n`)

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
  const report = renderReport(id, results)
  await writeFile(join(runDir, 'report.md'), report)

  const pass = results.filter((r) => r.status === 'pass').length
  console.info(`\n▶ 完成：${pass}/${results.length} 通过。报告：${join(runDir, 'report.md')}`)
  process.exit(pass === results.length ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
