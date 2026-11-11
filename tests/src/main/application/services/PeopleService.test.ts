import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PersonTemplate } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import {
  PeopleTemplateStateSchema,
  PersonCreateRequestSchema,
} from '../../../../../src/main/domain/rules/PeopleRules'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { SystemPersonTemplateCatalog } from '../../../../../src/main/infrastructure/storage/SystemPersonTemplateCatalog'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const roots: string[] = []
const systemCatalog = new SystemPersonTemplateCatalog(
  fileURLToPath(new URL('../../../../../resources/people', import.meta.url))
)
const SystemPersonTemplates = await systemCatalog.list()

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-people-'))
  roots.push(root)
  const store = new PeopleStore(root)
  const access = createSessionAccess()
  access.setAuthenticated(true)
  let account = 'account/one/../../private'
  const service = new PeopleService({
    store,
    templates: systemCatalog,
    access,
    account: () => account,
  })
  const template = await service.saveTemplate(createPersonTemplateFixture())
  return {
    root,
    store,
    access,
    service,
    template,
    account: () => account,
    switchAccount(next: string): void {
      account = next
    },
  }
}

test('系统简历只读展示，招募时才生成独立人员且不写入账号模板库', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-system-people-'))
  roots.push(root)
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const store = new PeopleStore(root)
  const account = 'system-resume-account'
  const service = new PeopleService({
    store,
    templates: systemCatalog,
    access,
    account: () => account,
  })
  const catalog = await service.catalog()
  expect(catalog.templates).toEqual(SystemPersonTemplates)
  expect(catalog.people).toEqual([])
  expect(await readdir(root)).toEqual([])
  expect(new Set(catalog.templates.map((template) => template.id)).size).toBe(
    catalog.templates.length
  )
  for (const template of catalog.templates) {
    expect(template.origin).toBe('system')
    expect(
      PersonCreateRequestSchema.safeParse({ templateId: template.id, name: template.name }).success
    ).toBe(true)
    expect(Object.isFrozen(template)).toBe(true)
    expect(Object.isFrozen(template.categoryPath)).toBe(true)
    expect(Object.isFrozen(template.configuration.tools)).toBe(true)
  }
  const template = catalog.templates[0]
  await expect(
    service.saveTemplate({
      ...createPersonTemplateFixture(),
      id: template.id,
      expectedVersion: template.version,
    })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await readdir(root)).toEqual([])

  const [first, second] = await Promise.all([
    service.create({ templateId: template.id, name: '协调人员甲' }),
    service.create({ templateId: template.id, name: '协调人员乙' }),
  ])
  expect(first.id).not.toBe(second.id)
  expect(first.templateId).toBe(template.id)
  expect(first.templateVersion).toBe(template.version)
  expect(first.configuration).toEqual(template.configuration)
  expect(first.configuration).not.toBe(template.configuration)
  expect(first.configuration).not.toBe(second.configuration)
  expect(Object.isFrozen(first.configuration.tools)).toBe(true)
  const directory = join(root, createHash('sha256').update(account).digest('hex'))
  expect(await readdir(directory)).toEqual(['people.json'])
  expect(await store.listTemplates(account, () => {})).toEqual([])
  expect(new Set(await new PeopleStore(root).list(account, () => {}))).toEqual(
    new Set([first, second])
  )
})

test('系统简历与账号自定义简历合并展示，账户存储仍只接受自定义来源', async () => {
  const f = await fixture()
  expect((await f.service.catalog()).templates).toEqual([...SystemPersonTemplates, f.template])
  f.switchAccount('another-account')
  expect((await f.service.catalog()).templates).toEqual(SystemPersonTemplates)
  const template = SystemPersonTemplates[0]
  const person = await f.service.create({ templateId: template.id, name: '新账号人员' })
  expect(person.templateId).toBe(template.id)
  expect((await f.service.catalog()).people).toEqual([person])
  expect(
    PeopleTemplateStateSchema.safeParse({
      version: 1,
      accountHash: createHash('sha256').update(f.account()).digest('hex'),
      templates: [template],
    }).success
  ).toBe(false)
})

