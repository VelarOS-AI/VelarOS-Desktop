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
// 前置:VelarOS app 正在运行(bun run dev),hook 桥可达。
// 产物:每个电池自带 runs/ 归档与报告。
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ensureBridgeAlive } from './client.mjs'
import { FullSet, QuickSet, Suites } from './suites.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

function printUsage() {
  console.info('agent-lab benchmark 练习场\n')
  console.info('套件(bun tools/agent-lab/run.mjs <套件名...>):')
  for (const [name, suite] of Object.entries(Suites)) {
    console.info(`  ${name.padEnd(12)} ${suite.label.padEnd(10)} ~${String(suite.minutes).padStart(3)}min  ${suite.desc}`)
  }
  console.info('\n组合:')
  console.info(`  quick        PR 级快速信心集(${QuickSet.join('+')})`)
  console.info('  full         全量跑分(全部套件,约 3.5 小时)')
  console.info('\n单电池直跑:bun tools/agent-lab/batteries/<名字>.mjs(部分支持 --only 分阶段)。')
  console.info('前置:app 正在运行(bun run dev)。会话垃圾清理:bun tools/agent-lab/clean.mjs(需 app 停机)。')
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
  for (const entry of suite.entries ?? []) {
    ok = (await runBattery(entry)) && ok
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
