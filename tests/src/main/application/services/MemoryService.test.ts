import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SystemMemoryConfig } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { MemoryService } from '../../../../../src/main/application/services/MemoryService'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { createHttpClient } from '../../../../../src/main/infrastructure/HttpClient'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { TestFeatureActivation } from '../../../../fixtures/builtinFeatures'
import {
  createPersonTemplateFixture,
  createPersonTemplateStoreFixture,
} from '../../../../fixtures/personTemplate'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-memory-service-'))
  roots.push(root)
  const people = new PeopleService({
    unbindPerson: async () => {},
    templates: { list: async () => [createPersonTemplateFixture()] },
    store: new PeopleStore(join(root, 'people')),
    imported: createPersonTemplateStoreFixture(join(root, 'imported')),
  })
  const template = createPersonTemplateFixture()
  const person = await people.create({ templateId: template.id, name: '测试人员' })
  const settings: SystemMemoryConfig = {
    provider: 'local',
    userProvider: 'local',
    mem0: { apiKey: 'original-key' },
  }
  return {
    person,
    people,
    settings,
    options: {
      root: join(root, 'memory'),
      settings: () => settings,
      people,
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
  const pending = service.forRun()!(f.person.id)
  await entered.promise
  f.settings.provider = 'local'
  f.settings.mem0.apiKey = 'changed-key'
  release.resolve()
  const binding = (await pending)!
  expect(binding.provider).toBe('mem0')
  expect((await binding.recall('发布流程')).status).toBe('completed')
  expect(headers).toEqual(['Token original-key'])
})

