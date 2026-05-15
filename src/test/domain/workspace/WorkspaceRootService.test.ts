import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { storagePathService } from '../../../main/storage/core/PathService'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'
import { WorkspaceInternalDirectoryNames } from '../../../shared/constants/workspaceVisibility'
import { AppError } from '../../../shared/error'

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
        error instanceof AppError &&
        error.code === 'PERMISSION' &&
        error.message.includes('浏览器模式')
    )

    assert.throws(
      () => service.setActiveRoot('session-1', browserRootPath),
      (error: unknown) => error instanceof AppError && error.code === 'PERMISSION'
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
    const browserContext = service.enterBrowserSiteContext(
      'session-1',
      'https://docs.openai.com/guides'
    )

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
    const secondSite = service.enterBrowserSiteContext('session-1', 'https://example.org/docs')

    assert.notEqual(firstSite.workspaceRoot, secondSite.workspaceRoot)
    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://example.org/docs')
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

test('WorkspaceRootService keeps the same browser workspace for same-site navigation while updating the current URL', async () => {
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
    const thirdPage = service.enterBrowserSiteContext(
      'session-1',
      'https://platform.openai.com/docs'
    )

    assert.equal(firstPage.workspaceRoot, secondPage.workspaceRoot)
    assert.equal(firstPage.workspaceRoot, thirdPage.workspaceRoot)
    assert.equal(
      service.getBrowserSiteContext('session-1')?.url,
      'https://platform.openai.com/docs'
    )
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

test('WorkspaceRootService can bind forked workers to an override root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const frontendRoot = join(rootDir, 'frontend')
    const backendRoot = join(rootDir, 'backend')

    service.addRoot('session-1', frontendRoot)
    service.enterBrowserSiteContext('session-1', 'https://docs.openai.com')
    service.forkSessionContext('session-1', 'session-1::worker::backend', {
      activeRootOverride: backendRoot,
    })

    assert.equal(service.getActiveRootPath('session-1'), frontendRoot)
    assert.equal(service.getActiveRootPath('session-1::worker::backend'), backendRoot)
    assert.equal(service.isBrowserModeActive('session-1::worker::backend'), false)
    assert.equal(
      service.hasWorkspaceMutationAuthorization('session-1::worker::backend', backendRoot),
      true
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService deletes forked worker session workspaces with the parent session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    service.forkSessionContext('session-1', 'session-1::team-worker::mutate')
    service.forkSessionContext('session-1::team-worker::mutate', 'session-1::team-worker::verify')

    const parentWorkspace = storagePathService.getSessionWorkspacePath('session-1')
    const mutateWorkspace = storagePathService.getSessionWorkspacePath(
      'session-1::team-worker::mutate'
    )
    const verifyWorkspace = storagePathService.getSessionWorkspacePath(
      'session-1::team-worker::verify'
    )

    await Promise.all(
      [parentWorkspace, mutateWorkspace, verifyWorkspace].map((path) =>
        mkdir(path, { recursive: true })
      )
    )

    assert.equal(existsSync(parentWorkspace), true)
    assert.equal(existsSync(mutateWorkspace), true)
    assert.equal(existsSync(verifyWorkspace), true)

    await service.deleteSession('session-1')

    assert.equal(existsSync(parentWorkspace), false)
    assert.equal(existsSync(mutateWorkspace), false)
    assert.equal(existsSync(verifyWorkspace), false)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService treats the session workspace as pre-authorized for switch and mutation', async () => {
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
    const sessionChild = join(sessionRoot, 'drafts')
    const projectRoot = join(rootDir, 'project')

    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', sessionRoot), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', sessionRoot), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', sessionChild), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', sessionChild), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectRoot), false)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectRoot), false)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService does not auto-bind runtime target cwd for a fresh chat session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalRuntimeTarget = process.env.VELAROS_RUNTIME_TARGET

  try {
    process.env.VELAROS_RUNTIME_TARGET = '1'
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const service = new WorkspaceRootService()
    const sessionRoot = join(rootDir, 'session-1')
    const roots = service.listRoots('session-1')

    assert.equal(service.getActiveRootPath('session-1'), sessionRoot)
    assert.equal(service.hasActiveProjectRoot('session-1'), false)
    assert.deepEqual(
      roots.map((entry) => [entry.path, entry.source, entry.active]),
      [[sessionRoot, 'session', true]]
    )
  } finally {
    if (originalRuntimeTarget === undefined) {
      delete process.env.VELAROS_RUNTIME_TARGET
    } else {
      process.env.VELAROS_RUNTIME_TARGET = originalRuntimeTarget
    }
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService stores workspace authorizations per session and copies them to workers', async () => {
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
    const projectChild = join(projectRoot, 'src')

    service.grantWorkspaceSwitchAuthorization('session-1', projectRoot)
    service.grantWorkspaceMutationAuthorization('session-1', projectRoot)
    service.forkSessionContext('session-1', 'session-1::worker::a')

    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectRoot), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectRoot), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectChild), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectChild), true)
    assert.equal(
      service.resolveWorkspaceAuthorizationRootPath('session-1', projectChild),
      projectRoot
    )
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1::worker::a', projectRoot), true)
    assert.equal(
      service.hasWorkspaceMutationAuthorization('session-1::worker::a', projectRoot),
      true
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService authorizes user-selected workspace roots for the session', async () => {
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
    const projectChild = join(projectRoot, 'src')

    service.addRoot('session-1', projectRoot)

    assert.equal(service.getActiveRootPath('session-1'), projectRoot)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectRoot), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectRoot), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectChild), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectChild), true)
    assert.equal(service.isWorkspaceRootRegistered('session-1', projectRoot), true)
    assert.equal(service.isWorkspaceRootRegistered('session-1', projectChild), false)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
