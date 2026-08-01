#!/usr/bin/env bun
// 用途：列出、规划并运行 Desktop Agent Lab 连续旅程和跨执行体矩阵。
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { writeRunArchive } from '@velaros-ai/agent-lab/archive'
import type { JobSpec, RunArchive } from '@velaros-ai/agent-lab/protocol'
import { parseJobSpec } from '@velaros-ai/agent-lab/protocol'
import { createRunReportModel, renderReportHtml } from '@velaros-ai/agent-lab/report'
import { createMatrixJob, runJob, runJourney } from '@velaros-ai/agent-lab/runner'

import { DesktopJourneyCatalog, DesktopSuites } from './Catalog'
import {
  applyCleanup,
  describePlan,
  desktopAppRunning,
  planCleanup,
} from './Cleanup'
import { DesktopExecutorIds } from './Driver'
import { createAgentLabRuntime } from './Runtime'

interface Arguments {
  readonly command: string
  readonly flags: Readonly<Record<string, string | true>>
}

const GovernanceArms = [
  'A0-truncation',
  'A1-mechanical',
  'A2-distill-always',
  'A3-adaptive',
] as const

function parseArguments(argv: readonly string[]): Arguments {
  const [command = 'list', ...rest] = argv
  const flags: Record<string, string | true> = {}
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index]!
    if (!item.startsWith('--')) throw new Error(`Unexpected positional argument: ${item}`)
    const [name, inline] = item.slice(2).split('=', 2)
    const next = rest[index + 1]
    if (inline !== undefined) flags[name] = inline
    else if (next && !next.startsWith('--')) {
      flags[name] = next
      index += 1
    } else flags[name] = true
  }
  return { command, flags }
}

