#!/usr/bin/env bun
// 用途：零模型调用验证真实任务评测接线、显式复跑探针与清扫入口没有漂移。
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'

import { DesktopJourneyCatalog, DesktopSuites } from '../../dev/agent-lab/Catalog.ts'
import { DesktopExecutorIds } from '../../dev/agent-lab/Driver.ts'
import { prepareFixture } from '../../dev/agent-lab/Fixtures.ts'
import { DesktopRealTaskCatalog } from '../../dev/agent-lab/TaskCatalog.ts'
import { createDesktopVerifierRegistry } from '../../dev/agent-lab/Verifier.ts'
import { DesktopCorpusTaskCatalog } from '../../dev/agent-lab/corpus/index.ts'

const root = resolve(import.meta.dirname, '../..')
const fail = (message) => {
  throw new Error(`agent-lab contract: ${message}`)
}

if (DesktopJourneyCatalog.length !== 1) fail('only the infrastructure probe may remain in catalog')
if (Object.keys(DesktopSuites).join(',') !== 'probe') fail('synthetic product suites were restored')
if (DesktopExecutorIds.join(',') !== 'velar-internal,codex,claude-code') {
  fail('executor registry drifted')
}

const journey = parseJourneySpec(DesktopJourneyCatalog[0])
if (journey.id !== 'desktop-driver-probe' || journey.legs.length !== 1) {
  fail('driver probe identity or scope drifted')
}
if (journey.setup?.adapter !== 'desktop-fixture') fail('probe bypasses isolated fixture adapter')
if (
  !journey.setup.hygiene.includes('isolated-root') ||
  !journey.setup.hygiene.includes('no-credentials')
) {
  fail('probe lacks fixture hygiene declarations')
}
const verifierIds = journey.legs.flatMap((leg) => leg.criteria.map((criterion) => criterion.verifierId))
if (!verifierIds.includes('desktop-real-task-acceptance')) fail('probe bypasses real acceptance')
if (!verifierIds.includes('desktop-storage-integrity')) fail('probe bypasses storage integrity')

const registry = createDesktopVerifierRegistry()
if (!registry.get('desktop-real-task-acceptance')) fail('real-task verifier is not registered')
if (!registry.get('desktop-storage-integrity')) fail('storage integrity verifier is not registered')

const packageManifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
if (packageManifest.dependencies?.['@velaros-ai/agent-lab'] !== '^0.1.0') {
  fail('Desktop must consume the published Platform package boundary')
}

if (DesktopRealTaskCatalog.length < 3) fail('curated real-task coverage regressed')
const corpusCounts = { system: 0, project: 0, browser: 0 }
const surfaceCounts = { system: 0, project: 0, browser: 0 }
const taskIds = new Set()
const coverageCells = new Set()
for (const task of DesktopRealTaskCatalog) {
  if (taskIds.has(task.id)) fail(`duplicate real-task id: ${task.id}`)
  surfaceCounts[task.surface] += 1
  taskIds.add(task.id)
  const coverageCell = `${task.surface}\u0000${task.coverage.capability}\u0000${task.coverage.objective}`
  if (coverageCells.has(coverageCell)) fail(`${task.id} duplicates a coverage cell`)
  coverageCells.add(coverageCell)
  if (task.origin.kind !== 'curated' || task.origin.references.length === 0) {
    fail(`${task.id} lacks reviewed public-method provenance`)
  }
  if (task.workspace.adapter === 'desktop-directory-snapshot') {
    const sourcePath = task.workspace.parameters.sourcePath
    if (
      typeof sourcePath !== 'string' ||
      !sourcePath.startsWith(resolve(root, 'dev/agent-lab/tasks'))
    ) {
      fail(`${task.id} workspace escapes the owned task fixture root`)
    }
  } else {
    const expectedAdapter = `desktop-${task.surface}-corpus`
    if (
      task.workspace.adapter !== expectedAdapter ||
      task.workspace.parameters.taskId !== task.id
    ) {
      fail(`${task.id} bypasses its ${task.surface} corpus adapter`)
    }
    corpusCounts[task.surface] += 1
  }
  if (
    !task.acceptance.some(
      (contract) =>
        contract.gate && contract.kind !== 'answer' && contract.kind !== 'user-confirmation'
    )
  ) {
    fail(`${task.id} lacks an execution-based acceptance gate`)
  }
  if (task.acceptance.every((contract) => contract.kind === 'answer')) {
    fail(`${task.id} relies only on answer matching`)
  }
}
if (
  DesktopCorpusTaskCatalog.length !== 293 ||
  corpusCounts.system !== 100 ||
  corpusCounts.project !== 93 ||
  corpusCounts.browser !== 100 ||
  surfaceCounts.system !== 100 ||
  surfaceCounts.project !== 100 ||
  surfaceCounts.browser !== 100
) {
  fail(
    `real-task matrix must be 100 per surface; catalog=${DesktopCorpusTaskCatalog.length}, corpus=${JSON.stringify(corpusCounts)}, surfaces=${JSON.stringify(surfaceCounts)}`
  )
}

for (const argument of ['--help', '-h', 'help']) {
  const result = spawnSync(process.execPath, [resolve(root, 'dev/agent-lab/cli.ts'), argument], {
    encoding: 'utf8',
  })
  if (result.status !== 0 || !result.stdout.includes('VelarOS Desktop Agent Lab')) {
    fail(`CLI ${argument} contract failed: ${result.stderr || result.stdout}`)
  }
  for (const command of [
    'audit',
    'feedback',
    'promote',
    'run',
    'replay',
    'batch',
    'coverage',
    'probe',
    'clean',
  ]) {
    if (!result.stdout.includes(command)) fail(`CLI ${argument} no longer documents ${command}`)
  }
}

const cleanPreview = spawnSync(
  process.execPath,
  [resolve(root, 'dev/agent-lab/cli.ts'), 'clean'],
  {
    encoding: 'utf8',
    env: {
      ...process.env,
      VELAR_AGENT_LAB_WORKSPACES: join(tmpdir(), 'velaros-agent-lab-absent'),
    },
  }
)
if (cleanPreview.status !== 0 || !cleanPreview.stdout.includes('预览模式')) {
  fail(`CLI clean preview contract failed: ${cleanPreview.stderr || cleanPreview.stdout}`)
}

const fixtureRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-lab-contract-'))
process.env.VELAR_AGENT_LAB_WORKSPACES = fixtureRoot
try {
  await prepareFixture(
    {
      id: 'contract-driver-probe',
      executorId: 'velar-internal',
      externalId: 'contract-driver-probe',
      metadata: {
        workspaceRoot: join(fixtureRoot, 'driver-probe'),
        trialId: 'contract-driver-probe',
      },
    },
    journey.setup
  )
} finally {
  await rm(fixtureRoot, { recursive: true, force: true })
  delete process.env.VELAR_AGENT_LAB_WORKSPACES
}

process.stdout.write(
  `agent-lab contract: real workload audit + ${DesktopRealTaskCatalog.length} curated real tasks + 1 explicit infrastructure probe + ${DesktopExecutorIds.length} executors verified\n`
)
