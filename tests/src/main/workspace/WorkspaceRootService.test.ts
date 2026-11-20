import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { WorkspaceRootService } from '@main/application/services/WorkspaceRootService'
import { type WorkspaceRootServiceOptions } from '@main/domain/types/WorkspacesTypes'

async function createFixture(overrides: Partial<WorkspaceRootServiceOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-roots-'))
  const directories = {
    recentProjectsPath: join(root, 'recent-projects.json'),
    sessionPath: (id: string) => join(root, 'members', id),
    scratchPath: (id: string) => join(root, 'members', id, 'workspace'),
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

void test('the overview carries the browser site the session is on', async () => {
  const site = { url: 'https://example.com/', workspaceRoot: '/sites/example.com' }
  const fixture = await createFixture({
    browserSite: (sessionId) => (sessionId === 'browser-member' ? site : null),
  })
  try {
    assert.deepEqual(fixture.service.getOverview('browser-member').browserSiteContext, site)
    assert.equal(fixture.service.getOverview('member').browserSiteContext, null)
  } finally {
    await fixture.close()
  }
})

void test('recent projects persist across sessions and restart, deduplicate and survive unbinding', async () => {
  const fixture = await createFixture()
  const first = join(fixture.root, 'first')
  const second = join(fixture.root, 'second')
  await mkdir(first)
  await mkdir(second)
  try {
    fixture.service.addRoot('first-session', first)
    fixture.service.addRoot('second-session', second)
    fixture.service.addRoot('second-session', first)
    assert.deepEqual(fixture.service.listRecentProjects(), [first, second])
    fixture.service.removeRoot('second-session', first)
    const restarted = new WorkspaceRootService({ directories: fixture.directories })
    try {
      assert.deepEqual(restarted.listRecentProjects(), [first, second])
      await rm(second, { recursive: true })
      assert.deepEqual(restarted.listRecentProjects(), [first])
    } finally {
      await restarted.close()
    }
  } finally {
    await fixture.close()
  }
})

void test('overview reads do not materialize scratch; execution creates only the selected member directory', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    assert.equal(service.getActiveRootPath('member'), null)
    assert.deepEqual(service.getOverview('member'), {
      projectRoots: [],
      activeProjectRoot: null,
      browserSiteContext: null,
    })
    assert.equal(existsSync(directories.sessionPath('member')), false)
    assert.equal(service.getExecutionRootPath('member'), directories.scratchPath('member'))
    assert.equal(existsSync(directories.scratchPath('member')), true)
    assert.equal(existsSync(join(directories.sessionPath('member'), 'archive')), false)
    assert.equal(existsSync(directories.sessionPath('other')), false)
  } finally {
    await fixture.close()
  }
})

void test('项目选择不改变会话执行目录及其相对路径', async () => {
  const fixture = await createFixture()
  const { service, root, directories } = fixture
  try {
    const first = join(root, 'first')
    const second = join(root, 'second')
    await mkdir(first)
    service.addRoot('member', first)
    service.addRoot('member', second, { activate: false })
    assert.equal(service.getExecutionRootPath('member'), directories.scratchPath('member'))
    assert.equal(
      service.resolveWorkspaceRootPath('member', 'src/a.ts'),
      join(directories.scratchPath('member'), 'src/a.ts')
    )
    const absolute = join(root, 'absolute', 'file')
    assert.equal(service.resolveWorkspaceRootPath('member', absolute), absolute)
    assert.equal(
      service.resolveWorkspaceRootPath('member', '  '),
      directories.scratchPath('member')
    )
    assert.deepEqual(
      service.getOverview('member').projectRoots.map(({ path, active, exists }) => ({
        path,
        active,
        exists,
      })),
      [
        { path: first, active: true, exists: true },
        { path: second, active: false, exists: false },
      ]
    )
    service.removeRoot('member', first)
    assert.equal(service.getOverview('member').activeProjectRoot, null)
    assert.equal(service.getExecutionRootPath('member'), directories.scratchPath('member'))
    assert.equal(
      service.resolveWorkspaceRootPath('member', 'notes.md'),
      join(directories.scratchPath('member'), 'notes.md')
    )
  } finally {
    await fixture.close()
  }
})

void test('损坏的项目绑定保留原件并报告错误，不阻止固定执行目录使用', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    await mkdir(directories.sessionPath('member'), { recursive: true })
    const resourcesPath = join(directories.sessionPath('member'), 'resources.json')
    await writeFile(resourcesPath, '{broken bindings')
    assert.equal(service.getExecutionRootPath('member'), directories.scratchPath('member'))
    assert.equal(
      service.resolveWorkspaceRootPath('member', 'notes.md'),
      join(directories.scratchPath('member'), 'notes.md')
    )
    assert.throws(() => service.getOverview('member'))
    assert.throws(() => service.addRoot('member', join(fixture.root, 'project')))
    assert.equal(await readFile(resourcesPath, 'utf8'), '{broken bindings')
  } finally {
    await fixture.close()
  }
})

