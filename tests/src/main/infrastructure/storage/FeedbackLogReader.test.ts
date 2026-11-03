import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { resolveDatedLogFilePath } from '@velaros-ai/velaros/core/logger/node'

import { FeedbackLogReader } from '../../../../../src/main/infrastructure/storage/FeedbackLogReader'

void test('feedback reads the current dated log and bounds diagnostics to its recent tail', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-feedback-logs-'))
  try {
    const base = join(directory, 'main.log')
    const prefix = 'old-entry\n'
    const tail = `${'x'.repeat(1024 * 1024 - 12)}recent-entry`
    await writeFile(resolveDatedLogFilePath(base), prefix + tail)
    const entries = await new FeedbackLogReader(base).read()
    assert.deepEqual(entries, [{ path: 'logs/main.log', content: tail }])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

void test('feedback handles unavailable logs and refuses a symlink to another file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-feedback-logs-'))
  try {
    const base = join(directory, 'main.log')
    const reader = new FeedbackLogReader(base)
    assert.deepEqual(await reader.read(), [])
    const privateFile = join(directory, 'private.txt')
    await writeFile(privateFile, 'private-content')
    await symlink(privateFile, resolveDatedLogFilePath(base))
    assert.deepEqual(await reader.read(), [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
