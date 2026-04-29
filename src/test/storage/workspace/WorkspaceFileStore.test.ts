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

test('WorkspaceFileStore supports dry-run patches without writing files', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'existing.ts'), 'export const value = 1\n')

    const result = await store.applyPatch(
      `*** Begin Patch
*** Update File: existing.ts
@@
-export const value = 1
+export const value = 2
*** End Patch
`,
      { dryRun: true }
    )

    assert.equal(result.dryRun, true)
    assert.equal(result.changed, true)
    assert.equal(result.files?.[0]?.replacements, 1)
    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'export const value = 1\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceFileStore rejects patch hunks that do not change file content', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'existing.ts'), 'export const value = 1\n')

    await assert.rejects(
      () =>
        store.applyPatch(`*** Begin Patch
*** Update File: existing.ts
@@
-export const value = 1
+export const value = 1
*** End Patch
`),
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'VALIDATION' &&
        error.message.includes('未产生实际修改')
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceFileStore replaces exact text and line ranges', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'existing.ts'), 'const one = 1\nconst two = 2\n')

    const dryRun = await store.replaceText({
      path: 'existing.ts',
      search: 'const one = 1',
      replace: 'const one = 10',
      dryRun: true,
    })
    assert.equal(dryRun.dryRun, true)
    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'const one = 1\nconst two = 2\n')

    await store.replaceText({
      path: 'existing.ts',
      search: 'const one = 1',
      replace: 'const one = 10',
    })
    await store.replaceLines({
      path: 'existing.ts',
      startLine: 2,
      endLine: 2,
      content: 'const two = 20',
    })

    assert.equal(await readFile(join(rootPath, 'existing.ts'), 'utf8'), 'const one = 10\nconst two = 20\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceFileStore validates batch edits before writing any file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-file-store-'))
  try {
    const store = createStore(rootPath)
    await writeFile(join(rootPath, 'one.ts'), 'export const one = 1\n')
    await writeFile(join(rootPath, 'two.ts'), 'export const two = 2\n')

    await assert.rejects(() =>
      store.applyEdits({
        edits: [
          {
            kind: 'replace_text',
            path: 'one.ts',
            search: 'export const one = 1',
            replace: 'export const one = 10',
          },
          {
            kind: 'replace_text',
            path: 'two.ts',
            search: 'missing',
            replace: 'export const two = 20',
          },
        ],
      })
    )
    assert.equal(await readFile(join(rootPath, 'one.ts'), 'utf8'), 'export const one = 1\n')

    const result = await store.applyEdits({
      edits: [
        {
          kind: 'replace_text',
          path: 'one.ts',
          search: 'export const one = 1',
          replace: 'export const one = 10',
        },
        {
          kind: 'replace_lines',
          path: 'two.ts',
          startLine: 1,
          endLine: 1,
          content: 'export const two = 20',
        },
      ],
    })

    assert.equal(result.changedFiles, 2)
    assert.equal(await readFile(join(rootPath, 'one.ts'), 'utf8'), 'export const one = 10\n')
    assert.equal(await readFile(join(rootPath, 'two.ts'), 'utf8'), 'export const two = 20\n')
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