function stringFlag(arguments_: Arguments, name: string, fallback: string): string {
  const value = arguments_.flags[name]
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function integerFlag(arguments_: Arguments, name: string, fallback: number): number {
  const value = Number(stringFlag(arguments_, name, String(fallback)))
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} must be a positive integer`)
  return value
}

function listFlag(
  arguments_: Arguments,
  name: string,
  fallback: readonly string[]
): readonly string[] {
  const value = arguments_.flags[name]
  return typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : fallback
}

function createDesktopJob(arguments_: Arguments): JobSpec {
  const suiteId = stringFlag(arguments_, 'suite', 'quick')
  const journeyIds = DesktopSuites[suiteId as keyof typeof DesktopSuites]
  if (!journeyIds) throw new Error(`Unknown suite: ${suiteId}`)
  const executorIds = listFlag(arguments_, 'executors', ['velar-internal'])
  for (const executorId of executorIds) {
    if (!DesktopExecutorIds.includes(executorId as (typeof DesktopExecutorIds)[number])) {
      throw new Error(`Unknown executor: ${executorId}`)
    }
  }
  const arms = listFlag(arguments_, 'arms', suiteId === 'governance' ? GovernanceArms : [])
  for (const arm of arms) {
    if (!GovernanceArms.includes(arm as (typeof GovernanceArms)[number])) {
      throw new Error(`Unknown governance arm: ${arm}`)
    }
  }
  const concurrency = integerFlag(arguments_, 'concurrency', 1)
  if (arms.length > 1 && concurrency !== 1) {
    throw new Error(
      'Governance arms mutate one product-wide registry and therefore require --concurrency 1'
    )
  }
  const jobId = stringFlag(
    arguments_,
    'job-id',
    `desktop-${suiteId}-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`
  )
  const archiveDirectory = resolve(stringFlag(arguments_, 'output', `artifacts/agent-lab/${jobId}`))
  const selected = new Set(journeyIds)
  return parseJobSpec(
    createMatrixJob({
      id: jobId,
      suiteId,
      journeyIds: DesktopJourneyCatalog.filter((journey) => selected.has(journey.id)).map(
        (journey) => ({ id: journey.id, version: journey.version })
      ),
      executorIds,
      arms: arms.length > 0 ? arms : undefined,
      replicates: integerFlag(arguments_, 'replicates', 3),
      seed: integerFlag(arguments_, 'seed', 1),
      concurrency,
      archiveDirectory,
    })
  )
}

function list(): void {
  process.stdout.write('VelarOS Desktop Agent Lab\n\nSuites:\n')
  for (const [id, journeys] of Object.entries(DesktopSuites)) {
    process.stdout.write(`  ${id.padEnd(12)} ${journeys.length} journey(s)\n`)
  }
  process.stdout.write('\nJourneys:\n')
  for (const journey of DesktopJourneyCatalog) {
    process.stdout.write(
      `  ${journey.id}@${journey.version}  ${journey.legs.length} legs  ${journey.title}\n`
    )
  }
  process.stdout.write(`\nExecutors: ${DesktopExecutorIds.join(', ')}\n`)
}

async function execute(job: JobSpec): Promise<readonly RunArchive[]> {
  const runtime = await createAgentLabRuntime()
  await mkdir(job.archiveDirectory, { recursive: true })
  await writeFile(
    resolve(job.archiveDirectory, 'job.json'),
    `${JSON.stringify(job, null, 2)}\n`,
    'utf8'
  )
  const archives = await runJob(job, {
    resolveDriver: (trial) => runtime.resolveDriver(trial),
    runTrial: async (trial, driver) =>
      runJourney({
        jobId: job.id,
        suiteId: job.suiteId,
        trial,
        journey: await runtime.getJourney(trial),
        driver,
        detectors: runtime.detectors,
        verifiers: runtime.verifiers,
        workspaceRoot: runtime.workspaceRoot,
        sourceCommit: runtime.sourceCommit,
        consumerCommit: runtime.consumerCommit,
      }),
    onArchive: (archive) => writeRunArchive(job.archiveDirectory, archive).then(() => undefined),
  })
  await writeFile(
    resolve(job.archiveDirectory, 'report.html'),
    renderReportHtml(archives.map(createRunReportModel), { generatedAt: Date.now() }),
    'utf8'
  )
  return archives
}

async function clean(arguments_: Arguments): Promise<void> {
  const targetIds = new Set(listFlag(arguments_, 'ids', []))
  const plan = await planCleanup(targetIds)
  process.stdout.write(describePlan(plan))
  if (!arguments_.flags.apply) {
    process.stdout.write('\n预览模式。真删：先停 app，再 bun run agent-lab clean --apply\n')
    return
  }
  // 注册表的权威副本在运行中的主进程内存里，边跑边改会被原样覆写回去。
  if (await desktopAppRunning()) {
    throw new Error('app 正在运行。清扫直接改注册表文件，必须先停 app。')
  }
  const result = await applyCleanup(plan)
  process.stdout.write(
    `已清：${result.removedFolders} 个 folder、${result.removedSessions} 个会话目录、${result.removedFixtures} 个夹具工作区。${
      result.registryBackupPath ? `注册表备份：${result.registryBackupPath}` : '注册表未改动。'
    }\n`
  )
}

function help(): void {
  process.stdout.write(
    'VelarOS Desktop Agent Lab\n\nCommands:\n  list\n  plan  [--suite quick] [--executors velar-internal,codex,claude-code] [--replicates 3] [--arms A0-truncation,...]\n  run   [same flags] [--output DIR] [--concurrency 1]\n  clean [--apply] [--ids a,b]   清扫练习场留下的会话垃圾（--apply 需先停 app）\n'
  )
}

async function main(): Promise<void> {
  const arguments_ = parseArguments(process.argv.slice(2))
  if (arguments_.command === 'list') return list()
  if (
    arguments_.command === 'help' ||
    arguments_.command === '--help' ||
    arguments_.command === '-h' ||
    arguments_.flags.help
  )
    return help()
  if (arguments_.command === 'clean') return clean(arguments_)
  if (arguments_.command !== 'plan' && arguments_.command !== 'run') {
    throw new Error(`Unknown command: ${arguments_.command}`)
  }
  const job = createDesktopJob(arguments_)
  if (arguments_.command === 'plan') {
    process.stdout.write(`${JSON.stringify(job, null, 2)}\n`)
    return
  }
  const archives = await execute(job)
  const attrition = archives.reduce((sum, archive) => sum + archive.drops.length, 0)
  process.stdout.write(
    `${JSON.stringify({ runs: archives.length, attrition, archiveDirectory: job.archiveDirectory, report: resolve(job.archiveDirectory, 'report.html') }, null, 2)}\n`
  )
}

await main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
