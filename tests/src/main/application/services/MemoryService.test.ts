import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SystemMemoryConfig } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { MemoryService } from '../../../../../src/main/application/services/MemoryService'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { createHttpClient } from '../../../../../src/main/infrastructure/HttpClient'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-memory-service-'))
  roots.push(root)
  const access = createSessionAccess()
  access.setAuthenticated(true)
  let account = 'first-account'
  const people = new PeopleService({
    templates: { list: async () => [] },
    store: new PeopleStore(join(root, 'people')),
    account: () => account,
    access,
  })
  const template = await people.saveTemplate(createPersonTemplateFixture())
  const person = await people.create({ templateId: template.id, name: '测试人员' })
  const settings: SystemMemoryConfig = {
    enabled: true,
    provider: 'local',
    mem0: { apiKey: 'original-key' },
  }
  return {
    person,
    people,
    settings,
    options: {
      root: join(root, 'memory'),
      settings: () => settings,
      account: () => account,
      access,
      people,
    },
    switchAccount(next: string): void {
      account = next
      access.setAuthenticated(false)
      access.setAuthenticated(true)
    },
  }
}

test('service snapshots provider and key before awaiting Person ownership', async () => {
  const f = await fixture()
  f.settings.provider = 'mem0'
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const headers: string[] = []
  const service = new MemoryService({
    ...f.options,
    people: {
      get: async (personId) => {
        entered.resolve()
        await release.promise
        return f.people.get(personId)
      },
    },
    http: createHttpClient(async (_url, init) => {
      headers.push(new Headers(init?.headers).get('authorization')!)
      return Response.json({ results: [] })
    }),
  })
  const pending = service.forRun(f.person.id)
  await entered.promise
  f.settings.provider = 'local'
  f.settings.mem0.apiKey = 'changed-key'
  release.resolve()
  const binding = (await pending)!
  expect(binding.provider).toBe('mem0')
  expect((await binding.recall('发布流程')).status).toBe('completed')
  expect(headers).toEqual(['Token original-key'])
})

test('an explicitly selected cloud failure neither reads nor writes the local catalog', async () => {
  const f = await fixture()
  let attempts = 0
  const service = new MemoryService({
    ...f.options,
    http: createHttpClient(async () => {
      attempts += 1
      return new Response('unavailable', { status: 503 })
    }),
  })
  const local = (await service.forRun(f.person.id))!
  await local.remember({ content: 'LOCAL-ONLY-SENTINEL', title: '本地记录' })
  f.settings.provider = 'mem0'
  const cloud = (await service.forRun(f.person.id))!
  const read = await cloud.recall('LOCAL-ONLY-SENTINEL')
  expect(read.provider).toBe('mem0')
  expect(read.status).toBe('skipped')
  expect(read.records).toEqual([])
  await cloud.remember({ content: 'CLOUD-ATTEMPT-MUST-NOT-REACH-LOCAL' })
  expect(attempts).toBe(2)
  expect((await local.list()).records.map((record) => record.content)).toEqual([
    'LOCAL-ONLY-SENTINEL',
  ])
})

test('local memory follows the same Person across tasks and rejects a different account', async () => {
  const f = await fixture()
  const service = new MemoryService({
    ...f.options,
    http: createHttpClient(async () => {
      throw new Error('Local memory must not use HTTP.')
    }),
  })
  const first = (await service.forRun(f.person.id))!
  await first.remember({
    content: '发布前核对版本。',
    origin: { sessionId: 'session-one', taskId: 'task-one' },
  })
  const next = (await service.forRun(f.person.id))!
  expect((await next.recall('版本')).records[0]?.content).toBe('发布前核对版本。')
  f.switchAccount('second-account')
  await expect(service.forRun(f.person.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(first.list()).rejects.toMatchObject({ code: 'AUTH' })
  const template = await f.people.saveTemplate(createPersonTemplateFixture())
  const other = await f.people.create({ templateId: template.id, name: '另一测试人员' })
  expect((await (await service.forRun(other.id))!.list()).records).toEqual([])
})