test('创建成员保存独立专业信息与个性化配置，原简历保持不变', async () => {
  const f = await fixture()
  const person = await f.service.create({
    templateId: f.template.id,
    name: '林澈',
    extraInstructions: '先说明交付结果。',
    responseStyle: 'detailed',
    capabilities: ['project-work', 'project-work'],
  })
  expect(person.specialty).toBe(f.template.name)
  expect(person.description).toBe(f.template.description)
  expect(person.tags).toEqual(f.template.tags)
  expect(Object.isFrozen(person.tags)).toBe(true)
  expect(person.configuration.instructions).toBe(
    `${f.template.configuration.instructions}\n\n先说明交付结果。`
  )
  expect(person.configuration.preferences.responseStyle).toBe('detailed')
  expect(person.configuration.capabilities).toEqual(['project-work'])
  expect(f.template.configuration.instructions).not.toContain('先说明交付结果。')
  const fresh = await f.service.create({ templateId: f.template.id, name: '江禾' })
  expect(fresh.configuration).toEqual(f.template.configuration)
  expect((await f.service.get(person.id)).configuration).toEqual(person.configuration)
})

test('concurrent creation keeps independent identities and isolates hashed account directories', async () => {
  const f = await fixture()
  const [first, second] = await Promise.all([
    f.service.create({ templateId: f.template.id, name: '  开发人员  ' }),
    f.service.create({ templateId: f.template.id, name: '开发人员' }),
  ])
  expect(first.id).not.toBe(second.id)
  expect(first.name).toBe('开发人员')
  expect(new Set((await f.service.catalog()).people.map((person) => person.id))).toEqual(
    new Set([first.id, second.id])
  )
  expect(await f.service.get(first.id)).toEqual(first)
  const originalAccount = f.account()
  expect(await readdir(f.root)).toEqual([
    createHash('sha256').update(originalAccount).digest('hex'),
  ])

  f.switchAccount('account/two')
  expect((await f.service.catalog()).people).toEqual([])
  await expect(f.service.get(first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const otherTemplate = await f.service.saveTemplate(createPersonTemplateFixture())
  const third = await f.service.create({ templateId: otherTemplate.id, name: '另一测试人员' })
  expect(third.id).not.toBe(first.id)
  f.switchAccount(originalAccount)
  expect((await f.service.catalog()).people).toHaveLength(2)
})

test('configuration is a deep immutable creation snapshot independent of later template changes', async () => {
  const f = await fixture()
  const template = {
    ...f.template,
    version: 7,
    configuration: {
      instructions: '记录创建时的配置。',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [] as string[],
      tools: ['velaros:web'],
    },
  } satisfies PersonTemplate
  const creating = f.store.create(f.account(), '产品人员', template, () => {})
  template.version = 8
  template.configuration.instructions = '更新后的模板。'
  template.configuration.tools.push('velaros:browser')
  const person = await creating
  expect(person.templateVersion).toBe(7)
  expect(person.configuration.instructions).toBe('记录创建时的配置。')
  expect(person.configuration.tools).toEqual(['velaros:web'])
  expect(Object.isFrozen(person)).toBe(true)
  expect(Object.isFrozen(person.configuration)).toBe(true)
  expect(Object.isFrozen(person.configuration.preferences)).toBe(true)
  expect(Object.isFrozen(person.configuration.tools)).toBe(true)
  expect(Object.isFrozen(person.configuration.capabilities)).toBe(true)
  expect(Reflect.set(person.configuration.preferences, 'language', 'changed')).toBe(false)

  const reopened = new PeopleStore(f.root)
  expect((await reopened.list(f.account(), () => {}))[0]).toEqual(person)
  const catalog = await f.service.catalog()
  expect(Object.isFrozen(catalog.templates)).toBe(true)
  expect(Object.isFrozen(f.template.configuration.tools)).toBe(true)
})

test('invalid catalogs and account identity mismatches remain byte-for-byte intact on read and create', async () => {
  const f = await fixture()
  await f.service.create({ templateId: f.template.id, name: '质量人员' })
  const path = join(f.root, createHash('sha256').update(f.account()).digest('hex'), 'people.json')
  const valid = JSON.parse(await readFile(path, 'utf8')) as {
    version: number
    accountHash: string
    people: unknown[]
  }
  for (const raw of [
    '{invalid json',
    JSON.stringify({ ...valid, people: [...valid.people, ...valid.people] }),
    JSON.stringify({ ...valid, accountHash: '0'.repeat(64) }),
  ]) {
    await writeFile(path, raw)
    await expect(f.service.catalog()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
    await expect(
      f.service.create({ templateId: f.template.id, name: '另一人员' })
    ).rejects.toMatchObject({
      code: 'STORAGE_READ_FAILED',
    })
    expect(await readFile(path, 'utf8')).toBe(raw)
  }
})

test('account switches and revoked login generations reject pending creation without writing another account', async () => {
  const f = await fixture()
  const originalAccount = f.account()
  const creating = f.service.create({ templateId: f.template.id, name: '设计人员' })
  f.switchAccount('later-account')
  await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).people).toEqual([])
  f.switchAccount(originalAccount)
  expect((await f.service.catalog()).people).toEqual([])

  const revoked = f.service.create({ templateId: f.template.id, name: '设计人员' })
  f.access.setAuthenticated(false)
  f.access.setAuthenticated(true)
  await expect(revoked).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).people).toEqual([])
})

