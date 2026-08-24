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

void test('keeps real-task templates model-neutral instead of inheriting a default model', () => {
  const visionTasks = DesktopRealTaskCatalog.filter(
    (task) => task.coverage.modelRequirement === 'vision'
  )
  const textTask = getDesktopRealTask('browser-001-read-service-component')
  assert.ok(visionTasks.length > 0)
  assert.deepEqual([...new Set(visionTasks.map((task) => task.surface))].sort(), [
    'browser',
    'system',
  ])
  assert.ok(textTask)

  for (const visionTask of visionTasks)
    assert.deepEqual(replayJourney(visionTask).legs[0]?.driverParameters, {}, visionTask.id)
  assert.deepEqual(replayJourney(textTask).legs[0]?.driverParameters, {})
})

void test('pins an arbitrary explicit provider and model for both text and vision tasks', () => {
  const selection = { provider: 'example-provider', model: 'example/model-v2' }
  const textTask = getDesktopRealTask('project-001-update-service-timeout')
  const visionTask = DesktopRealTaskCatalog.find(
    (task) => task.coverage.modelRequirement === 'vision'
  )
  assert.ok(selection && textTask && visionTask)

  for (const task of [textTask, visionTask]) {
    assert.deepEqual(replayJourney(task, { modelSelection: selection }).legs[0]?.driverParameters, {
      config: selection,
    })
  }
})

void test('uses one durable conversation and one shared workspace across real-task commands and surfaces', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const systemA = getDesktopRealTask('system-001-log-error-window')
  const systemB = getDesktopRealTask('system-002-config-difference-report')
  const project = getDesktopRealTask('project-001-update-service-timeout')
  const browser = getDesktopRealTask('browser-001-read-service-component')
  assert.ok(systemA && systemB && project && browser)

  const systemATarget = sessionTargetForTask(folderId, systemA)
  const systemBTarget = sessionTargetForTask(folderId, systemB)
  const projectTarget = sessionTargetForTask(folderId, project)
  const browserTarget = sessionTargetForTask(folderId, browser)

  assert.equal(systemATarget.folderId, folderId)
  assert.equal(systemATarget.memberSessionId, systemBTarget.memberSessionId)
  assert.notEqual(systemATarget.memberSessionId, projectTarget.memberSessionId)
  assert.notEqual(systemATarget.memberSessionId, browserTarget.memberSessionId)
  assert.equal(
    new Set([
      systemATarget.workspaceKey,
      systemBTarget.workspaceKey,
      projectTarget.workspaceKey,
      browserTarget.workspaceKey,
    ]).size,
    1
  )
  assert.ok(replayJourney(systemA).setup?.hygiene.includes('continuous-conversation'))
  assert.ok(replayJourney(systemA).setup?.hygiene.includes('shared-workspace'))
})

void test('does not fork the conversation or workspace when task, runtime, or retry generation changes', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const taskA = getDesktopRealTask('system-001-log-error-window')
  const taskB = getDesktopRealTask('system-002-config-difference-report')
  assert.ok(taskA && taskB)

  const attempt = (taskId: string, taskDigest: string, runtimeDigest: string, generation = 1) => ({
    path: `/tmp/${taskId}.json`,
    identity: { taskId, taskDigest, runtimeDigest },
    generation,
  })
  const targets = [
    sessionTargetForTask(folderId, taskA, attempt(taskA.id, 'task-a', 'runtime-1')),
    sessionTargetForTask(folderId, taskB, attempt(taskB.id, 'task-b', 'runtime-1')),
    sessionTargetForTask(folderId, taskA, attempt(taskA.id, 'task-a-edited', 'runtime-1')),
    sessionTargetForTask(folderId, taskA, attempt(taskA.id, 'task-a', 'runtime-2')),
    sessionTargetForTask(folderId, taskA, attempt(taskA.id, 'task-a', 'runtime-1', 2)),
  ]

  assert.equal(new Set(targets.map((target) => target.folderId)).size, 1)
  assert.equal(new Set(targets.map((target) => target.memberSessionId)).size, 1)
  assert.equal(new Set(targets.map((target) => target.workspaceKey)).size, 1)
})

void test('adds a separate member only for a task that explicitly requires workspace isolation', () => {
  const folderId = createAgentLabConversationId('velar-internal')
  const shared = getDesktopRealTask('system-001-log-error-window')
  assert.ok(shared)
  const isolated = {
    ...shared,
    id: 'system-explicitly-isolated',
    workspace: {
      ...shared.workspace,
      parameters: { ...shared.workspace.parameters, isolation: 'isolated' },
    },
  }

  const sharedTarget = sessionTargetForTask(folderId, shared)
  const isolatedTarget = sessionTargetForTask(folderId, isolated)
  assert.equal(isolatedTarget.folderId, folderId)
  assert.notEqual(isolatedTarget.memberSessionId, sharedTarget.memberSessionId)
  assert.notEqual(isolatedTarget.workspaceKey, sharedTarget.workspaceKey)
  assert.ok(replayJourney(isolated).setup?.hygiene.includes('isolated-workspace'))
})
