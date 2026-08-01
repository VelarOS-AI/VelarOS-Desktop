#!/usr/bin/env bun
// 用途：机械验证 Desktop Agent Lab 目录、套件、执行体、判据和连续旅程契约没有退化成散装脚本。
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'

import { DesktopJourneyCatalog, DesktopSuites } from '../../dev/agent-lab/Catalog.ts'
import { DesktopExecutorIds } from '../../dev/agent-lab/Driver.ts'
import { prepareFixture } from '../../dev/agent-lab/Fixtures.ts'
import { createDesktopVerifierRegistry } from '../../dev/agent-lab/Verifier.ts'

const root = resolve(import.meta.dirname, '../..')
const fail = (message) => {
  throw new Error(`agent-lab contract: ${message}`)
}

if (DesktopJourneyCatalog.length !== 17)
  fail(`expected 17 product journeys, found ${DesktopJourneyCatalog.length}`)
if (DesktopExecutorIds.join(',') !== 'velar-internal,codex,claude-code')
  fail('executor registry drifted')

const identities = new Set()
let legs = 0
for (const raw of DesktopJourneyCatalog) {
  const journey = parseJourneySpec(raw)
  const identity = `${journey.id}@${journey.version}`
  if (identities.has(identity)) fail(`duplicate journey identity ${identity}`)
  identities.add(identity)
  if (journey.setup?.adapter !== 'desktop-fixture') fail(`${identity} bypasses the fixture adapter`)
  if (
    !journey.setup.hygiene.includes('isolated-root') ||
    !journey.setup.hygiene.includes('no-credentials')
  ) {
    fail(`${identity} lacks fixture hygiene declarations`)
  }
  if (journey.legs.some((leg) => leg.criteria.every((criterion) => !criterion.gate))) {
    fail(`${identity} has a leg without a gating ground-truth criterion`)
  }
  legs += journey.legs.length
}

for (const [suiteId, journeyIds] of Object.entries(DesktopSuites)) {
  if (journeyIds.length === 0) fail(`suite ${suiteId} is empty`)
  for (const journeyId of journeyIds) {
    if (!DesktopJourneyCatalog.some((journey) => journey.id === journeyId)) {
      fail(`suite ${suiteId} references unknown journey ${journeyId}`)
    }
  }
}
if (!DesktopSuites.full.every((id) => id !== 'desktop-governance-incident-review')) {
  fail('full suite must keep the thesis governance matrix explicit')
}
if (!createDesktopVerifierRegistry().get('desktop-ground-truth'))
  fail('ground-truth verifier is not registered')
if (!createDesktopVerifierRegistry().get('desktop-storage-integrity'))
  fail('storage integrity verifier is not registered')

const packageManifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
if (packageManifest.dependencies?.['@velaros-ai/agent-lab'] !== '^0.1.0') {
  fail('Desktop must consume the published Platform package boundary')
}
const catalogSource = await readFile(resolve(root, 'dev/agent-lab/Catalog.ts'), 'utf8')
if (/\/Users\/|sessionId\s*:/.test(catalogSource))
  fail('catalog contains a hard-coded host path or session id')

for (const argument of ['--help', '-h', 'help']) {
  const result = spawnSync(process.execPath, [resolve(root, 'dev/agent-lab/cli.ts'), argument], {
    encoding: 'utf8',
  })
  if (result.status !== 0 || !result.stdout.includes('VelarOS Desktop Agent Lab')) {
    fail(`CLI ${argument} contract failed: ${result.stderr || result.stdout}`)
  }
  // 跑分会在 app 里留下会话垃圾，清扫入口必须一直在（旧 clean.mjs 随目录删除后曾整整缺席）。
  if (!result.stdout.includes('clean')) fail(`CLI ${argument} no longer documents clean`)
}

const cleanPreview = spawnSync(
  process.execPath,
  [resolve(root, 'dev/agent-lab/cli.ts'), 'clean'],
  { encoding: 'utf8', env: { ...process.env, VELAR_AGENT_LAB_WORKSPACES: join(tmpdir(), 'velaros-agent-lab-absent') } }
)
if (cleanPreview.status !== 0 || !cleanPreview.stdout.includes('预览模式')) {
  fail(`CLI clean preview contract failed: ${cleanPreview.stderr || cleanPreview.stdout}`)
}
if (/--apply/.test(cleanPreview.stdout) === false) fail('clean preview must name the apply escape')

const fixtureProbeRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-lab-contract-'))
process.env.VELAR_AGENT_LAB_WORKSPACES = fixtureProbeRoot
try {
  const fixtures = new Map(
    DesktopJourneyCatalog.map((journey) => [
      String(journey.setup?.parameters.fixture),
      journey.setup,
    ])
  )
  for (const [fixture, setup] of fixtures) {
    if (!setup) fail(`fixture ${fixture} has no setup`)
    await prepareFixture(
      {
        id: `contract-${fixture}`,
        executorId: 'velar-internal',
        externalId: `contract-${fixture}`,
        metadata: {
          workspaceRoot: join(fixtureProbeRoot, fixture),
          trialId: `contract-${fixture}`,
        },
      },
      setup
    )
  }
} finally {
  await rm(fixtureProbeRoot, { recursive: true, force: true })
  delete process.env.VELAR_AGENT_LAB_WORKSPACES
}

process.stdout.write(
  `agent-lab contract: ${DesktopJourneyCatalog.length} journeys, ${legs} legs, ${Object.keys(DesktopSuites).length} suites, ${DesktopExecutorIds.length} executors verified\n`
)
