import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ServicePath = resolve(RootDir, 'src/main/selfIteration/Service.ts')
const ServiceEventStreamsPath = resolve(RootDir, 'src/main/selfIteration/ServiceEventStreams.ts')

test('SelfIterationService delegates event tail and supervisor stream projections to ServiceEventStreams', () => {
  const source = readFileSync(ServicePath, 'utf-8')

  assert.equal(
    existsSync(ServiceEventStreamsPath),
    true,
    'ServiceEventStreams.ts should exist'
  )
  const eventStreamsSource = readFileSync(ServiceEventStreamsPath, 'utf-8')

  assert.match(eventStreamsSource, /function buildSelfIterationRunEventTail/)
  assert.match(eventStreamsSource, /function buildSelfIterationSupervisorEventStream/)
  assert.match(eventStreamsSource, /function extractSupervisorEventSummaries/)
  assert.match(eventStreamsSource, /SupervisorControlActions/)
  assert.match(source, /from '\.\/ServiceEventStreams'/)
  assert.equal(
    source.includes('function extractSupervisorEventSummaries'),
    false,
    'SelfIterationService should not inline supervisor control event summarization'
  )
  assert.equal(
    source.includes('const SupervisorControlActions'),
    false,
    'SelfIterationService should not own supervisor control action projection metadata'
  )
  assert.equal(
    source.includes("kind: 'velaros.selfIterationRunEventTail'"),
    false,
    'SelfIterationService should not inline event tail response projection'
  )
})
