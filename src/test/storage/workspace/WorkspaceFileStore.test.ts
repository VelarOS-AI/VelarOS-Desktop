import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AppError } from '../../../shared/error'
import { WorkspaceFileStore } from '../../../main/storage/workspace/WorkspaceFileStore'
import { WorkspaceEditHelper } from '../../../main/storage/workspace/utils/WorkspaceEditHelper'
import { WorkspacePathHelper } from '../../../main/storage/workspace/utils/WorkspacePathHelper'
import { WorkspaceSearchHelper } from '../../../main/storage/workspace/utils/WorkspaceSearchHelper'

function createStore(rootPath: string): WorkspaceFileStore {
  return new WorkspaceFileStore(
    new WorkspacePathHelper({
      getExecutionRootPath: () => rootPath,
      getSessionRootPath: () => rootPath,
      canAccessOutsideRoot: () => false,
    } as never),
    new WorkspaceSearchHelper(),
    new WorkspaceEditHelper()
  )
}

test('WorkspaceFileStore applies Codex-style multi-file patches', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'existing.ts'), 'export const value = 1\n')

    const result = await store.applyPatch(`*** Begin Patch
*** Update File: existing.ts
@@
-export const value = 1
+export const value = 2
*** Add File: created.ts
+export const created = true
*** End Patch
`)

    assert.deepEqual(
      result.files?.map((file) => ({ path: file.path, action: file.action })),
      [
        { path: join(rootPath, 'existing.ts'), action: 'updated' },
        { path: join(rootPath, 'created.ts'), action: 'added' },
      ]
    )
    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'export const value = 2\n')
    assert.equal(
      await readFile(join(rootPath, 'created.ts'), 'utf8'),
      'export const created = true\n'
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceFileStore rejects Add File patches for existing paths', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'existing.ts'), 'export const value = 1\n')

    await assert.rejects(
      () =>
        store.applyPatch(`*** Begin Patch
*** Add File: existing.ts
+export const value = 2
*** End Patch
`),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'VALIDATION' &&
        error.message.includes('新增文件已存在')
    )
    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'export const value = 1\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceFileStore requires explicit overwrite for create-only writes', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await store.writeFile('existing.ts', 'export const value = 1\n', { overwrite: false })

    await assert.rejects(
      () => store.writeFile('existing.ts', 'export const value = 2\n', { overwrite: false }),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'VALIDATION' &&
        error.message.includes('overwrite=true')
    )

    await store.writeFile('existing.ts', 'export const value = 2\n', { overwrite: true })
    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
