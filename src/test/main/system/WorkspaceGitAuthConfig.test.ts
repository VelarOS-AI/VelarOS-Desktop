/**
 * @test-meta
 * title: 工作区 Git 鉴权配置
 * summary: 主进程 · System Git：验证远端 Git 操作会按本次调用配置和全局 Git 配置解析 Access Token/SSH 私钥。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'
import type { WorkspaceGitRemoteActionOptions } from '@velaros/core/types'

import { WorkspaceGitService } from '../../../main/system/service/WorkspaceGit'

function createWorkspaceGitService({
  globalGitConfig,
  githubCliAuthenticated = false,
  onRemoteAction,
}: {
  globalGitConfig: Record<string, unknown>
  githubCliAuthenticated?: boolean
  onRemoteAction: (options: WorkspaceGitRemoteActionOptions) => void
}): WorkspaceGitService {
  const rootPath = '/tmp/velaros-test-repo'

  return new WorkspaceGitService(
    {
      getOverview: () => ({
        activeWorkspaceRoot: rootPath,
        workspaceRoots: [
          {
            path: rootPath,
            active: true,
            exists: true,
            removable: false,
            source: WorkspaceRootSource.Project,
          },
        ],
      }),
    } as any,
    {
      runWithSessionContext: (_sessionId: string, callback: () => unknown) => callback(),
      runWithRootOverride: (_sessionId: string, _rootPath: string, callback: () => unknown) =>
        callback(),
    } as any,
    {
      updateCurrentGitBranch: async (options: WorkspaceGitRemoteActionOptions) => {
        onRemoteAction(options)
        return { action: 'update', branch: 'main', upstream: 'origin/main', output: '' }
      },
      getGitStatus: () => ({ branch: 'main', isClean: true }),
      listGitBranches: () => [{ name: 'main' }],
      getGitLineStats: () => ({ additions: 0, deletions: 0, changedFiles: 0, binaryFiles: 0 }),
    } as any,
    {
      systemConfig: { git: globalGitConfig },
    } as any,
    undefined,
    async () => githubCliAuthenticated
  )
}

test('WorkspaceGitService skips ssh options when GitHub CLI is authenticated', async () => {
  let remoteOptions: WorkspaceGitRemoteActionOptions = { privateKeyPath: 'unexpected' }
  const service = createWorkspaceGitService({
    globalGitConfig: {
      githubToken: '',
      privateKeyPath: '~/.ssh/id_ed25519',
      sshKeyPath: '',
    },
    githubCliAuthenticated: true,
    onRemoteAction: (options) => {
      remoteOptions = options
    },
  })

  await service.performWorkspaceGitAction('sess-a', 'update', {
    privateKeyPath: '~/.ssh/project_key',
  })

  assert.deepEqual(remoteOptions, {})
})

test('WorkspaceGitService falls back to global private key path for remote git actions', async () => {
  let remoteOptions: WorkspaceGitRemoteActionOptions = {}
  const service = createWorkspaceGitService({
    globalGitConfig: {
      githubToken: '',
      privateKeyPath: '~/.ssh/id_ed25519',
      sshKeyPath: '',
    },
    onRemoteAction: (options) => {
      remoteOptions = options
    },
  })

  await service.performWorkspaceGitAction('sess-a', 'update')

  assert.deepEqual(remoteOptions, { privateKeyPath: '~/.ssh/id_ed25519' })
})

test('WorkspaceGitService lets per-call private key override global github token', async () => {
  let remoteOptions: WorkspaceGitRemoteActionOptions = {}
  const service = createWorkspaceGitService({
    globalGitConfig: {
      githubToken: 'ghp_global_token',
      privateKeyPath: '',
      sshKeyPath: '',
    },
    onRemoteAction: (options) => {
      remoteOptions = options
    },
  })

  await service.performWorkspaceGitAction('sess-a', 'update', {
    privateKeyPath: '~/.ssh/project_key',
  })

  assert.deepEqual(remoteOptions, { privateKeyPath: '~/.ssh/project_key' })
})

test('WorkspaceGitService uses global github token before ssh config for remote git actions', async () => {
  let remoteOptions: WorkspaceGitRemoteActionOptions = {}
  const service = createWorkspaceGitService({
    globalGitConfig: {
      githubToken: 'ghp_global_token',
      privateKeyPath: '~/.ssh/id_ed25519',
      sshKeyPath: '',
    },
    onRemoteAction: (options) => {
      remoteOptions = options
    },
  })

  await service.performWorkspaceGitAction('sess-a', 'update')

  assert.deepEqual(remoteOptions, { githubToken: 'ghp_global_token' })
})

test('WorkspaceGitService lets per-call github token override GitHub CLI auth', async () => {
  let remoteOptions: WorkspaceGitRemoteActionOptions = {}
  const service = createWorkspaceGitService({
    globalGitConfig: {
      githubToken: '',
      privateKeyPath: '',
      sshKeyPath: '',
    },
    githubCliAuthenticated: true,
    onRemoteAction: (options) => {
      remoteOptions = options
    },
  })

  await service.performWorkspaceGitAction('sess-a', 'update', {
    githubToken: 'ghp_project_token',
  })

  assert.deepEqual(remoteOptions, { githubToken: 'ghp_project_token' })
})
