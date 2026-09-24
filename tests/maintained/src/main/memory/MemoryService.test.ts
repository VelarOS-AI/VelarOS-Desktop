import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { MemoryService } from '@main/platform/application/services/MemoryService'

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

describe('memory service', () => {
  test('a project session gets its own scope and sees what was saved in it', async () => {
    const first = await service.forRun({ space: 'project' }, '/work/app')
    assert.ok(first)
    await first.scope.save(note)

    const next = await service.forRun({ space: 'project' }, '/work/app')
    assert.match(next?.index ?? '', /汇报用中文/)
    const other = await service.forRun({ space: 'project' }, '/work/other')
    assert.doesNotMatch(other?.index ?? '', /汇报用中文/)
  })

  test('system sessions share one scope', async () => {
    const one = await service.forRun({ space: 'system' }, '/data/sessions/a/workspace')
    await one?.scope.save({ ...note, id: 'shared-note', title: '共用的记忆' })

    const two = await service.forRun({ space: 'system' }, '/data/sessions/b/workspace')
    assert.match(two?.index ?? '', /共用的记忆/)
  })

  test('browser and engine sessions, a project without a workspace and a disabled switch get none', async () => {
    assert.equal(await service.forRun({ space: 'browser' }, '/sites/example'), undefined)
    assert.equal(await service.forRun({ space: 'engine' }, '/work/app'), undefined)
    assert.equal(await service.forRun({ space: 'project' }, undefined), undefined)
    assert.equal(await service.forRun({}, '/work/app'), undefined)
    enabled = false
    try {
      assert.equal(await service.forRun({ space: 'system' }, undefined), undefined)
    } finally {
      enabled = true
    }
  })

  test('the settings page lists scopes and entries and can delete one', async () => {
    const scopes = await service.listScopes()
    assert.deepEqual(scopes.map((scope) => scope.scope).sort(), ['project:/work/app', 'system'])

    const [entry] = await service.listEntries('project:/work/app')
    assert.equal(entry?.content, note.content)
    assert.deepEqual(await service.removeEntry('project:/work/app', note.id), { removed: true })
    assert.deepEqual(await service.removeEntry('project:/work/app', note.id), { removed: false })
    assert.deepEqual(await service.listEntries('project:/work/app'), [])
  })

  test('a stray file at the root does not hide the scopes', async () => {
    await writeFile(join(root, '.DS_Store'), 'finder')
    assert.deepEqual(
      (await service.listScopes()).map((scope) => scope.scope),
      ['system']
    )
  })
})