void test('known-root queries never create a session and only confirm roots that still exist', async () => {
  const fixture = await createFixture()
  const { service, root } = fixture
  try {
    const project = join(root, 'project')
    assert.equal(service.hasKnownUserRoot('member', project), false)
    assert.equal(service.getKnownActiveProjectRootPath('member'), null)
    service.addRoot('member', project)
    assert.equal(service.hasKnownUserRoot('member', project), false)
    assert.equal(service.getKnownActiveProjectRootPath('member'), null)
    await mkdir(project)
    assert.equal(service.hasKnownUserRoot('member', `${project}/`), true)
    assert.equal(service.getKnownActiveProjectRootPath('member'), project)
    assert.equal(service.hasKnownUserRoot('member', join(project, 'nested')), false)
  } finally {
    await fixture.close()
  }
})

void test('项目绑定在重启后恢复，移除绑定只更新资源配置', async () => {
  const fixture = await createFixture()
  try {
    const first = join(fixture.root, 'first')
    const second = join(fixture.root, 'second')
    await mkdir(first)
    await writeFile(join(first, 'keep.txt'), '用户内容')
    fixture.service.addRoot('member', first)
    fixture.service.addRoot('member', second, { activate: false })
    await fixture.service.close()
    const reopened = new WorkspaceRootService({ directories: fixture.directories })
    try {
      assert.deepEqual(
        reopened.getOverview('member').projectRoots.map(({ path }) => path),
        [first, second]
      )
      assert.equal(reopened.getOverview('member').activeProjectRoot, first)
      reopened.removeRoot('member', first)
      assert.equal(reopened.getOverview('member').activeProjectRoot, null)
      assert.equal(await readFile(join(first, 'keep.txt'), 'utf8'), '用户内容')
      assert.equal(existsSync(fixture.directories.scratchPath('member')), false)
      assert.deepEqual(
        JSON.parse(
          await readFile(join(fixture.directories.sessionPath('member'), 'resources.json'), 'utf8')
        ).projectRoots,
        [second]
      )
    } finally {
      await reopened.close()
    }
  } finally {
    await fixture.close()
  }
})

void test('root notifications cannot let a consumer mutate another consumer state', async () => {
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
    service.removeRoot('member', join(root, 'project'))
    assert.deepEqual(events, [['member'], ['member']])
  } finally {
    await fixture.close()
  }
})

void test('managed member directories cannot be selected as project roots', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    for (const directory of [
      directories.sessionPath('member'),
      directories.scratchPath('member'),
      join(directories.sessionPath('member'), 'archive'),
    ])
      assert.throws(() => service.addRoot('member', directory), /不能作为项目/u)
    assert.deepEqual(service.getOverview('member').projectRoots, [])
  } finally {
    await fixture.close()
  }
})

void test('deletion shares a receipt, revokes admission immediately, and preserves user project files', async () => {
  const deleted: string[] = []
  const fixture = await createFixture({ onSessionDeleted: (id) => deleted.push(id) })
  const { service, root, directories } = fixture
  try {
    const project = join(root, 'project')
    await mkdir(project)
    await writeFile(join(project, 'file.txt'), '用户内容')
    service.addRoot('member', project)
    await mkdir(directories.scratchPath('member'), { recursive: true })
    const deleting = service.deleteSession('member')
    assert.equal(service.deleteSession('member'), deleting)
    assert.throws(() => service.getActiveRootPath('member'), /正在关闭/u)
    assert.equal(service.getKnownActiveProjectRootPath('member'), null)
    assert.equal(service.hasKnownUserRoot('member', project), false)
    await deleting
    assert.deepEqual(deleted, ['member'])
    assert.equal(existsSync(directories.sessionPath('member')), false)
    assert.equal(await readFile(join(project, 'file.txt'), 'utf8'), '用户内容')
    assert.equal(service.getActiveRootPath('member'), null, 'a new session starts unbound')
  } finally {
    await fixture.close()
  }
})

void test('a failed deletion reports failure and retains the persisted resource configuration', async () => {
  const fixture = await createFixture()
  const { root, directories } = fixture
  const failure = new Error('injected directory failure')
  let failing = false
  const deleted: string[] = []
  const service = new WorkspaceRootService({
    onSessionDeleted: (id) => deleted.push(id),
    directories: {
      ...directories,
      sessionPath: (id) => {
        if (id === 'bad' && failing) throw failure
        return directories.sessionPath(id)
      },
    },
  })
  try {
    service.addRoot('bad', join(root, 'project'))
    failing = true
    await assert.rejects(service.deleteSession('bad'), (error) => error === failure)
    assert.deepEqual(deleted, [])
    failing = false
    assert.equal(service.getActiveRootPath('bad'), join(root, 'project'))
  } finally {
    await service.close()
    await fixture.close()
  }
})

void test('close seals bindings and waits for in-flight deletion without deleting unrelated member storage', async () => {
  const fixture = await createFixture()
  const { service, directories } = fixture
  try {
    service.getExecutionRootPath('deleting')
    service.getExecutionRootPath('retained')
    const deleting = service.deleteSession('deleting')
    const closed = service.close()
    assert.equal(service.close(), closed)
    assert.throws(() => service.getActiveRootPath('new'), /正在关闭/u)
    assert.throws(() => service.addProjectRootsListener(() => {}), /正在关闭/u)
    await Promise.all([closed, deleting])
    assert.equal(existsSync(directories.sessionPath('deleting')), false)
    assert.equal(existsSync(directories.scratchPath('retained')), true)
  } finally {
    await fixture.close()
  }
})

void test('scratch materialization errors reach the caller before a command can use an invalid cwd', async () => {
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
