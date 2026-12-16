import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  createRunChangesPatchStore,
  isRunChangesPatchRef,
} from '../../../../src/main/infrastructure/storage/RunChangesPatchStore'

const Patch = '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-before\n+after\n'

void test('补丁按引用落盘，只在同一根同一文件下读回', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-patches-'))
  try {
    const store = createRunChangesPatchStore(root)
    const ref = 'session-1/run-1'
    assert.equal(
      await store.write(ref, [{ root: '/project', path: 'src/a.ts', patches: [Patch] }]),
      true
    )
    assert.deepEqual(await store.read(ref, '/project', 'src/a.ts'), [Patch])
    assert.equal(await store.read(ref, '/project', 'src/b.ts'), null)
    assert.equal(await store.read(ref, '/other', 'src/a.ts'), null)
    assert.equal(await store.read('session-1/run-2', '/project', 'src/a.ts'), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('非法引用与空补丁都不写盘', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-patches-'))
  try {
    const store = createRunChangesPatchStore(root)
    for (const ref of ['', 'run-1', 'a/b/c', '../x/run-1', 'session 1/run-1'])
      assert.equal(isRunChangesPatchRef(ref), false, ref)
    assert.equal(
      await store.write('../x/run-1', [{ root: '/p', path: 'a.ts', patches: [Patch] }]),
      false
    )
    assert.equal(await store.write('session-1/run-1', []), false)
    assert.equal(
      await store.write('session-1/run-1', [{ root: '/p', path: 'a.ts', patches: [] }]),
      false
    )
    assert.equal(await store.read('../x/run-1', '/p', 'a.ts'), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
