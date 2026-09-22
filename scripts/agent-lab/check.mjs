#!/usr/bin/env bun
// 用途：零模型调用验证真实任务评测接线、显式复跑探针与清扫入口没有漂移。
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { parseJourneySpec } from '@velaros-ai/agent-lab/protocol'

import { DesktopJourneyCatalog, DesktopSuites } from '../../src/devtools/agent-lab/Catalog.ts'
import { DesktopExecutorIds } from '../../src/devtools/agent-lab/Driver.ts'
import { prepareFixture } from '../../src/devtools/agent-lab/Fixtures.ts'
import { replayJourney } from '../../src/devtools/agent-lab/ReplayJourney.ts'
import {
  createAgentLabConversationId,
  sessionTargetForTask,
  taskWorkspaceIsolation,
} from '../../src/devtools/agent-lab/SessionTopology.ts'
import { DesktopRealTaskCatalog } from '../../src/devtools/agent-lab/TaskCatalog.ts'
import { createDesktopVerifierRegistry } from '../../src/devtools/agent-lab/Verifier.ts'
import { DesktopCorpusTaskCatalog } from '../../src/devtools/agent-lab/corpus/index.ts'
import { scenarioProfile } from '../../src/devtools/agent-lab/scenarios/Definition.ts'
import { DesktopScenarioDefinitions } from '../../src/devtools/agent-lab/scenarios/ScenarioDefinitions.ts'
import { sampleScenarios } from '../../src/devtools/agent-lab/scenarios/Sampler.ts'
import { assertPublishedAgentLabDependency } from './publishedDependency.mjs'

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
const verifierIds = journey.legs.flatMap((leg) =>
  leg.criteria.map((criterion) => criterion.verifierId)
)
if (!verifierIds.includes('desktop-real-task-acceptance')) fail('probe bypasses real acceptance')
if (!verifierIds.includes('desktop-storage-integrity')) fail('probe bypasses storage integrity')

const registry = createDesktopVerifierRegistry()
if (!registry.get('desktop-real-task-acceptance')) fail('real-task verifier is not registered')
if (!registry.get('desktop-storage-integrity')) fail('storage integrity verifier is not registered')

const packageManifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const installedAgentLab = JSON.parse(
  await readFile(resolve(root, 'node_modules/@velaros-ai/agent-lab/package.json'), 'utf8')
)
assertPublishedAgentLabDependency(
  packageManifest.dependencies?.['@velaros-ai/agent-lab'],
  installedAgentLab.version
)

if (DesktopRealTaskCatalog.length !== DesktopScenarioDefinitions.length) {
  fail('real scenario catalog and maintained definitions differ')
}
if (DesktopRealTaskCatalog.length < 17) fail('real scenario bank is missing expanded browser work')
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
  const expectedAdapter = `desktop-${task.surface}-corpus`
  if (
    task.workspace.adapter !== expectedAdapter ||
    task.workspace.parameters.taskId !== task.id
  ) {
    fail(`${task.id} bypasses its ${task.surface} scenario adapter`)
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
  if (!task.labels.includes('real-scenario') || !task.labels.includes('long-running')) {
    fail(`${task.id} is not admitted as a long-running real scenario`)
  }
  if (taskWorkspaceIsolation(task) !== 'isolated') {
    fail(`${task.id} does not own an independent workspace and session`)
  }
  const profile = scenarioProfile(task)
  if (profile.targetMinutes[0] < 20 || profile.targetMinutes[1] < profile.targetMinutes[0]) {
    fail(`${task.id} has an invalid long-task duration profile`)
  }
  if (profile.deliverables.length < 4 || profile.qualityAxes.length < 4) {
    fail(`${task.id} is too small to be a real scenario`)
  }
  if (profile.userEvents.length < 1) {
    fail(`${task.id} has no scripted mid-course user change`)
  }
  const replay = replayJourney(task, {
    modelSelection: { provider: 'contract-provider', model: 'contract-model' },
  })
  const parameters = replay.legs[0]?.driverParameters
  if (!Array.isArray(parameters?.scenarioEvents) || parameters.scenarioEvents.length < 1) {
    fail(`${task.id} did not project user events into its continuous journey`)
  }
  const finalReview = parameters.scenarioEvents.find(
    (event) => event?.id === 'final-delivery-review'
  )
  if (finalReview?.trigger?.kind !== 'after-first-settle') {
    fail(`${task.id} lacks a post-completion delivery review turn`)
  }
  const expectedMode = profile.executionMode === 'plan-reviewed' ? 'plan' : 'goal'
  if (parameters.config?.executionModes?.[0] !== expectedMode) {
    fail(`${task.id} did not project its goal/plan execution mode`)
  }
}

