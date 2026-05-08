import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { WorkspaceDomainService } from '../../../main/domain/workspace'
import { WorkspaceFileChangeStore } from '../../../main/domain/workspace/WorkspaceFileChangeStore'
import { WorkspaceFileStore } from '../../../main/storage/workspace/WorkspaceFileStore'
import { WorkspaceEditHelper } from '../../../main/storage/workspace/utils/WorkspaceEditHelper'
import { WorkspacePathHelper } from '../../../main/storage/workspace/utils/WorkspacePathHelper'
import { WorkspaceSearchHelper } from '../../../main/storage/workspace/utils/WorkspaceSearchHelper'

function createWorkspaceDomainService(
  rootPath: string,
  fileChangeStore = new WorkspaceFileChangeStore()
): WorkspaceDomainService {
  const workspaceEditHelper = new WorkspaceEditHelper()
  const workspaceFileStore = new WorkspaceFileStore(
    new WorkspacePathHelper({
      getExecutionRootPath: () => rootPath,
      getSessionRootPath: () => rootPath,
      canAccessOutsideRoot: () => false,
    } as never),
    new WorkspaceSearchHelper(),
    workspaceEditHelper
  )

  return new WorkspaceDomainService(
    workspaceFileStore,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    fileChangeStore,
    workspaceEditHelper
  )
}

