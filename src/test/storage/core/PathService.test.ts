import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { storagePathService } from '../../../main/storage/core/PathService'
import { StoragePaths } from '../../../shared/constants/storage'
import { WorkspaceInternalDirectoryNames } from '../../../shared/constants/workspaceVisibility'

test('StoragePathService keeps development Electron data under .data', () => {
  const originalNodeEnv = process.env.NODE_ENV

  try {
    process.env.NODE_ENV = 'development'

    assert.equal(
      storagePathService.getElectronUserDataDir(),
      join(process.cwd(), StoragePaths.DEV_ROOT_DIR, StoragePaths.ELECTRON_USER_DATA_DIR)
    )
    assert.equal(
      storagePathService.getLogsDir(),
      join(process.cwd(), StoragePaths.DEV_ROOT_DIR, StoragePaths.LOGS_DIR)
    )
  } finally {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }
  }
})

test('StoragePathService lets runtime targets reuse the host config directory', async () => {
  const configDir = await mkdtemp(join(tmpdir(), 'vela-runtime-config-'))
  const originalNodeEnv = process.env.NODE_ENV
  const originalRuntimeTarget = process.env.VELAROS_RUNTIME_TARGET
  const originalRuntimeConfig = process.env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR

  try {
    process.env.NODE_ENV = 'development'
    process.env.VELAROS_RUNTIME_TARGET = '1'
    process.env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR = configDir

    assert.equal(storagePathService.getConfigDir(), configDir)
  } finally {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }
    if (originalRuntimeTarget === undefined) {
      delete process.env.VELAROS_RUNTIME_TARGET
    } else {
      process.env.VELAROS_RUNTIME_TARGET = originalRuntimeTarget
    }
    if (originalRuntimeConfig === undefined) {
      delete process.env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR
    } else {
      process.env.VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR = originalRuntimeConfig
    }
    await rm(configDir, { recursive: true, force: true })
  }
})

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
    const bilibiliSearchWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://search.bilibili.com/all?keyword=test'
    )
    const bilibiliMainWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://www.bilibili.com/video/BV1'
    )
    const apiWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://example.org/docs'
    )
    const shopWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://shop.example.co.uk/products'
    )
    const accountWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://account.example.co.uk/settings'
    )
    const localWorkspace = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'localhost:3000'
    )
    const localWorkspaceSameOrigin = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://localhost:3000/dashboard'
    )

    assert.equal(
      browserRoot,
      join(rootDir, 'session-1', WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES)
    )
    assert.ok(docsWorkspace.startsWith(`${browserRoot}/`))
    assert.equal(docsWorkspace, docsWorkspaceSameOrigin)
    assert.equal(bilibiliSearchWorkspace, bilibiliMainWorkspace)
    assert.notEqual(docsWorkspace, apiWorkspace)
    assert.equal(shopWorkspace, accountWorkspace)
    assert.equal(localWorkspace, localWorkspaceSameOrigin)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    await rm(rootDir, { recursive: true, force: true })
  }
})