const contextMarathon = DesktopRealTaskCatalog.find(
  (task) => task.labels.includes('marathon') && task.labels.includes('context-pressure')
)
if (!contextMarathon || scenarioProfile(contextMarathon).userEvents.length < 5) {
  fail('scenario bank lacks a multi-phase context-pressure marathon')
}

if (
  surfaceCounts.system !== 4 ||
  surfaceCounts.project !== 4 ||
  surfaceCounts.browser < 9
) {
  fail(`scenario bank lacks the required 4 project, 4 system, and 9 browser scenarios: ${JSON.stringify(surfaceCounts)}`)
}
if (DesktopCorpusTaskCatalog.some((task) => taskIds.has(task.id))) {
  fail('legacy microtasks leaked back into the model-backed scenario bank')
}

for (const definition of DesktopScenarioDefinitions) {
  const files = definition.fixture.files ?? []
  const pages = definition.fixture.parameters?.browserPages
  if (definition.surface === 'project' && files.length < 6) {
    fail(`${definition.id} lacks a realistic project workspace`)
  }
  if (definition.surface === 'system' && files.length < 3) {
    fail(`${definition.id} lacks realistic daily-work inputs`)
  }
  if (
    definition.surface === 'browser' &&
    (!pages || typeof pages !== 'object' || Array.isArray(pages) || Object.keys(pages).length < 2)
  ) {
    fail(`${definition.id} lacks a multi-page browser workflow`)
  }
}

const browserScenarios = DesktopRealTaskCatalog.filter((task) => task.surface === 'browser')
const siteTypes = browserScenarios.flatMap((task) =>
  task.labels.filter((label) => label.startsWith('site-type:'))
)
if (siteTypes.length !== browserScenarios.length || new Set(siteTypes).size !== siteTypes.length) {
  fail('browser scenarios must each own one unique website type')
}
for (const capabilityLabel of [
  'complex-form',
  'upload',
  'native-dialog',
  'crawler',
  'recipe',
  'userscript',
  'image-download',
  'video-download',
  'artifact-verification',
]) {
  if (!browserScenarios.some((task) => task.labels.includes(capabilityLabel))) {
    fail(`browser scenario matrix lacks ${capabilityLabel}`)
  }
}

const firstSample = sampleScenarios({ catalog: DesktopRealTaskCatalog, count: 3, seed: 20260824 })
const repeatedSample = sampleScenarios({ catalog: DesktopRealTaskCatalog, count: 3, seed: 20260824 })
if (
  firstSample.tasks.map((task) => task.id).join(',') !==
  repeatedSample.tasks.map((task) => task.id).join(',')
) {
  fail('seeded scenario sampling is not reproducible')
}
if (new Set(firstSample.tasks.map((task) => task.surface)).size !== 3) {
  fail('default three-task sample is not stratified across project/system/browser')
}

const topologySamples = {
  systemA: DesktopRealTaskCatalog.find((task) => task.id === 'scenario-system-operations-delivery-pack'),
  systemB: DesktopRealTaskCatalog.find((task) => task.id === 'scenario-system-invoice-organizer'),
  project: DesktopRealTaskCatalog.find((task) => task.id === 'scenario-project-snake-game'),
  browser: DesktopRealTaskCatalog.find((task) => task.id === 'scenario-browser-support-triage'),
}
if (Object.values(topologySamples).some((task) => !task)) {
  fail('durable-conversation topology samples are missing')
}
const conversationId = createAgentLabConversationId('contract-executor')
const topologyTargets = Object.fromEntries(
  Object.entries(topologySamples).map(([name, task]) => [
    name,
    sessionTargetForTask(conversationId, task),
  ])
)
if (new Set(Object.values(topologyTargets).map((target) => target.folderId)).size !== 1) {
  fail('ordinary tasks no longer share one durable conversation')
}
if (
  new Set(Object.values(topologyTargets).map((target) => target.memberSessionId)).size !== 4 ||
  new Set(Object.values(topologyTargets).map((target) => target.workspaceKey)).size !== 4
) {
  fail('large scenarios no longer own independent sessions and workspaces')
}

