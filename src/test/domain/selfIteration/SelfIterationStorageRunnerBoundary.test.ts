import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const TaskArtifactStorePath = resolve(RootDir, 'src/main/selfIteration/TaskArtifactStore.ts')
const TaskArtifactProjectionPath = resolve(
  RootDir,
  'src/main/selfIteration/TaskArtifactProjection.ts'
)
const InternalRunnerPath = resolve(RootDir, 'src/main/selfIteration/InternalRunner.ts')
const InternalRunnerSupportPath = resolve(
  RootDir,
  'src/main/selfIteration/InternalRunnerSupport.ts'
)
const InternalRunnerEventBusPath = resolve(
  RootDir,
  'src/main/selfIteration/InternalRunnerEventBus.ts'
)
const RunStorePath = resolve(RootDir, 'src/main/selfIteration/RunStore.ts')
const RunStoreRecordsPath = resolve(RootDir, 'src/main/selfIteration/RunStoreRecords.ts')
const RunStoreQueriesPath = resolve(RootDir, 'src/main/selfIteration/RunStoreQueries.ts')

test('SelfIterationTaskArtifactStore delegates artifact/result/status projection builders', () => {
  const source = readFileSync(TaskArtifactStorePath, 'utf-8')

  assert.equal(
    existsSync(TaskArtifactProjectionPath),
    true,
    'TaskArtifactProjection.ts should exist'
  )
  const projectionSource = readFileSync(TaskArtifactProjectionPath, 'utf-8')

  assert.match(projectionSource, /function buildSelfIterationTaskArtifacts/)
  assert.match(projectionSource, /function buildSelfIterationTaskResult/)
  assert.match(projectionSource, /function buildSelfIterationTaskStatus/)
  assert.match(projectionSource, /function buildSelfIterationTaskLedger/)
  assert.match(projectionSource, /function buildSelfIterationLatestTaskPointer/)
  assert.match(source, /from '\.\/TaskArtifactProjection'/)
  assert.equal(
    source.includes('private buildResult'),
    false,
    'TaskArtifactStore should not inline task result projection'
  )
  assert.equal(
    source.includes('private buildStatus'),
    false,
    'TaskArtifactStore should not inline task status projection'
  )
  assert.equal(
    source.includes('private buildLedger'),
    false,
    'TaskArtifactStore should not inline task ledger projection'
  )
})

test('SelfIterationHeadlessRunnerAdapter delegates runner support and event bus helpers', () => {
  const source = readFileSync(InternalRunnerPath, 'utf-8')

  assert.equal(existsSync(InternalRunnerSupportPath), true, 'InternalRunnerSupport.ts should exist')
  assert.equal(
    existsSync(InternalRunnerEventBusPath),
    true,
    'InternalRunnerEventBus.ts should exist'
  )
  const supportSource = readFileSync(InternalRunnerSupportPath, 'utf-8')
  const eventBusSource = readFileSync(InternalRunnerEventBusPath, 'utf-8')

  assert.match(supportSource, /function buildSkippedRunnerExecution/)
  assert.match(supportSource, /function mapExecutionStatus/)
  assert.match(supportSource, /function resolveSelfIterationRunnerOrchestratorMode/)
  assert.match(supportSource, /function trimSelfIterationRunnerTextPreview/)
  assert.match(eventBusSource, /function createSelfIterationRunnerEventBus/)
  assert.match(eventBusSource, /new ChatStreamBroadcastBridge/)
  assert.match(source, /from '\.\/InternalRunnerSupport'/)
  assert.match(source, /from '\.\/InternalRunnerEventBus'/)
  assert.equal(
    source.includes('function buildSkippedRunnerExecution'),
    false,
    'InternalRunner should not inline skipped execution projection'
  )
  assert.equal(
    source.includes('private createRunnerEventBus'),
    false,
    'InternalRunner should not inline runner event bus wiring'
  )
})

test('SelfIterationRunStore delegates row mapping, resume brief, and SQL statements', () => {
  const source = readFileSync(RunStorePath, 'utf-8')

  assert.equal(existsSync(RunStoreRecordsPath), true, 'RunStoreRecords.ts should exist')
  assert.equal(existsSync(RunStoreQueriesPath), true, 'RunStoreQueries.ts should exist')
  const recordsSource = readFileSync(RunStoreRecordsPath, 'utf-8')
  const queriesSource = readFileSync(RunStoreQueriesPath, 'utf-8')

  assert.match(recordsSource, /function mapSelfIterationRunRow/)
  assert.match(recordsSource, /function mapSelfIterationEventRow/)
  assert.match(recordsSource, /function buildSelfIterationResumeBrief/)
  assert.match(recordsSource, /function normalizeSelfIterationRunStoreLimit/)
  assert.match(recordsSource, /function isSelfIterationTerminalStatus/)
  assert.match(queriesSource, /function insertSelfIterationRun/)
  assert.match(queriesSource, /function selectSelfIterationRun/)
  assert.match(queriesSource, /function updateSelfIterationRun/)
  assert.match(queriesSource, /function listSelfIterationEvents/)
  assert.match(source, /from '\.\/RunStoreRecords'/)
  assert.match(source, /from '\.\/RunStoreQueries'/)
  assert.equal(
    source.includes('private mapRunRow'),
    false,
    'RunStore should not inline run row mapping'
  )
  assert.equal(
    source.includes('private buildResumeBrief'),
    false,
    'RunStore should not inline resume brief projection'
  )
  assert.equal(source.includes('SELECT *'), false, 'RunStore should not inline SQL selects')
})
