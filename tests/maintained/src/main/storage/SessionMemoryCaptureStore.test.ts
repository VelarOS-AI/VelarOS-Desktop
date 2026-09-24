import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { SessionMemoryCaptureStore } from '../../../../../src/mods/memory/main/storage/SessionMemoryCaptureStore'

test('session memory capture choice survives restart and can return to the default', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-capture-'))
  const path = join(directory, 'preferences.json')
  try {
    const store = new SessionMemoryCaptureStore(path)
    assert.equal(store.isCaptureAllowed('session'), true)
    store.write('session', false)
    assert.equal(new SessionMemoryCaptureStore(path).isCaptureAllowed('session'), false)
    store.write('session', null)
    assert.equal(new SessionMemoryCaptureStore(path).read('session'), null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