for (const argument of ['--help', '-h', 'help']) {
  const result = spawnSync(process.execPath, [resolve(root, 'src/devtools/agent-lab/cli.ts'), argument], {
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
    'sample',
    'replay',
    'campaign',
    'mistake',
    'certify',
    'coverage',
    'probe',
    'observe',
    'abort',
    'analyze-sample',
    'clean',
  ]) {
    if (!result.stdout.includes(command)) fail(`CLI ${argument} no longer documents ${command}`)
  }
  if (!result.stdout.includes('--warn-after-ms')) {
    fail(`CLI ${argument} no longer documents the external no-progress threshold`)
  }
}

const missingModelSelection = spawnSync(
  process.execPath,
  [
    resolve(root, 'src/devtools/agent-lab/cli.ts'),
    'run',
    '--task',
    'scenario-project-snake-game',
    '--plan',
  ],
  { encoding: 'utf8' }
)
if (
  missingModelSelection.status === 0 ||
  !`${missingModelSelection.stderr}${missingModelSelection.stdout}`.includes('--provider is required')
) {
  fail('model-calling commands still accept an inherited/default provider')
}

const explicitModelSelection = spawnSync(
  process.execPath,
  [
    resolve(root, 'src/devtools/agent-lab/cli.ts'),
    'run',
    '--task',
    'scenario-project-snake-game',
    '--provider',
    'example-provider',
    '--model',
    'example/model-v2',
    '--plan',
  ],
  { encoding: 'utf8' }
)
if (explicitModelSelection.status !== 0) {
  fail(`explicit provider/model plan failed: ${explicitModelSelection.stderr}`)
}
const explicitPlan = JSON.parse(explicitModelSelection.stdout)
const plannedConfig = explicitPlan.journey?.legs?.[0]?.driverParameters?.config
if (
  explicitPlan.modelSelection?.provider !== 'example-provider' ||
  explicitPlan.modelSelection?.model !== 'example/model-v2' ||
  plannedConfig?.provider !== 'example-provider' ||
  plannedConfig?.model !== 'example/model-v2' ||
  plannedConfig?.executionModes?.[0] !== 'goal'
) {
  fail('explicit arbitrary provider/model did not reach the journey plan')
}

const samplePlanResult = spawnSync(
  process.execPath,
  [
    resolve(root, 'src/devtools/agent-lab/cli.ts'),
    'sample',
    '--provider',
    'example-provider',
    '--model',
    'example/model-v2',
    '--count',
    '3',
    '--seed',
    '20260824',
    '--plan',
  ],
  { encoding: 'utf8' }
)
if (samplePlanResult.status !== 0) {
  fail(`seeded sample plan failed: ${samplePlanResult.stderr}`)
}
const samplePlan = JSON.parse(samplePlanResult.stdout)
if (
  samplePlan.seed !== 20260824 ||
  samplePlan.tasks?.length !== 3 ||
  new Set(samplePlan.tasks.map((task) => task.surface)).size !== 3
) {
  fail('CLI sample plan is not a reproducible stratified long-task batch')
}

const cleanPreview = spawnSync(process.execPath, [resolve(root, 'src/devtools/agent-lab/cli.ts'), 'clean'], {
  encoding: 'utf8',
  env: {
    ...process.env,
    VELAR_AGENT_LAB_WORKSPACES: join(tmpdir(), 'velaros-agent-lab-absent'),
  },
})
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
  `agent-lab contract: ${DesktopRealTaskCatalog.length} independent long-running scenarios + seeded sampling + external observation + 1 explicit infrastructure probe + ${DesktopExecutorIds.length} executors verified\n`
)
