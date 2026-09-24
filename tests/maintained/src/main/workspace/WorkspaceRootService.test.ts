import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { WorkspaceRootService } from '@main/platform/application/services/WorkspaceRootService'
import { type WorkspaceRootServiceOptions } from '@main/platform/domain/types/WorkspacesTypes'

async function createFixture(overrides: Partial<WorkspaceRootServiceOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-roots-'))
  const directories = {
    sessionPath: (id: string) => join(root, 'members', id),
    scratchPath: (id: string) => join(root, 'members', id, 'workspace'),
    browserPath: (url: string) => join(root, 'sites', new URL(url).hostname),
  }
  const service = new WorkspaceRootService({ directories, ...overrides })
  return {
    root,
    service,
    directories,
    async close() {
      await service.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('overview reads do not materialize scratch; execution creates only the selected member directory', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    assert.equal(service.getCurrentSessionId(), null)
    assert.equal(service.getActiveRootPath('member'), null)
    assert.equal(service.resolveWorkspaceRootState('member').executionRoot.kind, 'system')
    assert.deepEqual(service.listRoots('member'), [])
    assert.equal(existsSync(directories.sessionPath('member')), false)
    await service.runWithSessionContext('member', async () => {
      await Promise.resolve()
      assert.equal(service.getCurrentSessionId(), 'member')
      assert.equal(service.getExecutionRootPath(), directories.scratchPath('member'))
    })
    assert.equal(existsSync(directories.scratchPath('member')), true)
    assert.equal(existsSync(join(directories.sessionPath('member'), 'archive')), false)
    assert.equal(service.getCurrentSessionId(), null)
  } finally {
    await fixture.close()
  }
})

test('parallel scopes and nested sandbox overrides do not mutate the registered project binding', async () => {
  const fixture = await createFixture()
  const { service, root } = fixture
  try {
    const project = join(root, 'project')
    service.addRoot('member', project)
    const entered = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const override = service.runWithRootOverride('member', 'branch', async () => {
      service.bindCurrentAgentSurface('workbench-ai')
      entered.resolve()
      await released.promise
      assert.equal(service.getExecutionRootPath(), join(project, 'branch'))
      assert.equal(service.getCurrentAgentSurfaceId(), 'workbench-ai')
      service.runWithSandboxRoot('member', join(root, 'sandbox'), () => {
        assert.equal(service.resolveWorkspaceRootState().executionRoot.kind, 'sandbox')
        assert.equal(service.getActiveRootPath(), join(project, 'branch'))
      })
      assert.equal(service.getExecutionRootPath(), join(project, 'branch'))
    })
    await entered.promise
    await service.runWithSessionContext('member', async () => {
      await Promise.resolve()
      assert.equal(service.getActiveRootPath(), project)
      assert.equal(service.getCurrentAgentSurfaceId(), null)
    })
    released.resolve()
    await override
    assert.equal(service.getActiveRootPath('member'), project)
  } finally {
    await fixture.close()
  }
})

test('ordinary scopes see external browser navigation while an explicit site scope remains pinned', async () => {
  const fixture = await createFixture({ getBrowserSearchEngine: () => 'bing' })
  const { service } = fixture
  try {
    assert.equal(
      new URL(service.enterBrowserSiteContext('member', 'workspace query').url).hostname,
      'www.bing.com'
    )
    service.enterBrowserSiteContext('member', 'https://first.example/')
    const entered = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const normal = service.runWithSessionContext('member', async () => {
      entered.resolve()
      await released.promise
      assert.equal(service.getBrowserSiteContext()?.url, 'https://next.example/')
    })
    await entered.promise
    service.enterBrowserSiteContext('member', 'https://next.example/')
    released.resolve()
    await normal
    const clearEntered = Promise.withResolvers<void>()
    const clearReleased = Promise.withResolvers<void>()
    const clearing = service.runWithSessionContext('member', async () => {
      clearEntered.resolve()
      await clearReleased.promise
      assert.equal(service.getBrowserSiteContext(), null)
      assert.equal(service.isBrowserModeActive(), false)
    })
    await clearEntered.promise
    service.clearBrowserSiteContext('member')
    clearReleased.resolve()
    await clearing
    const siteEntered = Promise.withResolvers<void>()
    const siteReleased = Promise.withResolvers<void>()
    const pinned = service.runWithBrowserWorkspace(
      'member',
      'https://pinned.example/',
      async () => {
        siteEntered.resolve()
        await siteReleased.promise
        assert.equal(service.getBrowserSiteContext()?.url, 'https://pinned.example/')
        assert.equal(service.resolveWorkspaceRootState().executionRoot.kind, 'browser')
        service.enterBrowserSiteContext('member', 'https://current.example/')
        assert.equal(service.getBrowserSiteContext()?.url, 'https://pinned.example/')
        service.clearBrowserSiteContext('member')
        assert.equal(service.getBrowserSiteContext()?.url, 'https://pinned.example/')
      }
    )
    await siteEntered.promise
    service.clearBrowserSiteContext('member')
    siteReleased.resolve()
    await pinned
    assert.equal(service.getBrowserSiteContext('member'), null)
  } finally {
    await fixture.close()
  }
})

test('browser snapshots and root notifications cannot let a consumer mutate another consumer state', async () => {
  const fixture = await createFixture()
  const { service, root } = fixture
  try {
    const events: string[][] = []
    const unsubscribe = service.addProjectRootsListener((event) => {
      event.sessionIds.length = 0
    })
    service.addProjectRootsListener((event) => {
      events.push(event.sessionIds)
    })
    service.addProjectRootsListener(() => {
      throw new Error('observer failure')
    })
    service.addRoot('member', join(root, 'project'))
    assert.deepEqual(events, [['member']])
    unsubscribe()
    const context = service.enterBrowserSiteContext('member', 'https://example.com/')
    context.url = 'https://mutated.example/'
    const snapshot = service.getBrowserSiteContext('member')!
    snapshot.url = 'https://another.example/'
    assert.equal(service.getBrowserSiteContext('member')?.url, 'https://example.com/')
    const browserEvents: string[] = []
    const unsubscribeSite = service.addBrowserSiteListener((event) => {
      browserEvents.push(event.sessionId)
    })
    service.clearBrowserSiteContext('member')
    unsubscribeSite()
    service.enterBrowserSiteContext('member', 'https://last.example/')
    assert.deepEqual(browserEvents, ['member'])
  } finally {
    await fixture.close()
  }
})

test('authorization revocation uses path segments and managed member directories cannot be selected', async () => {
  const fixture = await createFixture()
  const { service, root, directories } = fixture
  try {
    const project = join(root, 'project')
    service.addRoot('member', project)
    service.grantWorkspaceSwitchAuthorization('member', join(project, 'nested'))
    service.grantProjectMutationAuthorization('member', join(project, 'nested'))
    assert.equal(service.hasProjectMutationAuthorization('member', join(project, 'file.ts')), true)
    assert.equal(
      service.hasProjectMutationAuthorization('member', `${project}-other/file.ts`),
      false
    )
    assert.equal(
      service.resolveProjectAuthorizationRootPath('member', join(project, 'nested', 'file.ts')),
      join(project, 'nested')
    )
    service.removeRoot('member', project)
    assert.equal(service.hasWorkspaceSwitchAuthorization('member', join(project, 'nested')), false)
    assert.equal(service.hasProjectMutationAuthorization('member', join(project, 'nested')), false)
    assert.equal(
      service.hasProjectMutationAuthorization('member', directories.scratchPath('member')),
      true
    )
    for (const directory of [
      directories.sessionPath('member'),
      directories.scratchPath('member'),
      join(directories.sessionPath('member'), 'archive'),
    ])
      assert.throws(() => service.addRoot('member', directory), /不能作为项目/u)
  } finally {
    await fixture.close()
  }
})

test('forks inherit requested state, own their scratch, and reparent without deleting the new family', async () => {
  const fixture = await createFixture()
  const { service, root, directories } = fixture
  try {
    service.addRoot('parent', join(root, 'project'))
    service.enterBrowserSiteContext('parent', 'https://example.com/')
    service.forkSessionContext('parent', 'child', { inheritBrowserContext: true })
    assert.equal(service.getActiveRootPath('child'), join(root, 'project'))
    assert.equal(service.getSystemWorkspaceRootPath('child'), directories.scratchPath('child'))
    assert.equal(service.getBrowserSiteContext('child')?.url, 'https://example.com/')
    service.forkSessionContext('other', 'child')
    assert.equal(service.getBrowserSiteContext('child'), null)
    await service.deleteSession('parent')
    assert.deepEqual(service.listSessionIds().sort(), ['child', 'other'])
    await service.deleteSession('other')
    assert.deepEqual(service.listSessionIds(), [])
  } finally {
    await fixture.close()
  }
})

test('self forks and parent cycles are rejected before changing the session tree', async () => {
  const fixture = await createFixture()
  const { service } = fixture
  try {
    assert.throws(() => service.forkSessionContext('a', 'a'), /自身/u)
    assert.deepEqual(service.listSessionIds(), [])
    service.forkSessionContext('a', 'b')
    service.forkSessionContext('b', 'c')
    assert.throws(() => service.forkSessionContext('c', 'a'), /后代/u)
    await service.deleteSession('a')
    assert.deepEqual(service.listSessionIds(), [])
  } finally {
    await fixture.close()
  }
})

test('deletion shares a receipt, revokes descendants immediately, and preserves user project files', async () => {
  const fixture = await createFixture()
  const { service, root, directories } = fixture
  try {
    const project = join(root, 'project')
    await mkdir(project)
    await writeFile(join(project, 'file.txt'), '用户内容')
    service.addRoot('parent', project)
    service.forkSessionContext('parent', 'child')
    await mkdir(directories.scratchPath('parent'), { recursive: true })
    await mkdir(directories.scratchPath('child'), { recursive: true })
    const deleting = service.deleteSession('parent')
    assert.equal(service.deleteSession('parent'), deleting)
    assert.throws(() => service.getActiveRootPath('parent'), /正在关闭/u)
    assert.throws(() => service.getActiveRootPath('child'), /正在关闭/u)
    assert.throws(() => service.forkSessionContext('other', 'child'), /正在关闭/u)
    assert.equal(service.getKnownActiveProjectRootPath('parent'), null)
    await deleting
    assert.deepEqual(service.listSessionIds(), [])
    assert.equal(existsSync(directories.sessionPath('parent')), false)
    assert.equal(existsSync(directories.sessionPath('child')), false)
    assert.equal(await readFile(join(project, 'file.txt'), 'utf8'), '用户内容')
  } finally {
    await fixture.close()
  }
})

test('a scope from a deleted generation cannot read or mutate a newly bound session with the same id', async () => {
  const fixture = await createFixture()
  const { service, root } = fixture
  try {
    service.addRoot('member', join(root, 'first'))
    const entered = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const oldRun = service.runWithSessionContext('member', async () => {
      entered.resolve()
      await released.promise
      assert.throws(() => service.getCurrentSessionId(), /失效/u)
      assert.throws(() => service.getExecutionRootPath(), /失效/u)
      assert.throws(() => service.getBrowserSiteContext(), /失效/u)
      assert.throws(() => service.addRoot('member', join(root, 'late')), /失效/u)
    })
    await entered.promise
    await service.deleteSession('member')
    service.addRoot('member', join(root, 'new'))
    released.resolve()
    await oldRun
    assert.equal(service.getActiveRootPath('member'), join(root, 'new'))
  } finally {
    await fixture.close()
  }
})

test('a failing child cleanup does not prevent its siblings or parent from being cleaned', async () => {
  const fixture = await createFixture()
  const { root, directories } = fixture
  const failure = new Error('injected directory failure')
  const service = new WorkspaceRootService({
    directories: {
      ...directories,
      sessionPath: (id) => {
        if (id === 'bad') throw failure
        return directories.sessionPath(id)
      },
    },
  })
  try {
    service.forkSessionContext('parent', 'bad')
    service.forkSessionContext('parent', 'good')
    await mkdir(directories.scratchPath('parent'), { recursive: true })
    await mkdir(directories.scratchPath('good'), { recursive: true })
    await assert.rejects(service.deleteSession('parent'), AggregateError)
    assert.deepEqual(service.listSessionIds(), [])
    assert.equal(existsSync(join(root, 'members', 'parent')), false)
    assert.equal(existsSync(join(root, 'members', 'good')), false)
  } finally {
    await service.close()
    await fixture.close()
  }
})

test('close seals bindings and waits for in-flight deletion without deleting unrelated member storage', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    service.getExecutionRootPath('deleting')
    service.getExecutionRootPath('retained')
    const deleting = service.deleteSession('deleting')
    const closed = service.close()
    assert.equal(service.close(), closed)
    assert.throws(() => service.getActiveRootPath('new'), /正在关闭/u)
    assert.throws(() => service.addBrowserSiteListener(() => {}), /正在关闭/u)
    await Promise.all([closed, deleting])
    assert.equal(existsSync(directories.sessionPath('deleting')), false)
    assert.equal(existsSync(directories.scratchPath('retained')), true)
    assert.deepEqual(service.listSessionIds(), [])
  } finally {
    await fixture.close()
  }
})

