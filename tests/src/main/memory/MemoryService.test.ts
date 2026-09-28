import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { MemoryService } from '@main/application/services/MemoryService'

let root: string
let enabled = true
let service: MemoryService

const note = {
  id: 'reply-style',
  type: 'user',
  title: '汇报用中文',
  description: '写给用户的文字都用中文，先给结论',
  content: '写给用户的文字一律用中文。',
} as const

before(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-memory-')))
  service = new MemoryService({ root, enabled: () => enabled })
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

void describe('memory service', () => {
  void test('a project session gets its own scope and sees what was saved in it', async () => {
    const first = await service.forRun({ space: 'project', workspace: '/work/app' })
    assert.ok(first)
    await first.scope.save(note)

    const next = await service.forRun({ space: 'project', workspace: '/work/app' })
    assert.match(JSON.stringify(await next?.scope.list()), /汇报用中文/)
    const other = await service.forRun({ space: 'project', workspace: '/work/other' })
    assert.doesNotMatch(JSON.stringify(await other?.scope.list()), /汇报用中文/)
  })

  void test('system sessions share one scope', async () => {
    const one = await service.forRun({ space: 'system', workspace: '/data/sessions/a/workspace' })
    await one?.scope.save({ ...note, id: 'shared-note', title: '共用的记忆' })

    const two = await service.forRun({ space: 'system', workspace: '/data/sessions/b/workspace' })
    assert.match(JSON.stringify(await two?.scope.list()), /共用的记忆/)
  })

  void test('browser sessions share one scope per site, the same split as the site workspace', async () => {
    const docs = await service.forRun({ space: 'browser', site: 'https://docs.example.com/guide' })
    await docs?.scope.save({ ...note, id: 'site-note', title: '这个站点要先登录' })

    const home = await service.forRun({ space: 'browser', site: 'https://www.example.com/' })
    assert.match(JSON.stringify(await home?.scope.list()), /这个站点要先登录/)
    const other = await service.forRun({ space: 'browser', site: 'https://other.org/' })
    assert.doesNotMatch(JSON.stringify(await other?.scope.list()), /这个站点要先登录/)
    const local = await service.forRun({ space: 'browser', site: 'http://localhost:5173/app' })
    assert.doesNotMatch(JSON.stringify(await local?.scope.list()), /这个站点要先登录/)
    assert.deepEqual(
      (await service.listScopes())
        .map((scope) => scope.scope)
        .filter((scope) => scope.startsWith('site:')),
      ['site:example.com']
    )
  })

  void test('a browser session off any site, a project without a workspace and a disabled switch get none', async () => {
    assert.equal(await service.forRun({ space: 'browser' }), undefined)
    assert.equal(await service.forRun({ space: 'project' }), undefined)
    assert.equal(await service.forRun({ space: undefined, workspace: '/work/app' }), undefined)
    enabled = false
    try {
      assert.equal(await service.forRun({ space: 'system' }), undefined)
    } finally {
      enabled = true
    }
  })

  void test('the settings page lists scopes and entries and can delete one', async () => {
    const scopes = await service.listScopes()
    assert.deepEqual(scopes.map((scope) => scope.scope).sort(), [
      'project:/work/app',
      'site:example.com',
      'system',
    ])

    const [entry] = await service.listEntries('project:/work/app')
    assert.equal(entry?.content, note.content)
    assert.deepEqual(await service.removeEntry('project:/work/app', note.id), { removed: true })
    assert.deepEqual(await service.removeEntry('project:/work/app', note.id), { removed: false })
    assert.deepEqual(await service.listEntries('project:/work/app'), [])
  })

  void test('a stray file at the root does not hide the scopes', async () => {
    await writeFile(join(root, '.DS_Store'), 'finder')
    assert.deepEqual((await service.listScopes()).map((scope) => scope.scope).sort(), [
      'site:example.com',
      'system',
    ])
  })
})
