/**
 * @test-meta
 * title: 工作区根服务
 * summary: 领域 · 工作区：验证工作区根服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { AppError } from '@velaros/core/error'

import { storagePathService } from '../../../main/storage/core/PathService'
import { WorkspaceSessions } from '../../../main/system/domain/WorkspaceSession'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'

test('WorkspaceRootService blocks internal browser directories from normal workspace selection', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const browserRootPath = join(rootDir, 'session-1', 'browser', 'docs-openai-com-a1b2c3d4')

    assert.throws(
      () => service.addRoot('session-1', browserRootPath),
      (error: any) =>
        error instanceof AppError &&
        error.code === 'PERMISSION' &&
        error.message.includes('项目工作区')
    )

    assert.throws(
      () => service.setActiveRoot('session-1', browserRootPath),
      (error: any) => error instanceof AppError && error.code === 'PERMISSION'
    )
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService can temporarily execute inside a per-site browser workspace', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(
      service.getSystemWorkspaceRootPath('session-1'),
      join(rootDir, 'session-1', 'workspace')
    )
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService session state initialization does not create empty system workspaces', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) => {
      const dir = join(rootDir, sessionId, 'workspace')
      mkdirSync(dir, { recursive: true })
      return dir
    }

    const service = new WorkspaceRootService()

    assert.equal(
      service.getSystemWorkspaceRootPath('session-lazy'),
      join(rootDir, 'session-lazy', 'workspace')
    )
    assert.equal(existsSync(join(rootDir, 'session-lazy', 'workspace')), false)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService enters and leaves browser mode without changing the stored active root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const systemWorkspaceRoot = join(rootDir, 'session-1', 'workspace')
    const browserContext = service.enterBrowserSiteContext(
      'session-1',
      'https://docs.openai.com/guides'
    )

    assert.equal(service.isBrowserModeActive('session-1'), true)
    assert.deepEqual(service.getBrowserSiteContext('session-1'), browserContext)
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)

    service.clearBrowserSiteContext('session-1')

    assert.equal(service.isBrowserModeActive('session-1'), false)
    assert.equal(service.getBrowserSiteContext('session-1'), null)
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService treats bare browser words as search queries', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const browserContext = service.enterBrowserSiteContext('session-1', 'bili')
    const expectedSearchUrl = 'https://www.google.com/search?q=bili'

    assert.equal(browserContext.url, expectedSearchUrl)
    assert.equal(service.getBrowserSiteContext('session-1')?.url, expectedSearchUrl)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService clears active browser mode when selecting a project root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    await mkdir(projectRoot, { recursive: true })
    service.addRoot('session-1', projectRoot)
    service.enterBrowserSiteContext('session-1', 'https://docs.openai.com/guides')

    assert.equal(service.isBrowserModeActive('session-1'), true)

    service.setActiveRoot('session-1', projectRoot)

    assert.equal(service.isBrowserModeActive('session-1'), false)
    assert.equal(service.getBrowserSiteContext('session-1'), null)
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService switches browser site workspaces without changing the global active root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const systemWorkspaceRoot = join(rootDir, 'session-1', 'workspace')
    const firstSite = service.enterBrowserSiteContext('session-1', 'https://docs.openai.com/guides')
    const secondSite = service.enterBrowserSiteContext('session-1', 'https://example.org/docs')

    assert.notEqual(firstSite.workspaceRoot, secondSite.workspaceRoot)
    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://example.org/docs')
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)
    assert.equal(service.getActiveRootPath('session-1'), null)

    service.clearBrowserSiteContext('session-1')

    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)
    assert.equal(service.getActiveRootPath('session-1'), null)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService keeps the same browser workspace for same-site navigation while updating the current URL', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService keeps normal workspace execution separate from active browser site', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService honors explicit sessionId inside another session context', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const sessionOneRoot = join(rootDir, 'project-one')
    const sessionTwoRoot = join(rootDir, 'project-two')
    service.addRoot('session-1', sessionOneRoot)
    service.addRoot('session-2', sessionTwoRoot)

    const explicitSessionRoot = await service.runWithSessionContext('session-1', async () =>
      service.getActiveRootPath('session-2')
    )

    assert.equal(explicitSessionRoot, sessionTwoRoot)
    assert.equal(service.getActiveRootPath('session-1'), sessionOneRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService forks worker session roots without sharing browser mode', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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

    assert.equal(service.getBrowserSiteContext('session-1')?.url, 'https://docs.openai.com/')
    assert.equal(service.getBrowserSiteContext('session-1::worker::a')?.url, 'https://example.com/')
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService can bind forked workers to an override root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService deletes forked worker hidden system workspaces with the parent session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    service.forkSessionContext('session-1', 'session-1::team-worker::mutate')
    service.forkSessionContext('session-1::team-worker::mutate', 'session-1::team-worker::verify')

    const parentSystemWorkspace = storagePathService.getSessionScratchPath('session-1')
    const mutateSystemWorkspace = storagePathService.getSessionScratchPath(
      'session-1::team-worker::mutate'
    )
    const verifySystemWorkspace = storagePathService.getSessionScratchPath(
      'session-1::team-worker::verify'
    )

    await Promise.all(
      [parentSystemWorkspace, mutateSystemWorkspace, verifySystemWorkspace].map((path) =>
        mkdir(path, { recursive: true })
      )
    )

    assert.equal(existsSync(parentSystemWorkspace), true)
    assert.equal(existsSync(mutateSystemWorkspace), true)
    assert.equal(existsSync(verifySystemWorkspace), true)

    await service.deleteSession('session-1')

    assert.equal(existsSync(parentSystemWorkspace), false)
    assert.equal(existsSync(mutateSystemWorkspace), false)
    assert.equal(existsSync(verifySystemWorkspace), false)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService treats the hidden system workspace as mutation-only authorization', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const systemWorkspaceRoot = join(rootDir, 'session-1', 'workspace')
    const systemWorkspaceChild = join(systemWorkspaceRoot, 'drafts')
    const projectRoot = join(rootDir, 'project')

    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', systemWorkspaceRoot), false)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', systemWorkspaceRoot), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', systemWorkspaceChild), false)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', systemWorkspaceChild), true)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectRoot), false)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectRoot), false)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService keeps hidden system workspace separate from active project roots', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const systemWorkspaceRoot = join(rootDir, 'session-1', 'workspace')
    const projectRoot = join(rootDir, 'project')
    await mkdir(projectRoot, { recursive: true })

    assert.deepEqual(service.listRoots('session-1'), [])
    assert.equal(service.getSystemWorkspaceRootPath('session-1'), systemWorkspaceRoot)
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(service.getActiveRootKind('session-1'), 'detached')
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)

    const roots = service.addRoot('session-1', projectRoot)

    assert.deepEqual(roots.map((root) => root.source), ['project'])
    assert.equal(roots[0].path, projectRoot)
    assert.equal(service.getActiveRootPath('session-1'), projectRoot)

    service.removeRoot('session-1', projectRoot)

    assert.deepEqual(service.listRoots('session-1'), [])
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceSessions overview does not expose hidden shared space as active root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const rootService = new WorkspaceRootService()
    const sessions = new WorkspaceSessions(rootService)
    const projectRoot = join(rootDir, 'project')
    await mkdir(projectRoot, { recursive: true })

    assert.deepEqual(sessions.getOverview('session-1', []).workspaceRoots, [])
    assert.equal(sessions.getOverview('session-1', []).activeWorkspaceRoot, null)

    rootService.addRoot('session-1', projectRoot)

    assert.equal(sessions.getOverview('session-1', []).activeWorkspaceRoot, projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceSessions can switch back to the hidden system workspace without exposing it', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const rootService = new WorkspaceRootService()
    const sessions = new WorkspaceSessions(rootService)
    const projectRoot = join(rootDir, 'project')
    await mkdir(projectRoot, { recursive: true })

    sessions.addWorkspaceRoot('session-1', projectRoot)
    assert.equal(sessions.getOverview('session-1', []).activeWorkspaceRoot, projectRoot)

    const roots = sessions.setSystemWorkspaceActive('session-1')
    const overview = sessions.getOverview('session-1', [])

    assert.deepEqual(roots.map((root) => root.path), [projectRoot])
    assert.deepEqual(roots.map((root) => root.active), [false])
    assert.equal(overview.activeWorkspaceRoot, null)
    assert.deepEqual(overview.workspaceRoots.map((root) => root.source), ['project'])
    assert.equal(rootService.getActiveRootKind('session-1'), 'detached')
    assert.equal(
      rootService.getExecutionRootPath('session-1'),
      join(rootDir, 'session-1', 'workspace')
    )
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})


test('WorkspaceRootService stores workspace authorizations per session and copies them to workers', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService authorizes user-selected workspace roots for the session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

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
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService can add a workspace root without activating it', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectA = join(rootDir, 'project-a')
    const projectB = join(rootDir, 'project-b')

    service.addRoot('session-1', projectA)
    const roots = service.addRoot('session-1', projectB, { activate: false })

    assert.equal(service.getActiveRootPath('session-1'), projectA)
    assert.deepEqual(
      roots.map((root) => [root.path, root.active]),
      [
        [projectA, true],
        [projectB, false],
      ]
    )
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectB), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectB), true)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService reports affected session ids for root changes', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const affectedSessionIds: string[][] = []
    service.addWorkspaceRootsListener((event) => {
      affectedSessionIds.push(event.sessionIds)
    })

    service.addRoot('session-1', join(rootDir, 'project-a'))
    service.setActiveRoot('session-1', join(rootDir, 'project-b'))
    service.setSystemWorkspaceActive('session-1')

    assert.deepEqual(affectedSessionIds, [
      ['session-1'],
      ['session-1'],
      ['session-1'],
    ])
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService revokes user root authorization when the root is removed', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    const projectChild = join(projectRoot, 'src')
    service.addRoot('session-1', projectRoot)

    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectChild), true)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectChild), true)

    service.removeRoot('session-1', projectRoot)

    assert.equal(service.isWorkspaceRootRegistered('session-1', projectRoot), false)
    assert.equal(service.hasWorkspaceSwitchAuthorization('session-1', projectChild), false)
    assert.equal(service.hasWorkspaceMutationAuthorization('session-1', projectChild), false)
    assert.equal(service.getActiveRootPath('session-1'), null)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService resolves hidden system roots as execution-only fallbacks', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const systemWorkspaceRoot = join(rootDir, 'session-1', 'workspace')

    assert.deepEqual(service.resolveWorkspaceRootState('session-1'), {
      activeRoot: {
        path: null,
        kind: 'detached',
        source: 'none',
        reason: 'root-unavailable',
      },
      executionRoot: {
        path: systemWorkspaceRoot,
        kind: 'system',
        source: 'system-workspace',
        reason: 'system-workspace-fallback',
      },
    })
    assert.equal(service.getActiveRootPath('session-1'), null)
    assert.equal(service.getActiveRootKind('session-1'), 'detached')
    assert.equal(service.getExecutionRootPath('session-1'), systemWorkspaceRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService resolves project roots as active and execution roots', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    service.addRoot('session-1', projectRoot)

    assert.deepEqual(service.resolveWorkspaceRootState('session-1'), {
      activeRoot: {
        path: projectRoot,
        kind: 'project',
        source: 'active-root',
        reason: 'active-root-selected',
      },
      executionRoot: {
        path: projectRoot,
        kind: 'project',
        source: 'active-root',
        reason: 'active-root-selected',
      },
    })
    assert.equal(service.getActiveRootPath('session-1'), projectRoot)
    assert.equal(service.getActiveRootKind('session-1'), 'project')
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService resolves browser workspace overrides only for execution roots', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    const url = 'https://docs.openai.com/api-reference'
    const browserRoot = storagePathService.getSessionBrowserSiteWorkspacePath('session-1', url)
    service.addRoot('session-1', projectRoot)

    const resolution = service.runWithBrowserWorkspace('session-1', url, () =>
      service.resolveWorkspaceRootState('session-1')
    )

    assert.deepEqual(resolution, {
      activeRoot: {
        path: projectRoot,
        kind: 'project',
        source: 'active-root',
        reason: 'active-root-selected',
      },
      executionRoot: {
        path: browserRoot,
        kind: 'browser',
        source: 'browser-workspace',
        reason: 'browser-workspace-override',
      },
    })
    assert.equal(service.getActiveRootPath('session-1'), projectRoot)
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})


test('WorkspaceRootService can route execution through a sandbox root without changing active project root', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    const sandboxRoot = join(rootDir, 'project-sandbox')
    service.addRoot('session-1', projectRoot)

    const routed = service.runWithSandboxRoot('session-1', sandboxRoot, () => ({
      activeRoot: service.getActiveRootPath('session-1'),
      executionRoot: service.getExecutionRootPath('session-1'),
      resolution: service.resolveWorkspaceRootState('session-1'),
    }))

    assert.equal(routed.activeRoot, projectRoot)
    assert.equal(routed.executionRoot, sandboxRoot)
    assert.deepEqual(routed.resolution, {
      activeRoot: {
        path: projectRoot,
        kind: 'project',
        source: 'active-root',
        reason: 'active-root-selected',
      },
      executionRoot: {
        path: sandboxRoot,
        kind: 'sandbox',
        source: 'sandbox-root',
        reason: 'sandbox-root-override',
      },
    })
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService reports canonical roots after switching inside a sandbox scope', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-switch-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectA = join(rootDir, 'project-a')
    const projectB = join(rootDir, 'project-b')
    const sandboxRoot = join(rootDir, 'project-a-sandbox')
    service.addRoot('session-1', projectA)

    const switched = service.runWithSandboxRoot('session-1', sandboxRoot, () => {
      const roots = service.setActiveRoot('session-1', projectB)
      return {
        roots,
        activeRoot: service.getActiveRootPath('session-1'),
        listedRoots: service.listRoots('session-1'),
        executionRoot: service.getExecutionRootPath('session-1'),
      }
    })

    assert.equal(switched.activeRoot, projectB)
    assert.equal(switched.executionRoot, sandboxRoot)
    assert.deepEqual(
      switched.roots.map((root) => [root.path, root.active]),
      [
        [projectA, false],
        [projectB, true],
      ]
    )
    assert.deepEqual(
      switched.listedRoots.map((root) => [root.path, root.active]),
      [
        [projectA, false],
        [projectB, true],
      ]
    )
    assert.equal(service.getActiveRootPath('session-1'), projectB)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('WorkspaceRootService forks worker sessions with shared or isolated sandbox roots', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-root-'))
  const originalGetMemberSessionPath =
    storagePathService.getMemberSessionPath.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionScratchPath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionScratchDir.bind(storagePathService)

  try {
    storagePathService.getMemberSessionPath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionScratchPath = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')
    storagePathService.getSessionScratchDir = (sessionId: string) =>
      join(rootDir, sessionId, 'workspace')

    const service = new WorkspaceRootService()
    const projectRoot = join(rootDir, 'project')
    const parentSandboxRoot = join(rootDir, 'project-sandbox-parent')
    const isolatedSandboxRoot = join(rootDir, 'project-sandbox-child')
    service.addRoot('session-1', projectRoot)

    service.runWithSandboxRoot('session-1', parentSandboxRoot, () => {
      service.forkSessionContext('session-1', 'session-1::worker::shared', {
        inheritSandboxRoot: true,
      })
      service.forkSessionContext('session-1', 'session-1::worker::isolated', {
        sandboxRootOverride: isolatedSandboxRoot,
      })
    })

    assert.equal(
      service.getExecutionRootPath('session-1::worker::shared'),
      parentSandboxRoot
    )
    assert.equal(
      service.getExecutionRootPath('session-1::worker::isolated'),
      isolatedSandboxRoot
    )
    assert.equal(service.getExecutionRootPath('session-1'), projectRoot)
  } finally {
    storagePathService.getMemberSessionPath = originalGetMemberSessionPath
    storagePathService.getSessionScratchPath = originalGetSessionWorkspacePath
    storagePathService.getSessionScratchDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