test('scratch materialization errors reach the caller before a command can use an invalid cwd', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    await mkdir(directories.sessionPath('member'), { recursive: true })
    await writeFile(directories.scratchPath('member'), '占用目录位置的文件')
    assert.throws(() => service.getExecutionRootPath('member'), /EEXIST/u)
  } finally {
    await fixture.close()
  }
})

test('session deletion revokes admission before listeners run and close awaits their cleanup', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  const release = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  try {
    service.getExecutionRootPath('member')
    let calls = 0
    service.addDeleteListener(async (id) => {
      calls++
      assert.equal(id, 'member')
      assert.throws(() => service.getExecutionRootPath(id), /关闭/u)
      entered.resolve()
      await release.promise
    })
    const deletion = service.deleteSession('member')
    assert.equal(service.deleteSession('member'), deletion)
    await entered.promise
    assert.equal(existsSync(directories.sessionPath('member')), true)
    let closed = false
    const closing = service.close().then(() => {
      closed = true
    })
    await Promise.resolve()
    assert.equal(closed, false)
    release.resolve()
    await deletion
    await closing
    assert.equal(calls, 1)
    assert.equal(existsSync(directories.sessionPath('member')), false)
  } finally {
    release.resolve()
    await fixture.close()
  }
})

test('overview uses the injected provider list and deletion notifies all owners despite one failure', async () => {
  const providers = [{ id: 'provider', label: 'Provider', description: 'host', capabilities: [] }]
  const fixture = await createFixture({ listProviders: () => providers })
  const { service, directories } = fixture
  try {
    assert.deepEqual(service.getOverview('member').providers, providers)
    service.getExecutionRootPath('member')
    const failure = new Error('owner failed')
    const received: string[] = []
    service.addDeleteListener(() => {
      throw failure
    })
    service.addDeleteListener((id) => {
      received.push(id)
    })
    await assert.rejects(
      service.deleteSession('member'),
      (error: unknown) => error instanceof AggregateError && error.errors.includes(failure)
    )
    assert.deepEqual(received, ['member'])
    assert.equal(existsSync(directories.sessionPath('member')), false)
    assert.deepEqual(service.listSessionIds(), [])
  } finally {
    await fixture.close()
  }
})
