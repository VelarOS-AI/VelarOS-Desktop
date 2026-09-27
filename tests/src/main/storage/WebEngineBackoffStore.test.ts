import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import { WebEngineBackoffStore } from '@main/infrastructure/storage/WebEngineBackoffStore'

async function directory(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-web-backoff-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('等待超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

void test('the backoff survives a restart: written once, read back by the next store', async (t) => {
  const path = join(await directory(t), 'web-engine-backoff.json')
  const first = new WebEngineBackoffStore(path)
  assert.equal(first.read('google'), null)

  first.write('google', 1_790_000_000_000)
  assert.equal(first.read('google'), 1_790_000_000_000)
  await until(async () => {
    try {
      return JSON.parse(await readFile(path, 'utf8')).google === 1_790_000_000_000
    } catch {
      return false
    }
  })

  const restarted = new WebEngineBackoffStore(path)
  assert.equal(restarted.read('google'), 1_790_000_000_000)
  assert.equal(restarted.read('bing'), null)
})

void test('a broken file counts as no record instead of breaking searches', async (t) => {
  const path = join(await directory(t), 'web-engine-backoff.json')
  await writeFile(path, '{ not json')
  assert.equal(new WebEngineBackoffStore(path).read('google'), null)

  await writeFile(path, JSON.stringify({ google: 'soon', bing: 5 }))
  const store = new WebEngineBackoffStore(path)
  assert.equal(store.read('google'), null)
  assert.equal(store.read('bing'), 5)
})
