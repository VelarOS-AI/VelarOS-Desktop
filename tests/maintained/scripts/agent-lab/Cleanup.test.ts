import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  attemptRecordBelongsToCleanup,
  processListHasDesktopApp,
  sidecarBelongsToCleanup,
} from '../../../../src/devtools/agent-lab/Cleanup'

const root = join(process.cwd(), 'node_modules')

void test('detects the Desktop Electron process across dependency layouts without matching siblings', () => {
  assert.equal(
    processListHasDesktopApp(`100 ${root}/electron/dist/Electron.app/Contents/MacOS/Electron .\n`),
    true
  )
  assert.equal(
    processListHasDesktopApp(
      `101 ${root}/.bun/electron@37.0.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .\n`
    ),
    true
  )
  assert.equal(
    processListHasDesktopApp(
      '102 /Users/mac/WebstormProjects/Other/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .\n'
    ),
    false
  )
  assert.equal(
    processListHasDesktopApp(`103 ${root}/@esbuild/darwin-arm64/bin/esbuild --service\n`),
    false
  )
})

void test('cleans only typed Agent Lab attempt records', () => {
  assert.equal(
    attemptRecordBelongsToCleanup(
      {
        schema: 'velaros/agent-lab-attempt@3',
        memberSessionId: 'lab-real-tasks-velar-internal-system',
      },
      new Set()
    ),
    true
  )
  assert.equal(
    attemptRecordBelongsToCleanup(
      { schema: 'velaros/agent-lab-attempt@3', memberSessionId: 'session-10' },
      new Set(['session-1'])
    ),
    false
  )
  assert.equal(
    attemptRecordBelongsToCleanup(
      { schema: 'velaros/agent-lab-attempt@2', memberSessionId: 'lab-old' },
      new Set()
    ),
    true
  )
  assert.equal(
    attemptRecordBelongsToCleanup(
      { schema: 'unrelated/attempt@1', memberSessionId: 'lab-old' },
      new Set()
    ),
    false
  )
})

void test('cleans every Agent Lab sidecar while keeping explicit session id boundaries', () => {
  assert.equal(
    sidecarBelongsToCleanup('lab-real-tasks-velar-internal-system.jsonl', new Set()),
    true
  )
  assert.equal(
    sidecarBelongsToCleanup('lab-real-tasks-velar-internal-system.prompts.jsonl', new Set()),
    true
  )
  assert.equal(sidecarBelongsToCleanup('session-1.mirror.json', new Set(['session-1'])), true)
  assert.equal(sidecarBelongsToCleanup('session-10.jsonl', new Set(['session-1'])), false)
  assert.equal(sidecarBelongsToCleanup('user-session.jsonl', new Set()), false)
})
