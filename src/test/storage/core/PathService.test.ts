import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { WorkspaceInternalDirectoryNames } from '../../../shared/constants/workspaceVisibility'
import { storagePathService } from '../../../main/storage/core/PathService'

test('StoragePathService groups browser site workspaces under a hidden session directory', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-browser-workspaces-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)

    const browserRoot = storagePathService.getSessionBrowserWorkspacesDir('session-1')
    const docsWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://docs.openai.com/docs?id=1'
    )
    const docsWorkspaceSameOrigin = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'docs.openai.com/api-reference'
    )
    const apiWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://platform.openai.com/docs'
    )

    assert.equal(
      browserRoot,
      join(rootDir, 'session-1', WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES)
    )
    assert.ok(docsWorkspace.startsWith(`${browserRoot}/`))
    assert.equal(docsWorkspace, docsWorkspaceSameOrigin)
    assert.notEqual(docsWorkspace, apiWorkspace)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    await rm(rootDir, { recursive: true, force: true })
  }
})
