// 服务器简历只读发布，已招募人员在本地保存独立快照并继续受账号租约保护。
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PersonTemplate } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-remote-people-'))
  roots.push(root)
  const store = new PeopleStore(root)
  const access = createSessionAccess()
  access.setAuthenticated(true)
  let account = 'account/one/../../private'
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
  const service = new PeopleService({ store, templates: catalog, access, account: () => account })
  return {
    root,
    store,
    access,
    service,
    catalog,
    template: templates[0],
    reads: () => reads,
    account: () => account,
    directory: () => join(root, createHash('sha256').update(account).digest('hex')),
    switchAccount: (next: string): void => {
      account = next
    },
    publish: (next: readonly PersonTemplate[]): void => {
      templates = next
    },
    disconnect: (): void => {
      unavailable = true
    },
  }
}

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
  expect(new Set(await new PeopleStore(f.root).list(f.account(), () => {}))).toEqual(
    new Set([first, second])
  )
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

test('本地文件损坏和账号哈希不匹配时保留原件并明确拒绝写入', async () => {
  const f = await fixture()
  await f.service.create({ templateId: f.template.id, name: '测试成员' })
  const file = join(f.directory(), 'people.json')
  const valid = JSON.parse(await readFile(file, 'utf8')) as {
    accountHash: string
    people: unknown[]
  }
  for (const raw of [
    '{invalid',
    JSON.stringify({ ...valid, people: [...valid.people, ...valid.people] }),
    JSON.stringify({ ...valid, accountHash: '0'.repeat(64) }),
  ]) {
    await writeFile(file, raw)
    await expect(f.service.list()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
    await expect(
      f.service.create({ templateId: f.template.id, name: '新成员' })
    ).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
    expect(await readFile(file, 'utf8')).toBe(raw)
  }
})

test('服务器目录共用不影响本地成员的账号隔离', async () => {
  const f = await fixture()
  const first = await f.service.create({ templateId: f.template.id, name: '账号一' })
  const original = f.account()
  f.switchAccount('account/two')
  expect(await f.service.list()).toEqual([])
  expect(await f.service.listTemplates()).toEqual([f.template])
  await expect(f.service.get(first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    f.service.clone({ sourcePersonId: first.id, name: '禁止跨账号复制' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const second = await f.service.create({ templateId: f.template.id, name: '账号二' })
  f.switchAccount(original)
  expect(await f.service.list()).toEqual([first])
  expect(second.id).not.toBe(first.id)
})

for (const revoke of ['account', 'login']) {
  test(`远程简历迟到时拒绝已失效的 ${revoke} 招募`, async () => {
    const f = await fixture()
    const pending = Promise.withResolvers<readonly PersonTemplate[]>()
    const entered = Promise.withResolvers<void>()
    const service = new PeopleService({
      store: f.store,
      account: f.account,
      access: f.access,
      templates: {
        list: () => {
          entered.resolve()
          return pending.promise
        },
      },
    })
    const creating = service.create({ templateId: f.template.id, name: '迟到招募' })
    await entered.promise
    if (revoke === 'account') f.switchAccount('later-account')
    else {
      f.access.setAuthenticated(false)
      f.access.setAuthenticated(true)
    }
    pending.resolve([f.template])
    await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
    expect(await readdir(f.root)).toEqual([])
  })
}

test('已提交的招募仍属于原账号，换号后不发布迟到回执', async () => {
  const f = await fixture()
  const original = f.account()
  const persisted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const service = new PeopleService({
    templates: f.catalog,
    account: f.account,
    access: f.access,
    store: {
      list: f.store.list.bind(f.store),
      create: async (account, name, template, assertCurrent) => {
        const person = await f.store.create(account, name, template, assertCurrent)
        persisted.resolve()
        await release.promise
        return person
      },
    },
  })
  const creating = service.create({ templateId: f.template.id, name: '原账号成员' })
  await persisted.promise
  f.switchAccount('later-account')
  release.resolve()
  await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
  expect(await f.service.list()).toEqual([])
  f.switchAccount(original)
  expect(await f.service.list()).toHaveLength(1)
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
