import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppError } from '../../../shared/error'
import { WorkspaceInternalDirectoryNames } from '../../../shared/constants/workspaceVisibility'
import { WorkspaceRootService } from '../../../main/domain/workspace/WorkspaceRootService'
import { storagePathService } from '../../../main/storage/core/PathService'

test('WorkspaceRootService blocks internal browser directories from normal workspace selection', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const browserRootPath = join(
      rootDir,
      'session-1',
      WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES,
      'docs-openai-com-a1b2c3d4'
    )

    assert.throws(
      () => service.addRoot('session-1', browserRootPath),
      (error: unknown) =>
        error instanceof AppError
        && error.code === 'PERMISSION'
        && error.message.includes('浏览器模式')
    )

    assert.throws(
      () => service.setActiveRoot('session-1', browserRootPath),
      (error: unknown) =>
        error instanceof AppError
        && error.code === 'PERMISSION'
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService can temporarily execute inside a per-site browser workspace', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const expectedBrowserRoot = storagePathService.getSessionBrowserSiteWorkspacePath(
      'session-1',
      'https://docs.openai.com/guides'
    )

    const activeRootInsideBrowserWorkspace = service.runWithBrowserWorkspace(
      'session-1',
      'https://docs.openai.com/api-reference',
      () => service.getExecutionRootPath('session-1')
    )

    assert.equal(activeRootInsideBrowserWorkspace, expectedBrowserRoot)
    assert.equal(service.getActiveRootPath('session-1'), join(rootDir, 'session-1'))
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService enters and leaves browser mode without changing the stored active root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const sessionRoot = join(rootDir, 'session-1')
    const browserContext = service.enterBrowserSiteContext('session-1', 'https://docs.openai.com/guides')

    assert.equal(service.isBrowserModeActive('session-1'), true)
    assert.deepEqual(service.getBrowserSiteContext('session-1'), browserContext)
    assert.equal(service.getActiveRootPath('session-1'), sessionRoot)
    assert.equal(service.getExecutionRootPath('session-1'), sessionRoot)

    service.clearBrowserSiteContext('session-1')

    assert.equal(service.isBrowserModeActive('session-1'), false)
    assert.equal(service.getBrowserSiteContext('session-1'), null)
    assert.equal(service.getExecutionRootPath('session-1'), sessionRoot)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService switches browser site workspaces without changing the global active root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const sessionRoot = join(rootDir, 'session-1')
    const firstSite = service.enterBrowserSiteContext('session-1', 'https://docs.openai.com/guides')
    const secondSite = service.enterBrowserSiteContext('session-1', 'https://platform.openai.com/docs')

    assert.notEqual(firstSite.workspaceRoot, secondSite.workspaceRoot)
    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://platform.openai.com/docs')
    assert.equal(service.getExecutionRootPath('session-1'), sessionRoot)
    assert.equal(service.getActiveRootPath('session-1'), sessionRoot)

    service.clearBrowserSiteContext('session-1')

    assert.equal(service.getExecutionRootPath('session-1'), sessionRoot)
    assert.equal(service.getActiveRootPath('session-1'), sessionRoot)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService keeps the same browser workspace for same-origin navigation while updating the current URL', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const firstPage = service.enterBrowserSiteContext('session-1', 'https://docs.openai.com/guides')
    const secondPage = service.enterBrowserSiteContext(
      'session-1',
      'https://docs.openai.com/api-reference'
    )

    assert.equal(firstPage.workspaceRoot, secondPage.workspaceRoot)
    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://docs.openai.com/api-reference')
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService keeps normal workspace execution separate from active browser site', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    service.addRoot('session-1', projectRoot)
    const browserContext = service.enterBrowserSiteContext('session-1', 'https://docs.openai.com')

    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)

    const browserExecutionRoot = service.runWithBrowserWorkspace(
      'session-1',
      browserContext.url,
      () => service.getExecutionRootPath('session-1')
    )

    assert.equal(browserExecutionRoot, browserContext.workspaceRoot)
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService forks worker session roots without sharing browser mode', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    service.addRoot('session-1', projectRoot)
    service.enterBrowserSiteContext('session-1', 'https://docs.openai.com')

    service.forkSessionContext('session-1', 'session-1::worker::a')

    assert.equal(service.getActiveRootPath('session-1::worker::a'), projectRoot)
    assert.equal(service.isBrowserModeActive('session-1'), true)
    assert.equal(service.isBrowserModeActive('session-1::worker::a'), false)
    assert.equal(service.getExecutionRootPath('session-1::worker::a'), projectRoot)

    service.enterBrowserSiteContext('session-1::worker::a', 'https://example.com')

    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://docs.openai.com')
    assert.equal(service.getBrowserSiteContext('session-1::worker::a')?.url, 'https://example.com')
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
