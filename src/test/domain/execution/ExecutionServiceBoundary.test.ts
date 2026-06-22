/**
 * @test-meta
 * title: 执行服务边界锁边界锁
 * summary: 领域 · 执行边界锁：约束执行服务边界锁的跨层依赖与违规用法。
 * area: domain
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ExecutionServicePath = resolve(RootDir, 'src/main/execution/domain/ExecutionService.ts')
const ToolExecutionApiFactoryPath = resolve(
  RootDir,
  'src/main/execution/domain/ToolExecutionApiFactory.ts'
)
const ManagedExecutionRunnerPath = resolve(
  RootDir,
  'src/main/execution/domain/ManagedExecutionRunner.ts'
)
const ExecutionInteractionFacadePath = resolve(
  RootDir,
  'src/main/execution/domain/ExecutionInteractionFacade.ts'
)
const ExecutionStateFacadePath = resolve(RootDir, 'src/main/execution/domain/ExecutionStateFacade.ts')
const ExecutionTaskFacadePath = resolve(RootDir, 'src/main/execution/domain/ExecutionTaskFacade.ts')
const ExecutionAgentEventFacadePath = resolve(
  RootDir,
  'src/main/execution/domain/ExecutionAgentEventFacade.ts'
)

test('ExecutionService delegates tool execution API construction to a focused factory', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(
    existsSync(ToolExecutionApiFactoryPath),
    true,
    'ToolExecutionApiFactory.ts should exist'
  )
  const factorySource = readFileSync(ToolExecutionApiFactoryPath, 'utf-8')

  assert.match(factorySource, /function createToolExecutionApi/)
  assert.equal(
    source.includes('private createToolExecutionApi'),
    false,
    'ExecutionService should not inline the tool execution API factory'
  )
  assert.match(source, /createToolExecutionApi\(execution,\s*this\)/)
})

test('ExecutionService delegates managed execution lifecycle to ManagedExecutionRunner', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(
    existsSync(ManagedExecutionRunnerPath),
    true,
    'ManagedExecutionRunner.ts should exist'
  )
  const runnerSource = readFileSync(ManagedExecutionRunnerPath, 'utf-8')

  assert.match(runnerSource, /class ManagedExecutionRunner/)
  assert.match(source, /private readonly managedRunner: ManagedExecutionRunner/)
  assert.match(source, /return this\.managedRunner\.run\(params\)/)
  assert.equal(
    source.includes('this.sourceSessionGuard.start(\n      params.sourceSessionId'),
    false,
    'runManagedExecution should not inline source session lifecycle startup'
  )
})

test('ExecutionService delegates task, plan, and delegation helpers to ExecutionTaskFacade', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(existsSync(ExecutionTaskFacadePath), true, 'ExecutionTaskFacade.ts should exist')
  const facadeSource = readFileSync(ExecutionTaskFacadePath, 'utf-8')

  assert.match(facadeSource, /class ExecutionTaskFacade/)
  assert.match(source, /private readonly taskFacade: ExecutionTaskFacade/)
  assert.match(source, /return this\.taskFacade\.createTask\(executionId,\s*input\)/)
  assert.equal(
    source.includes('this.records.createTask(executionId, input)'),
    false,
    'ExecutionService should not directly create delegated tasks'
  )
  assert.equal(
    source.includes('this.routingCoordinator.validateDelegation({'),
    false,
    'ExecutionService should not inline delegation validation'
  )
})

test('ExecutionService delegates input and confirmation helpers to ExecutionInteractionFacade', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(
    existsSync(ExecutionInteractionFacadePath),
    true,
    'ExecutionInteractionFacade.ts should exist'
  )
  const facadeSource = readFileSync(ExecutionInteractionFacadePath, 'utf-8')

  assert.match(facadeSource, /class ExecutionInteractionFacade/)
  assert.match(source, /private readonly interactionFacade: ExecutionInteractionFacade/)
  assert.match(source, /return this\.interactionFacade\.awaitConfirmation\(/)
  assert.equal(
    source.includes('private findExecutionForSourceSession'),
    false,
    'ExecutionService should not inline source-session interaction lookup'
  )
  assert.equal(
    source.includes('userActionCardResults?.map'),
    false,
    'ExecutionService should not inline confirmation card freshness checks'
  )
})

test('ExecutionService delegates execution state transitions to ExecutionStateFacade', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(existsSync(ExecutionStateFacadePath), true, 'ExecutionStateFacade.ts should exist')
  const facadeSource = readFileSync(ExecutionStateFacadePath, 'utf-8')

  assert.match(facadeSource, /class ExecutionStateFacade/)
  assert.match(source, /private readonly stateFacade: ExecutionStateFacade/)
  assert.match(source, /return this\.stateFacade\.failExecution\(executionId,\s*error\)/)
  assert.match(source, /return this\.stateFacade\.abortExecution\(executionId,\s*reason,\s*options\)/)
  assert.match(source, /return this\.stateFacade\.completeExecution\(executionId\)/)
  assert.equal(
    source.includes("this.records.transition(executionId, 'failed')"),
    false,
    'ExecutionService should not inline failed state transitions'
  )
  assert.equal(
    source.includes("this.records.transition(executionId, 'aborted')"),
    false,
    'ExecutionService should not inline aborted state transitions'
  )
  assert.equal(
    source.includes("this.records.transition(executionId, 'completed')"),
    false,
    'ExecutionService should not inline completed state transitions'
  )
})

test('ExecutionService delegates agent event ledger and turn context handling to ExecutionAgentEventFacade', () => {
  const source = readFileSync(ExecutionServicePath, 'utf-8')

  assert.equal(
    existsSync(ExecutionAgentEventFacadePath),
    true,
    'ExecutionAgentEventFacade.ts should exist'
  )
  const facadeSource = readFileSync(ExecutionAgentEventFacadePath, 'utf-8')

  assert.match(facadeSource, /class ExecutionAgentEventFacade/)
  assert.match(source, /private readonly agentEventFacade: ExecutionAgentEventFacade/)
  assert.match(
    source,
    /return this\.agentEventFacade\.getLatestTurnContextForSourceSession\(\s*sourceSessionId,\s*sourceWorkspaceContextId\s*\)/
  )
  assert.match(source, /this\.agentEventFacade\.handleAgentEvent\(executionId,\s*event\)/)
  assert.equal(
    source.includes('latestTurnContextByExecutionId'),
    false,
    'ExecutionService should not own the latest turn context cache'
  )
  assert.equal(
    source.includes('agentEventLedger.appendAgentEvent'),
    false,
    'ExecutionService should not write the agent event ledger directly'
  )
})