test('成员和用户记忆分别随开关撤销，旧读写端口在重开后仍然失效', async () => {
  const f = await fixture()
  const features = new TestFeatureActivation('memory', 'people')
  const service = new MemoryService({
    ...f.options,
    featureAccess: features.access,
    http: createHttpClient(async () => {
      throw new Error('本地记忆无需联网')
    }),
  })
  const original = service.forRun()!
  const user = (await original(null))!
  const person = (await original(f.person.id))!
  const saved = await person.remember({ content: '成员记录' })
  await user.remember({ content: '用户记录' })
  await features.set('people', false)
  await expect(person.list()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await user.list()).records.map(({ content }) => content)).toEqual(['用户记录'])
  await features.set('people', true)
  expect(await original(f.person.id)).toBeUndefined()
  await expect(person.remove(saved.references[0]!)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await service.listEntries({ personId: f.person.id })).records[0]?.content).toBe(
    '成员记录'
  )
  await features.set('memory', false)
  expect(service.forRun()).toBeUndefined()
  await expect(service.listEntries({ personId: null })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await features.set('memory', true)
  const fresh = await service.forRun()!(null)
  expect((await fresh!.list()).records.map(({ content }) => content)).toEqual(['用户记录'])
  expect(await original(null)).toBeUndefined()
  await expect(user.remember({ content: '过期写入' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(user.automatic!.list()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(
    (await service.listEntries({ personId: null })).records.map(({ content }) => content)
  ).toEqual(['用户记录'])
})

test('停用记忆会取消正在验证的 Mem0 请求，关闭期间不发请求', async () => {
  const f = await fixture()
  const features = new TestFeatureActivation('memory')
  const pending = Promise.withResolvers<AbortSignal>()
  let requests = 0
  const service = new MemoryService({
    ...f.options,
    featureAccess: features.access,
    http: createHttpClient(async (_url, init) => {
      requests++
      const signal = init!.signal!
      pending.resolve(signal)
      return new Promise<Response>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      )
    }),
  })
  const verification = service.verifyApiKey('test')
  const signal = await pending.promise
  await features.set('memory', false)
  expect(signal.aborted).toBe(true)
  await expect(verification).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(service.verifyApiKey('test')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(requests).toBe(1)
})

test('verifies a proposed Mem0 key with a scoped read before any config change', async () => {
  const f = await fixture()
  const service = new MemoryService({
    ...f.options,
    http: createHttpClient(async (url, init) => {
      expect(String(url)).toBe('https://api.mem0.ai/v3/memories/?page=1&page_size=1')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({
        filters: { app_id: expect.any(String) },
      })
      return new Headers(init?.headers).get('authorization') === 'Token valid'
        ? Response.json({ results: [], count: 0, next: null })
        : new Response('Unauthorized', { status: 401 })
    }),
  })
  await expect(service.verifyApiKey('invalid')).rejects.toMatchObject({ code: 'AUTH' })
  await expect(service.verifyApiKey(' valid ')).resolves.toBeUndefined()
  expect(f.settings.mem0.apiKey).toBe('original-key')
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
  const local = (await service.forRun()!(f.person.id))!
  expect(local.automatic?.automation?.kind).toBe('person')
  await local.remember({ content: 'LOCAL-ONLY-SENTINEL', title: '本地记录' })
  f.settings.provider = 'mem0'
  const cloud = (await service.forRun()!(f.person.id))!
  expect(cloud.automatic).toBeUndefined()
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

test('local memory follows the same Person across tasks and service instances and isolates other people', async () => {
  const f = await fixture()
  const service = new MemoryService({
    ...f.options,
    http: createHttpClient(async () => {
      throw new Error('Local memory must not use HTTP.')
    }),
  })
  const first = (await service.forRun()!(f.person.id))!
  await first.remember({
    content: '发布前核对版本。',
    origin: { sessionId: 'session-one', taskId: 'task-one' },
  })
  const next = (await service.forRun()!(f.person.id))!
  expect((await next.recall('版本')).records[0]?.content).toBe('发布前核对版本。')
  const reopened = new MemoryService({
    ...f.options,
    http: createHttpClient(async () => {
      throw new Error('Local memory must not use HTTP.')
    }),
  })
  expect((await reopened.listEntries({ personId: f.person.id })).records[0]?.content).toBe(
    '发布前核对版本。'
  )
  expect((await first.list()).records).toHaveLength(1)
  const template = createPersonTemplateFixture()
  const other = await f.people.create({ templateId: template.id, name: '另一测试人员' })
  expect((await (await service.forRun()!(other.id))!.list()).records).toEqual([])
})

test('普通对话记忆跨绑定持久，按主题召回，成员提供方设置与原引用互相隔离', async () => {
  const f = await fixture()
  f.settings.provider = 'mem0'
  const filters: Array<{ app_id: string }> = []
  const options = {
    ...f.options,
    http: createHttpClient(async (_url, init) => {
      filters.push(JSON.parse(String(init?.body)).filters)
      return Response.json({ results: [] })
    }),
  }
  const firstService = new MemoryService(options)
  const bind = firstService.forRun()!
  const plain = (await bind(null))!
  const receipt = await plain.remember({
    title: '周报格式',
    tags: ['周报'],
    content: '先写结论，再列风险。',
  })
  expect(plain.provider).toBe('local')
  expect(receipt.status).toBe('completed')
  const member = (await bind(f.person.id))!
  expect(member.provider).toBe('mem0')
  expect((await member.recall('周报')).records).toEqual([])
  const reopened = new MemoryService(options)
  const next = (await reopened.forRun()!(null))!
  expect(next.automatic?.automation?.kind).toBe('user')
  expect(next.source).toBe(plain.source)
  expect((await next.recall('请按之前约定的顺序写一份周报')).records[0]?.content).toBe(
    '先写结论，再列风险。'
  )
  expect((await reopened.listEntries({ personId: null })).records).toHaveLength(1)
  const reference = receipt.references[0]!
  const wrongScope = await reopened.removeEntry({ personId: f.person.id, ...reference })
  expect(wrongScope).toMatchObject({ status: 'not-saved', failureCode: 'FORBIDDEN' })
  expect((await reopened.removeEntry({ personId: null, ...reference })).removed).toBe(true)

  f.settings.userProvider = 'mem0'
  expect((await bind(null))?.provider).toBe('local')
  await (await reopened.forRun()!(null))!.recall('周报')
  const separate = new MemoryService({ ...options, root: join(options.root, 'other-profile') })
  await (await separate.forRun()!(null))!.recall('周报')
  expect(filters.map(({ app_id }) => app_id)).toEqual([
    expect.stringMatching(/^velaros-person-/),
    expect.stringMatching(/^velaros-user-/),
    expect.stringMatching(/^velaros-user-/),
  ])
  expect(new Set(filters.map(({ app_id }) => app_id)).size).toBe(3)
})

test('local management deletion cannot erase a newer correction', async () => {
  const analytics = createProductAnalyticsMetrics()
  const f = await fixture()
  const service = new MemoryService({
    analytics,
    ...f.options,
    http: createHttpClient(async () => new Response(null, { status: 500 })),
  })
  const binding = (await service.forRun()!(null))!
  const scope = binding.automatic!
  const signal = AbortSignal.timeout(3000)
  const id = 'auto-rule-review'
  const text = '我习惯评审先看性能'
  const reservation = await scope.reserveSuggestion(
    scope.automation!.key,
    { id, source: 'a'.repeat(64), text, value: text, issuedAt: 1 },
    signal
  )
  await scope.acceptSuggestion(
    { id, content: text, title: text, description: text, type: 'user' },
    reservation!,
    signal
  )
  const [seen] = (await service.listEntries({ personId: null })).records
  expect(seen!.reference.revision).toBeTruthy()
  const newer = '我习惯评审先看并发'
  await scope.save({
    id,
    content: newer,
    title: newer,
    description: newer,
    type: 'user',
    expectedRevision: seen!.reference.revision,
  })
  const result = await service.removeEntry({ personId: null, ...seen!.reference })
  expect(result.status).toBe('not-saved')
  expect((await service.listEntries({ personId: null })).records[0]?.content).toBe(newer)
  await expect(
    scope.save({
      id,
      content: text,
      title: text,
      description: text,
      type: 'user',
      expectedRevision: null,
    })
  ).rejects.toThrow()
  expect(Object.fromEntries(analytics.capture().counters)).toEqual({
    'memory.attempts': 3,
    'memory.saved': 2,
    'memory.failed': 1,
    'memory.automatic': 1,
    'memory.explicit': 2,
    'memory.user': 2,
  })
  analytics.setEnabled(false)
  await scope.save({ id, content: text, title: text, description: text, type: 'user' })
  analytics.setEnabled(true)
  expect(analytics.hasPending()).toBe(false)
})
