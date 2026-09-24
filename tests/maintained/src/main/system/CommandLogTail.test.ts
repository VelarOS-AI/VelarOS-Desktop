import assert from 'node:assert/strict'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { CommandOutputStore } from '@main/platform/application/state/CommandOutputStore'

void test('log previews skip split leading characters and defer incomplete final bytes until the next read', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-tail-'))
  const path = join(directory, 'command.log')
  const store = new CommandOutputStore()
  try {
    const finalCharacter = Buffer.from('界')
    await writeFile(path, Buffer.concat([Buffer.from('前中文🙂尾'), finalCharacter.subarray(0, 2)]))

    assert.equal(await store.readTail(path, 14), '文🙂尾')

    await appendFile(path, finalCharacter.subarray(2))
    assert.equal(await store.readTail(path, 14), '文🙂尾界')
    assert.equal(await store.readTail(path, 100), '前中文🙂尾界')
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})

void test('missing and empty logs allow the stored preview to be used', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-tail-'))
  const path = join(directory, 'command.log')
  const store = new CommandOutputStore()
  try {
    assert.equal(await store.readTail(path, 4_000), null)
    await writeFile(path, '')
    assert.equal(await store.readTail(path, 4_000), null)
    await writeFile(path, '  \n')
    assert.equal(await store.readTail(path, 4_000), null)
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})
