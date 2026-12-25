// 服务器简历只读发布，已招募人员在本地保存独立快照不依赖账号登录。
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PersonTemplate } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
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
  const root = await mkdtemp(join(tmpdir(), 'velaros-remote-people-'))
  roots.push(root)
  const store = new PeopleStore(root)
  let templates: readonly PersonTemplate[] = [createPersonTemplateFixture()]
  let unavailable = false
  let reads = 0
  const catalog = {
    list: async () => {
      reads++
      if (unavailable) throw new AppError('NETWORK', 'Server is unavailable')
      return templates
    },
  }
  const imported = createPersonTemplateStoreFixture(join(root, 'imported'))
  const unbound: string[] = []
  const analytics = createProductAnalyticsMetrics()
  const service = new PeopleService({
    analytics,
    store,
    templates: catalog,
    imported,
    unbindPerson: async (id) => {
      unbound.push(id)
    },
  })
  return {
    root,
    analytics,
    unbound,
    store,
    service,
    catalog,
    imported,
    template: templates[0],
    reads: () => reads,
    directory: () => root,
    publish: (next: readonly PersonTemplate[]): void => {
      templates = next
    },
    disconnect: (): void => {
      unavailable = true
    },
  }
}

test('已招募成员保留原头像，复制和重启不受同岗位换稿影响', async () => {
  const f = await fixture()
  const template = f.template
  if (template.origin !== 'server') throw new Error('需要公开简历')
  const person = await f.service.create({ templateId: template.id, name: '自选姓名' })
  const replacement = { ...template, version: 2 }
  delete replacement.portrait
  f.publish([replacement])
  const next = await f.service.create({ templateId: template.id, name: '新同事' })
  const copy = await f.service.clone({ sourcePersonId: person.id, name: '副本' })
  expect(next.portrait).toBeUndefined()
  expect(copy.portrait).toBe(template.portrait)
  expect((await new PeopleStore(f.root).list()).find(({ id }) => id === person.id)?.portrait).toBe(
    template.portrait
  )
})

test('读取简历不写本地目录，招募才保存可重开的独立成员快照', async () => {
  const f = await fixture()
  expect(await f.service.listTemplates()).toEqual([f.template])
  expect(await f.service.list()).toEqual([])
  expect(await readdir(f.root)).toEqual([])
  const [first, second] = await Promise.all([
    f.service.create({ templateId: f.template.id, name: '协调人员甲' }),
    f.service.create({ templateId: f.template.id, name: '协调人员乙' }),
  ])
  expect(first.id).not.toBe(second.id)
  expect(first.configuration).toEqual(f.template.configuration)
  expect(first.configuration).not.toBe(second.configuration)
  expect(await readdir(f.directory())).toEqual(['people.json'])
  expect(new Set(await new PeopleStore(f.root).list())).toEqual(new Set([first, second]))
})

test('服务器故障不阻断本地成员读取、选择或复制，也不回退到旧模板文件', async () => {
  const f = await fixture()
  const person = await f.service.create({ templateId: f.template.id, name: '本地成员' })
  const file = join(f.directory(), 'templates.json')
  await writeFile(file, '{obsolete local templates')
  f.disconnect()
  const reads = f.reads()
  expect(await f.service.list()).toEqual([person])
  expect(await f.service.get(person.id)).toEqual(person)
  const copied = await f.service.clone({ sourcePersonId: person.id, name: '副本' })
  expect(copied.configuration).toEqual(person.configuration)
  expect(copied.id).not.toBe(person.id)
  expect(f.reads()).toBe(reads)
  await expect(f.service.listTemplates()).rejects.toMatchObject({ code: 'NETWORK' })
  await expect(
    f.service.create({ templateId: f.template.id, name: '离线招募' })
  ).rejects.toMatchObject({ code: 'NETWORK' })
  expect(await readFile(file, 'utf8')).toBe('{obsolete local templates')
  expect(await f.service.list()).toHaveLength(2)
})