test('WorkspaceDomainService captures write previews and can rollback and restore them', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'existing.ts')
    await writeFile(filePath, 'export const value = 1\n')

    const writeResult = await service.writeFile('existing.ts', 'export const value = 2\n', {
      overwrite: true,
    })
    assert.ok(writeResult.change)

    const preview = await service.getFileChangePreview(writeResult.change.changeId)
    assert.equal(preview.path, filePath)
    assert.equal(preview.created, false)
    assert.equal(preview.beforeContent, 'export const value = 1\n')
    assert.equal(preview.afterContent, 'export const value = 2\n')

    const rollback = await service.rollbackFileChange(writeResult.change.changeId)
    assert.equal(rollback.rolledBack, true)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 1\n')

    const restore = await service.restoreFileChange(writeResult.change.changeId)
    assert.equal(restore.rolledBack, false)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService reports no-op writes without hiding them from the model', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'existing.ts')
    await writeFile(filePath, 'export const value = 1\n')

    const writeResult = await service.writeFile('existing.ts', 'export const value = 1\n', {
      overwrite: true,
    })

    assert.equal(writeResult.changed, false)
    assert.match(writeResult.message ?? '', /未产生实际变化/)
    assert.ok(writeResult.change)

    const preview = await service.getFileChangePreview(writeResult.change.changeId)
    assert.equal(preview.beforeContent, 'export const value = 1\n')
    assert.equal(preview.afterContent, 'export const value = 1\n')
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 1\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService rejects stale writes after another session changes the file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'shared.ts')
    await writeFile(filePath, 'export const value = 1\n')

    await service.readFile('shared.ts', undefined, undefined, undefined, 'session-a')
    await service.writeFile(
      'shared.ts',
      'export const value = 2\n',
      { overwrite: true },
      'session-b'
    )

    await assert.rejects(
      () =>
        service.writeFile(
          'shared.ts',
          'export const value = 3\n',
          { overwrite: true },
          'session-a'
        ),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'CONFLICT')
        assert.match((error as Error).message, /session-b|委托给一个 session/)
        return true
      }
    )
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService lets the same session continue after its own write', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'owned.ts')
    await writeFile(filePath, 'export const value = 1\n')

    await service.readFile('owned.ts', undefined, undefined, undefined, 'session-a')
    await service.writeFile(
      'owned.ts',
      'export const value = 2\n',
      { overwrite: true },
      'session-a'
    )
    await service.writeFile(
      'owned.ts',
      'export const value = 3\n',
      { overwrite: true },
      'session-a'
    )

    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 3\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService rolls back and restores created files', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'created.ts')

    const writeResult = await service.writeFile('created.ts', 'export const created = true\n', {
      overwrite: false,
    })
    assert.ok(writeResult.change)
    assert.equal((await service.getFileChangePreview(writeResult.change.changeId)).created, true)

    await service.rollbackFileChange(writeResult.change.changeId)
    await assert.rejects(() => readFile(filePath, 'utf8'))

    await service.restoreFileChange(writeResult.change.changeId)
    assert.equal(await readFile(filePath, 'utf8'), 'export const created = true\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService captures patch previews before writing the file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'patched.ts')
    await writeFile(filePath, 'export const value = 1\n')

    const patchResult = await service.applyPatch(`*** Begin Patch
*** Update File: patched.ts
@@
-export const value = 1
+export const value = 2
*** End Patch
`)
    assert.ok(patchResult.change)

    const preview = await service.getFileChangePreview(patchResult.change.changeId)
    assert.equal(preview.path, filePath)
    assert.equal(preview.beforeContent, 'export const value = 1\n')
    assert.equal(preview.afterContent, 'export const value = 2\n')

    await service.rollbackFileChange(patchResult.change.changeId)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 1\n')

    await service.restoreFileChange(patchResult.change.changeId)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService captures patch previews for each patched file', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    await writeFile(join(rootPath, 'first.ts'), 'export const first = 1\n')
    await writeFile(join(rootPath, 'second.ts'), 'export const second = 1\n')

    const patchResult = await service.applyPatch(`*** Begin Patch
*** Update File: first.ts
@@
-export const first = 1
+export const first = 2
*** Update File: second.ts
@@
-export const second = 1
+export const second = 2
*** End Patch
`)

    const files = patchResult.files ?? []
    assert.equal(files.length, 2)
    const firstChange = files[0]?.change
    const secondChange = files[1]?.change
    assert.ok(firstChange)
    assert.ok(secondChange)

    const firstPreview = await service.getFileChangePreview(firstChange.changeId)
    const secondPreview = await service.getFileChangePreview(secondChange.changeId)
    assert.equal(firstPreview.path, join(rootPath, 'first.ts'))
    assert.equal(firstPreview.beforeContent, 'export const first = 1\n')
    assert.equal(firstPreview.afterContent, 'export const first = 2\n')
    assert.equal(secondPreview.path, join(rootPath, 'second.ts'))
    assert.equal(secondPreview.beforeContent, 'export const second = 1\n')
    assert.equal(secondPreview.afterContent, 'export const second = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService reloads file change previews from persistent storage', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const snapshotPath = join(rootPath, '.snapshots', 'file-changes.json')
    const filePath = join(rootPath, 'persistent.ts')
    await writeFile(filePath, 'export const value = 1\n')

    const service = createWorkspaceDomainService(
      rootPath,
      new WorkspaceFileChangeStore(snapshotPath)
    )
    const writeResult = await service.writeFile('persistent.ts', 'export const value = 2\n', {
      overwrite: true,
    })
    assert.ok(writeResult.change)

    const restoredService = createWorkspaceDomainService(
      rootPath,
      new WorkspaceFileChangeStore(snapshotPath)
    )
    const preview = await restoredService.getFileChangePreview(writeResult.change.changeId)
    assert.equal(preview.beforeContent, 'export const value = 1\n')
    assert.equal(preview.afterContent, 'export const value = 2\n')

    const rollback = await restoredService.rollbackFileChange(writeResult.change.changeId)
    assert.equal(rollback.rolledBack, true)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 1\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService restores when current content still matches the inverse state', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-domain-'))
  try {
    const service = createWorkspaceDomainService(rootPath)
    const filePath = join(rootPath, 'manual-rollback.ts')
    await writeFile(filePath, 'export const value = 1\n')

    const writeResult = await service.writeFile('manual-rollback.ts', 'export const value = 2\n', {
      overwrite: true,
    })
    assert.ok(writeResult.change)

    await writeFile(filePath, 'export const value = 1\n')

    const preview = await service.getFileChangePreview(writeResult.change.changeId)
    assert.equal(preview.rolledBack, true)

    const restore = await service.restoreFileChange(writeResult.change.changeId)
    assert.equal(restore.rolledBack, false)
    assert.equal(restore.alreadyRestored, false)
    assert.equal(await readFile(filePath, 'utf8'), 'export const value = 2\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
