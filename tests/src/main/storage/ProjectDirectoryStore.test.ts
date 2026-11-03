import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createProjectDirectoryStore } from '../../../../src/main/infrastructure/storage/ProjectDirectoryStore'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'desktop-project-directory-'))
  roots.push(root)
  const container = join(root, 'projects')
  return { root, container, store: createProjectDirectoryStore(container) }
}

void test('directory validation precedes filesystem writes and accepts a normalized Unicode project name', async () => {
  const { container, store } = await fixture()
  for (const name of [
    '',
    '   ',
    '.',
    '..',
    '../escape',
    'nested/name',
    'nested\\name',
    'bad:name',
    'bad\0name',
    'bad\nname',
  ]) {
    await assert.rejects(
      store.create(name),
      (error) => error instanceof AppError && error.code === 'VALIDATION'
    )
    assert.equal(existsSync(container), false)
  }
  const path = await store.create('  cafe\u0301 project  ')
  assert.equal(path, join(container, 'café project'))
  assert.deepEqual(await readdir(container), ['café project'])
})

void test('concurrent creation has one winner and an existing project is never replaced', async () => {
  const { container, store } = await fixture()
  const results = await Promise.allSettled([store.create('shared'), store.create('shared')])
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const failure = results.find((result) => result.status === 'rejected')
  assert.equal(failure?.reason.code, 'CONFLICT')
  const file = join(container, 'shared', 'keep.txt')
  await writeFile(file, 'user contents')
  await assert.rejects(
    store.create('shared'),
    (error) => error instanceof AppError && error.code === 'CONFLICT'
  )
  assert.equal(await readFile(file, 'utf8'), 'user contents')
})