test('停用人才库撤销在途目录和招募，重新启用保留原成员并拒绝旧回执', async () => {
  const f = await fixture()
  const existing = await f.service.create({ templateId: f.template.id, name: '原有成员' })
  const features = new TestFeatureActivation('people')
  const release = Promise.withResolvers<readonly PersonTemplate[]>()
  const entered = Promise.withResolvers<void>()
  const requests: AbortSignal[] = []
  const service = new PeopleService({
    activation: () => features.access.signal('people'),
    store: f.store,
    imported: f.imported,
    templates: {
      list: async (signal) => {
        requests.push(signal!)
        if (requests.length === 2) entered.resolve()
        return release.promise
      },
    },
    unbindPerson: async () => {
      throw new Error('未请求删除成员')
    },
  })
  const requestsSettled = Promise.allSettled([
    service.listTemplates(),
    service.create({ templateId: f.template.id, name: '迟到的招募' }),
  ])
  await entered.promise
  await features.set('people', false)
  expect(requests.every((signal) => signal.aborted)).toBe(true)
  await expect(service.listTemplates()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(service.get(existing.id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    service.remove({ personId: existing.id, expectedRevision: 0 })
  ).rejects.toMatchObject({
    code: 'FORBIDDEN',
  })
  expect(requests).toHaveLength(2)
  await features.set('people', true)
  release.resolve([f.template])
  expect(await requestsSettled).toMatchObject([
    { status: 'rejected', reason: { code: 'FORBIDDEN' } },
    { status: 'rejected', reason: { code: 'FORBIDDEN' } },
  ])
  expect(await service.list()).toEqual([existing])
  expect(await service.listTemplates()).toEqual([f.template])
  expect(requests.at(-1)?.aborted).toBe(false)
})

test('档案只提供当前成员的仓库技能摘要，不带路径和正文', async () => {
  const f = await fixture()
  const directory = join(f.root, 'reviewer')
  const skill = join(directory, '.agents', 'skills', 'review')
  await mkdir(skill, { recursive: true })
  await writeFile(join(directory, 'README.md'), 'Review workflow')
  await writeFile(
    join(skill, 'SKILL.md'),
    '---\nname: review\ndescription: 核验资料来源\n---\nPRIVATE_BODY'
  )
  const template = await f.service.importTemplate({ source: 'local', directory })
  const person = await f.service.create({ templateId: template.id, name: '审阅' })
  expect(await f.service.skills(person.id)).toEqual(['review · 核验资料来源'])
  const other = await f.service.create({ templateId: f.template.id, name: '其他' })
  expect(await f.service.skills(other.id)).toEqual([])
})

test('复制成员可独立调整表达、补充要求和默认能力，保留原成员记录', async () => {
  const f = await fixture()
  const source = await f.service.create({ templateId: f.template.id, name: '原成员' })
  f.disconnect()
  const copy = await f.service.clone({
    sourcePersonId: source.id,
    name: '副本',
    responseStyle: 'detailed',
    extraInstructions: '先列数据来源',
    capabilities: ['audit', 'audit'],
  })
  expect(copy.id).not.toBe(source.id)
  expect(copy.configuration.instructions).toBe(
    source.configuration.instructions + '\n\n先列数据来源'
  )
  expect(copy.configuration.capabilities).toEqual(['audit'])
  expect(copy.configuration.preferences.responseStyle).toBe('detailed')
  expect(await f.service.get(source.id)).toEqual(source)
})

test('服务器更新与下架只影响后续招募，已有成员不跟随修改', async () => {
  const f = await fixture()
  const first = await f.service.create({ templateId: f.template.id, name: '已有成员' })
  const updated = {
    ...f.template,
    version: 2,
    name: '更新后的专业',
    configuration: { ...f.template.configuration, instructions: '更新后的工作方式。' },
  }
  f.publish([updated])
  expect(await f.service.listTemplates()).toEqual([updated])
  const second = await f.service.create({ templateId: f.template.id, name: '新成员' })
  expect(second.templateVersion).toBe(2)
  expect(second.specialty).toBe(updated.name)
  expect((await f.service.get(first.id)).configuration).toEqual(f.template.configuration)
  f.publish([])
  expect(await f.service.get(first.id)).toEqual(first)
  expect(
    (await f.service.clone({ sourcePersonId: first.id, name: '旧配置副本' })).configuration
  ).toEqual(first.configuration)
  await expect(
    f.service.create({ templateId: f.template.id, name: '已下架' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('招募保留专业说明并保存个性化配置，所有配置副本保持不可变', async () => {
  const f = await fixture()
  const person = await f.service.create({
    templateId: f.template.id,
    name: '  林澈  ',
    extraInstructions: '先给结论。',
    responseStyle: 'detailed',
    capabilities: ['browser', 'browser'],
  })
  expect(person.name).toBe('林澈')
  expect(person.specialty).toBe(f.template.name)
  expect(person.description).toBe(f.template.description)
  expect(person.configuration.instructions).toBe(
    `${f.template.configuration.instructions}\n\n先给结论。`
  )
  expect(person.configuration.preferences.responseStyle).toBe('detailed')
  expect(person.configuration.capabilities).toEqual(['browser'])
  expect(f.template.configuration.instructions).not.toContain('先给结论。')
  expect(Object.isFrozen(person.configuration)).toBe(true)
  expect(Object.isFrozen(person.configuration.preferences)).toBe(true)
  expect(Object.isFrozen(person.configuration.capabilities)).toBe(true)
})

test('本地文件损坏、重复身份或不支持的格式保留原件并拒绝写入', async () => {
  const f = await fixture()
  await f.service.create({ templateId: f.template.id, name: '测试成员' })
  const file = join(f.directory(), 'people.json')
  const valid = JSON.parse(await readFile(file, 'utf8')) as {
    version: number
    people: unknown[]
  }
  for (const raw of [
    '{invalid',
    JSON.stringify({ ...valid, people: [...valid.people, ...valid.people] }),
    JSON.stringify({ ...valid, version: 3 }),
  ]) {
    await writeFile(file, raw)
    await expect(f.service.list()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
    await expect(
      f.service.create({ templateId: f.template.id, name: '新成员' })
    ).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
    expect(await readFile(file, 'utf8')).toBe(raw)
  }
})

test('本机目录可由新服务实例重新打开，不需要账号或登录状态', async () => {
  const f = await fixture()
  const first = await f.service.create({ templateId: f.template.id, name: '本机成员' })
  const reopened = new PeopleService({
    unbindPerson: async () => {},
    store: new PeopleStore(f.root),
    templates: f.catalog,
    imported: f.imported,
  })
  expect(await reopened.list()).toEqual([first])
  const copied = await reopened.clone({ sourcePersonId: first.id, name: '本机副本' })
  expect(copied.id).not.toBe(first.id)
  expect((await f.service.list()).map((person) => person.id)).toEqual([first.id, copied.id])
  const state = JSON.parse(await readFile(join(f.root, 'people.json'), 'utf8'))
  expect(state.version).toBe(4)
  expect('accountHash' in state).toBe(false)
})

test('远程招募等待期间的本地写入仍由存储队列合并，不丢失成员', async () => {
  const f = await fixture()
  const pending = Promise.withResolvers<readonly PersonTemplate[]>()
  const service = new PeopleService({
    unbindPerson: async () => {},
    store: f.store,
    templates: { list: () => pending.promise },
    imported: f.imported,
  })
  const creating = service.create({ templateId: f.template.id, name: '等待中的成员' })
  const first = await f.service.create({ templateId: f.template.id, name: '已完成的成员' })
  pending.resolve([f.template])
  const second = await creating
  expect(new Set((await service.list()).map((person) => person.id))).toEqual(
    new Set([first.id, second.id])
  )
})

test('创建前核验请求，空姓名与额外配置不触发远程目录读取', async () => {
  const f = await fixture()
  for (const request of [
    { templateId: 'invalid', name: '成员' },
    { templateId: f.template.id, name: '' },
    { templateId: f.template.id, name: '成员', instructions: 'override' },
  ]) {
    await expect(f.service.create(request)).rejects.toMatchObject({ code: 'VALIDATION' })
  }
  expect(f.reads()).toBe(0)
  expect(await readdir(f.root)).toEqual([])
})

test('自定义简历保留表单内容，重开后可离线招募', async () => {
  const f = await fixture()
  f.disconnect()
  const template = await f.service.importTemplate({
    source: 'custom',
    name: '架构审阅',
    description: '检查模块边界',
    instructions: '# 工作方式\n\n先看依赖方向。',
    category: '研发',
    tags: ['TypeScript', 'TypeScript'],
  })
  const reopened = new PeopleService({
    unbindPerson: async () => {},
    store: new PeopleStore(f.root),
    templates: f.catalog,
    imported: createPersonTemplateStoreFixture(join(f.root, 'imported')),
  })
  expect(await reopened.listImportedTemplates()).toEqual([template])
  expect(template).toMatchObject({
    origin: 'custom',
    categoryPath: ['研发'],
    tags: ['TypeScript'],
  })
  const person = await reopened.create({ templateId: template.id, name: template.name })
  expect(person.configuration.instructions).toBe('# 工作方式\n\n先看依赖方向。')
  expect(f.reads()).toBe(0)
})

test('离线编辑已有成员保留身份和来源，替换工作要求并允许清空默认能力', async () => {
  const f = await fixture()
  const person = await f.service.create({
    templateId: f.template.id,
    name: '林澈',
    extraInstructions: '原要求',
    capabilities: ['legacy'],
  })
  const other = await f.service.create({ templateId: f.template.id, name: '沈安' })
  f.disconnect()
  const request = {
    personId: person.id,
    expectedRevision: 0,
    name: '  林澈一  ',
    instructions: '    先找证据。',
    responseStyle: 'detailed' as const,
    capabilities: ['review', 'review'],
  }
  const [first, stale] = await Promise.allSettled([
    f.service.update(request),
    f.service.update({ ...request, name: '旧版' }),
  ])
  expect(first.status).toBe('fulfilled')
  expect(stale).toMatchObject({ status: 'rejected', reason: { code: 'CONFLICT' } })
  const saved = await f.service.get(person.id)
  expect(saved).toEqual({
    ...person,
    revision: 1,
    name: '林澈一',
    configuration: {
      instructions: request.instructions,
      preferences: { language: 'auto', responseStyle: 'detailed' },
      capabilities: ['review'],
    },
  })
  expect(Object.isFrozen(saved.configuration.capabilities)).toBe(true)
  await expect(
    f.service.remove({ personId: person.id, expectedRevision: 0 })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(f.unbound).toEqual([])
  const cleared = await f.service.update({ ...request, expectedRevision: 1, capabilities: [] })
  expect(cleared.configuration.capabilities).toEqual([])
  expect(await new PeopleStore(f.root).list()).toEqual([cleared, other])
  await f.service.remove({ personId: person.id, expectedRevision: 2 })
  expect(f.unbound).toEqual([person.id])
  expect(await new PeopleStore(f.root).list()).toEqual([other])
  await expect(f.service.update(request)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    f.service.remove({ personId: person.id, expectedRevision: 2 })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('编辑拒绝越界、空白文本及篡改身份字段，非法删除不改变原件', async () => {
  const f = await fixture()
  const person = await f.service.create({ templateId: f.template.id, name: '林澈' })
  const valid = {
    personId: person.id,
    expectedRevision: 0,
    name: '沈安',
    instructions: '先总结',
    responseStyle: 'concise' as const,
    capabilities: [],
  }
  for (const override of [
    { name: ' ' },
    { instructions: ' ' },
    { instructions: 'a'.repeat(32001) },
    { templateId: f.template.id },
    { createdAt: 0 },
    { capabilities: Array(129).fill('a') },
    { expectedRevision: -1 },
  ]) {
    await expect(f.service.update({ ...valid, ...override })).rejects.toMatchObject({
      code: 'VALIDATION',
    })
  }
  await expect(f.service.remove(valid)).rejects.toMatchObject({ code: 'VALIDATION' })
  expect(await f.service.list()).toEqual([person])
})

test('仅按实际成功操作统计人员增删与复制', async () => {
  const { service, template, analytics } = await fixture()
  const person = await service.create({ templateId: template!.id, name: 'private' })
  const copy = await service.clone({ sourcePersonId: person.id, name: 'secret' })
  await service.list()
  await service.remove({ personId: copy.id, expectedRevision: 0 })
  expect(Object.fromEntries(analytics.capture().counters)).toEqual({
    'people.created': 1,
    'people.cloned': 1,
    'people.removed': 1,
  })
})
