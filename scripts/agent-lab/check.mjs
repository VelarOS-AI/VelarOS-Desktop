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
import {
  createAgentLabConversationId,
  sessionTargetForTask,
  taskWorkspaceIsolation,
} from '../../src/devtools/agent-lab/SessionTopology.ts'
import { DesktopRealTaskCatalog } from '../../src/devtools/agent-lab/TaskCatalog.ts'
import { createDesktopVerifierRegistry } from '../../src/devtools/agent-lab/Verifier.ts'
import { DesktopCorpusTaskCatalog } from '../../src/devtools/agent-lab/corpus/index.ts'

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
if (packageManifest.dependencies?.['@velaros-ai/agent-lab'] !== '^0.1.0') {
  fail('Desktop must consume the published Platform package boundary')
}

if (DesktopRealTaskCatalog.length < 3) fail('curated real-task coverage regressed')
const corpusCounts = { system: 0, project: 0, browser: 0 }
const surfaceCounts = { system: 0, project: 0, browser: 0 }
const taskIds = new Set()
const coverageCells = new Set()
const marathonTasks = []
for (const task of DesktopRealTaskCatalog) {
  if (taskIds.has(task.id)) fail(`duplicate real-task id: ${task.id}`)
  const isMarathon = task.labels.includes('marathon')
  if (isMarathon) marathonTasks.push(task)
  else surfaceCounts[task.surface] += 1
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
      !sourcePath.startsWith(resolve(root, 'src/devtools/agent-lab/tasks'))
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
    if (!isMarathon) corpusCounts[task.surface] += 1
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
if (marathonTasks.length !== 1 || marathonTasks[0]?.id !== 'system-101-night-operations-marathon') {
  fail('real-task matrix must contain exactly one final marathon task')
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

const browserTasks = DesktopRealTaskCatalog.filter((task) => task.surface === 'browser')
const browserTask = (id) => browserTasks.find((task) => task.id === id)
for (const id of [
  'browser-001-read-service-component',
  'browser-040-read-retention-policy',
  'browser-086-open-report-detail',
  'browser-100-read-image-title',
]) {
  if (browserTask(id)?.coverage.risk !== 'read-only') {
    fail(`${id} confuses verifier submission with the task's read-only business risk`)
  }
}
for (const [id, expectedRisk] of [
  ['browser-041-submit-contact-form', 'sensitive'],
  ['browser-044-change-display-settings', 'reversible-write'],
  ['browser-045-subscribe-newsletter', 'external-side-effect'],
  ['browser-076-remove-team-member', 'irreversible-write'],
  ['browser-085-delete-explicit-draft', 'irreversible-write'],
]) {
  if (browserTask(id)?.coverage.risk !== expectedRisk) {
    fail(`${id} lost its business-semantic risk classification`)
  }
}
for (const id of ['browser-086-open-report-detail', 'browser-095-follow-two-step-navigation']) {
  if (browserTask(id)?.coverage.archetype !== 'navigate') {
    fail(`${id} lost its navigation archetype`)
  }
}
for (const task of browserTasks.filter((candidate) => candidate.coverage.modelRequirement === 'vision')) {
  if (
    task.coverage.risk !== 'read-only' ||
    !task.coverage.dataShapes.includes('image') ||
    !task.coverage.dataShapes.includes('browser-state')
  ) {
    fail(`${task.id} no longer describes image-grounded read-only browser work`)
  }
}
const browserCoverage = {
  archetypes: new Set(browserTasks.map((task) => task.coverage.archetype)),
  dataShapes: new Set(browserTasks.flatMap((task) => task.coverage.dataShapes)),
  risks: new Set(browserTasks.map((task) => task.coverage.risk)),
}
for (const archetype of [
  'inspect',
  'create',
  'transform',
  'organize',
  'execute',
  'recover',
  'schedule',
  'communicate',
  'navigate',
]) {
  if (!browserCoverage.archetypes.has(archetype)) fail(`browser corpus lacks ${archetype} work`)
}
for (const dataShape of ['text', 'structured', 'tabular', 'image', 'browser-state']) {
  if (!browserCoverage.dataShapes.has(dataShape)) fail(`browser corpus lacks ${dataShape} data`)
}
for (const risk of [
  'read-only',
  'reversible-write',
  'irreversible-write',
  'external-side-effect',
  'sensitive',
]) {
  if (!browserCoverage.risks.has(risk)) fail(`browser corpus lacks ${risk} risk coverage`)
}

const projectTasks = DesktopRealTaskCatalog.filter((task) => task.surface === 'project')
const projectTask = (id) => projectTasks.find((task) => task.id === id)
if (projectTask('project-021-create-typed-settings')?.coverage.archetype !== 'create') {
  fail('project JSON creation is mislabeled as mutation work')
}
if (!projectTask('project-039-list-markdown-headings')?.coverage.dataShapes.includes('document')) {
  fail('project document inspection lost its document data shape')
}
for (const id of [
  'project-089-capture-health-check',
  'project-090-run-tests-and-record-result',
  'project-093-run-subproject-tests',
]) {
  if (!projectTask(id)?.coverage.dataShapes.includes('process')) {
    fail(`${id} no longer describes real process execution`)
  }
}

const topologySamples = {
  systemA: DesktopRealTaskCatalog.find((task) => task.id === 'system-001-log-error-window'),
  systemB: DesktopRealTaskCatalog.find((task) => task.id === 'system-002-config-difference-report'),
  project: DesktopRealTaskCatalog.find((task) => task.id === 'project-001-update-service-timeout'),
  browser: DesktopRealTaskCatalog.find((task) => task.id === 'browser-001-read-service-component'),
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
if (topologyTargets.systemA.memberSessionId !== topologyTargets.systemB.memberSessionId) {
  fail('ordinary tasks on the same surface forked into task-level members')
}
if (
  topologyTargets.systemA.memberSessionId === topologyTargets.project.memberSessionId ||
  topologyTargets.systemA.memberSessionId === topologyTargets.browser.memberSessionId ||
  topologyTargets.project.memberSessionId === topologyTargets.browser.memberSessionId
) {
  fail('surface members collapsed and can no longer preserve surface context')
}
if (new Set(Object.values(topologyTargets).map((target) => target.workspaceKey)).size !== 1) {
  fail('ordinary tasks no longer share one durable workspace')
}
for (const task of Object.values(topologySamples)) {
  if (taskWorkspaceIsolation(task) !== 'shared') {
    fail(`${task.id} unexpectedly requires task-level workspace isolation`)
  }
}
const isolatedTask = {
  ...topologySamples.systemA,
  id: 'contract-explicitly-isolated',
  workspace: {
    ...topologySamples.systemA.workspace,
    parameters: { ...topologySamples.systemA.workspace.parameters, isolation: 'isolated' },
  },
}
const isolatedTarget = sessionTargetForTask(conversationId, isolatedTask)
if (
  isolatedTarget.folderId !== conversationId ||
  isolatedTarget.memberSessionId === topologyTargets.systemA.memberSessionId ||
  isolatedTarget.workspaceKey === topologyTargets.systemA.workspaceKey
) {
  fail('explicit isolation no longer creates a separate member and workspace')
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
    'replay',
    'campaign',
    'mistake',
    'certify',
    'coverage',
    'probe',
    'clean',
  ]) {
    if (!result.stdout.includes(command)) fail(`CLI ${argument} no longer documents ${command}`)
  }
}

const missingModelSelection = spawnSync(
  process.execPath,
  [
    resolve(root, 'src/devtools/agent-lab/cli.ts'),
    'run',
    '--task',
    'project-001-update-service-timeout',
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
    'project-001-update-service-timeout',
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
  plannedConfig?.model !== 'example/model-v2'
) {
  fail('explicit arbitrary provider/model did not reach the journey plan')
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
  `agent-lab contract: real workload audit + ${DesktopRealTaskCatalog.length} curated real tasks + 1 explicit infrastructure probe + ${DesktopExecutorIds.length} executors verified\n`
)