test('a committed creation stays with its original account and a late response is rejected after switching', async () => {
  const f = await fixture()
  const originalAccount = f.account()
  const persisted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let savedId = ''
  const service = new PeopleService({
    templates: systemCatalog,
    account: f.account,
    access: f.access,
    store: {
      list: f.store.list.bind(f.store),
      listTemplates: f.store.listTemplates.bind(f.store),
      saveTemplate: f.store.saveTemplate.bind(f.store),
      create: async (account, name, template, assertCurrent) => {
        const person = await f.store.create(account, name, template, assertCurrent)
        savedId = person.id
        persisted.resolve()
        await release.promise
        return person
      },
    },
  })
  const creating = service.create({ templateId: f.template.id, name: '产品人员' })
  await persisted.promise
  f.switchAccount('later-account')
  release.resolve()
  await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).people).toEqual([])
  f.switchAccount(originalAccount)
  expect((await f.service.get(savedId)).id).toBe(savedId)
})

test('custom template revisions affect future Persons while existing snapshots stay independent', async () => {
  const f = await fixture()
  const request = {
    ...createPersonTemplateFixture(),
    categoryPath: ['Category', 'Subcategory'],
    tags: ['tag'],
  }
  const first = await f.service.saveTemplate(request)
  expect(first).toMatchObject({ version: 1, origin: 'custom', name: 'Test template' })
  expect(Object.isFrozen(first.categoryPath)).toBe(true)
  const person = await f.service.create({ templateId: first.id, name: 'Lin' })
  const second = await f.service.saveTemplate({
    ...request,
    id: first.id,
    expectedVersion: first.version,
    configuration: { ...request.configuration, instructions: 'Updated task instructions.' },
  })
  expect(second.version).toBe(2)
  expect((await f.service.get(person.id)).configuration).toEqual(first.configuration)
  expect((await f.service.create({ templateId: first.id, name: 'Alex' })).configuration).toEqual(
    second.configuration
  )
  await expect(
    f.service.saveTemplate({ ...request, id: first.id, expectedVersion: 1 })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const catalog = await f.service.catalog()
  expect(catalog.templates.find((item) => item.id === first.id)).toEqual(second)
  await expect(
    f.service.saveTemplate({ ...request, id: 'invalid-template-id', expectedVersion: 1 })
  ).rejects.toMatchObject({ code: 'VALIDATION' })
})

test('configuration copies keep source snapshot and create independent Person and memory identities', async () => {
  const f = await fixture()
  const source = await f.service.create({ templateId: f.template.id, name: 'Source' })
  const clone = await f.service.clone({ sourcePersonId: source.id, name: ' Copy ' })
  expect(clone.id).not.toBe(source.id)
  expect(clone.name).toBe('Copy')
  expect(clone.templateId).toBe(source.templateId)
  expect(clone.templateVersion).toBe(source.templateVersion)
  expect(clone.configuration).toEqual(source.configuration)
  expect(Object.isFrozen(clone.configuration)).toBe(true)
  expect(await f.service.get(source.id)).toEqual(source)
  f.switchAccount('other-account')
  await expect(
    f.service.clone({ sourcePersonId: source.id, name: 'Unauthorized copy' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await f.service.catalog()).people).toEqual([])
})

test('template corruption preserves its file and existing Person snapshots remain independent', async () => {
  const f = await fixture()
  const person = await f.service.create({ templateId: f.template.id, name: 'Existing Person' })
  const file = join(
    f.root,
    createHash('sha256').update(f.account()).digest('hex'),
    'templates.json'
  )
  await writeFile(file, '{broken custom templates')
  await expect(f.service.catalog()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  await expect(
    f.service.saveTemplate({
      id: null,
      expectedVersion: 0,
      name: 'Other',
      description: 'Another template.',
      categoryPath: [],
      tags: [],
      configuration: createPersonTemplateFixture().configuration,
    })
  ).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  await expect(
    f.service.create({ templateId: f.template.id, name: 'New Person' })
  ).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  expect(await f.service.get(person.id)).toEqual(person)
  const copied = await f.service.clone({ sourcePersonId: person.id, name: 'Copy' })
  expect(copied.configuration).toEqual(person.configuration)
  expect(await readFile(file, 'utf8')).toBe('{broken custom templates')
})

test('a Person remains readable and copyable after its template is removed', async () => {
  const f = await fixture()
  const person = await f.store.create(
    f.account(),
    'Existing Person',
    {
      id: 'removed-template',
      version: 1,
      name: '保留的专业',
      description: '创建时的专业说明。',
      tags: ['独立成员'],
      configuration: createPersonTemplateFixture().configuration,
    },
    () => {}
  )
  const file = join(
    f.root,
    createHash('sha256').update(f.account()).digest('hex'),
    'templates.json'
  )
  await rm(file)
  expect(await f.service.catalog()).toEqual({ templates: SystemPersonTemplates, people: [person] })
  expect(await f.service.get(person.id)).toEqual(person)
  const copied = await f.service.clone({ sourcePersonId: person.id, name: 'Copy' })
  expect(copied.id).not.toBe(person.id)
  expect(copied.templateId).toBe('removed-template')
  expect(copied.configuration).toEqual(person.configuration)
  await expect(
    f.service.create({ templateId: f.template.id, name: 'No default template' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('custom templates are account isolated and pending saves honor the original login lease', async () => {
  const f = await fixture()
  const request = {
    id: null,
    expectedVersion: 0,
    name: 'Test template',
    description: 'Configuration used by the test.',
    categoryPath: [],
    tags: ['tag'],
    configuration: createPersonTemplateFixture().configuration,
  }
  const template = await f.service.saveTemplate(request)
  const original = f.account()
  const pending = f.service.saveTemplate({
    ...request,
    id: template.id,
    expectedVersion: 1,
    name: 'Changed',
  })
  f.switchAccount('other-account')
  await expect(pending).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).templates).toEqual(SystemPersonTemplates)
  f.switchAccount(original)
  expect((await f.service.catalog()).templates.find((item) => item.id === template.id)).toEqual(
    template
  )
})
