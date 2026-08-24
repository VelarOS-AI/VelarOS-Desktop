import assert from 'node:assert/strict'
import { test } from 'node:test'

import { replayJourney } from '../../../../src/devtools/agent-lab/ReplayJourney'
import {
  createAgentLabConversationId,
  sessionTargetForTask,
} from '../../../../src/devtools/agent-lab/SessionTopology'
import {
  DesktopRealTaskCatalog,
  getDesktopRealTask,
} from '../../../../src/devtools/agent-lab/TaskCatalog'
import { scenarioProfile } from '../../../../src/devtools/agent-lab/scenarios/Definition'

void test('keeps long-running scenario templates model-neutral by default', () => {
  assert.ok(DesktopRealTaskCatalog.length > 0)
  assert.ok(DesktopRealTaskCatalog.every((task) => task.labels.includes('real-scenario')))
  for (const task of DesktopRealTaskCatalog)
    assert.deepEqual(replayJourney(task).legs[0]?.driverParameters, {}, task.id)
})

void test('pins an explicit provider, model, execution mode, and user events', () => {
  const selection = { provider: 'example-provider', model: 'example/model-v2' }
  const goalTask = getDesktopRealTask('scenario-project-snake-game')
  const reviewedTask = getDesktopRealTask('scenario-system-meeting-pack')

  for (const [task, executionMode] of [
    [goalTask, 'goal'],
    [reviewedTask, 'plan'],
  ] as const) {
    assert.deepEqual(replayJourney(task, { modelSelection: selection }).legs[0]?.driverParameters, {
      config: { ...selection, executionModes: [executionMode] },
      scenarioEvents: scenarioProfile(task).userEvents,
    })
  }
})

void test('gives every long scenario a real post-completion delivery review turn', () => {
  for (const task of DesktopRealTaskCatalog) {
    const review = scenarioProfile(task).userEvents.at(-1)
    assert.equal(review?.id, 'final-delivery-review', task.id)
    assert.deepEqual(review?.trigger, { kind: 'after-first-settle' }, task.id)
    assert.match(review?.message ?? '', /打开所有交付物/u, task.id)
  }
})

void test('uses one durable conversation with an isolated member and workspace per scenario', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const systemA = getDesktopRealTask('scenario-system-operations-delivery-pack')
  const systemB = getDesktopRealTask('scenario-system-invoice-organizer')
  const project = getDesktopRealTask('scenario-project-snake-game')
  const browser = getDesktopRealTask('scenario-browser-support-triage')

  const systemATarget = sessionTargetForTask(folderId, systemA)
  const systemBTarget = sessionTargetForTask(folderId, systemB)
  const projectTarget = sessionTargetForTask(folderId, project)
  const browserTarget = sessionTargetForTask(folderId, browser)

  assert.equal(systemATarget.folderId, folderId)
  assert.equal(
    new Set([
      systemATarget.memberSessionId,
      systemBTarget.memberSessionId,
      projectTarget.memberSessionId,
      browserTarget.memberSessionId,
    ]).size,
    4
  )
  assert.equal(
    new Set([
      systemATarget.workspaceKey,
      systemBTarget.workspaceKey,
      projectTarget.workspaceKey,
      browserTarget.workspaceKey,
    ]).size,
    4
  )
  assert.ok(replayJourney(systemA).setup?.hygiene.includes('continuous-conversation'))
  assert.ok(replayJourney(systemA).setup?.hygiene.includes('isolated-workspace'))
})

void test('does not fork the conversation or workspace when task, runtime, or retry generation changes', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const task = getDesktopRealTask('scenario-system-operations-delivery-pack')

  const attempt = (taskId: string, taskDigest: string, runtimeDigest: string, generation = 1) => ({
    path: `/tmp/${taskId}.json`,
    identity: { taskId, taskDigest, runtimeDigest },
    generation,
  })
  const targets = [
    sessionTargetForTask(folderId, task, attempt(task.id, 'task-a', 'runtime-1')),
    sessionTargetForTask(folderId, task, attempt(task.id, 'task-a-edited', 'runtime-1')),
    sessionTargetForTask(folderId, task, attempt(task.id, 'task-a', 'runtime-2')),
    sessionTargetForTask(folderId, task, attempt(task.id, 'task-a', 'runtime-1', 2)),
  ]

  assert.equal(new Set(targets.map((target) => target.folderId)).size, 1)
  assert.equal(new Set(targets.map((target) => target.memberSessionId)).size, 1)
  assert.equal(new Set(targets.map((target) => target.workspaceKey)).size, 1)
})

void test('keeps scenario isolation explicit while shared tasks reuse the surface member', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const isolated = getDesktopRealTask('scenario-system-operations-delivery-pack')
  const shared = {
    ...isolated,
    id: 'system-explicitly-shared',
    workspace: {
      ...isolated.workspace,
      parameters: { ...isolated.workspace.parameters, isolation: 'shared' },
    },
  }

  const isolatedTarget = sessionTargetForTask(folderId, isolated)
  const sharedTarget = sessionTargetForTask(folderId, shared)
  assert.equal(isolatedTarget.folderId, folderId)
  assert.notEqual(isolatedTarget.memberSessionId, sharedTarget.memberSessionId)
  assert.notEqual(isolatedTarget.workspaceKey, sharedTarget.workspaceKey)
  assert.ok(replayJourney(isolated).setup?.hygiene.includes('isolated-workspace'))
  assert.ok(replayJourney(shared).setup?.hygiene.includes('shared-workspace'))
})

void test('makes file and JSON delivery paths visible without leaking expected answers', () => {
  const invoice = getDesktopRealTask('scenario-system-invoice-organizer')
  const browser = getDesktopRealTask('scenario-browser-procurement-decision')
  assert.match(invoice.prompt, /output\/index\.csv/u)
  assert.match(invoice.prompt, /output\/summary\.json.*uniqueInvoices/u)
  assert.doesNotMatch(invoice.prompt, /444\.5/u)
  assert.doesNotMatch(browser.prompt, /agent-lab-browser-state/u)
})
