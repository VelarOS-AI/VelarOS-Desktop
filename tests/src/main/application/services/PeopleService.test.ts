import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PersonTemplate } from '@velaros/ipc'
import { afterEach, expect, test } from 'bun:test'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { InternalPersonTemplates } from '../../../../../src/main/domain/rules/PeopleRules'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'

const roots: string[] = []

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
  const service = new PeopleService({ store, access, account: () => account })
  return {
    root,
    store,
    access,
    service,
    account: () => account,
    switchAccount(next: string): void {
      account = next
    },
  }
}

test('concurrent creation keeps independent identities and isolates hashed account directories', async () => {
  const f = await fixture()
  const [first, second] = await Promise.all([
    f.service.create({ templateId: 'engineering', name: '  开发人员  ' }),
    f.service.create({ templateId: 'engineering', name: '开发人员' }),
  ])
  expect(first.id).not.toBe(second.id)
  expect(first.name).toBe('开发人员')
  expect((await f.service.catalog()).people.map((person) => person.id)).toEqual([
    first.id,
    second.id,
  ])
  expect(await f.service.get(first.id)).toEqual(first)
  const originalAccount = f.account()
  expect(await readdir(f.root)).toEqual([
    createHash('sha256').update(originalAccount).digest('hex'),
  ])

  f.switchAccount('account/two')
  expect((await f.service.catalog()).people).toEqual([])
  await expect(f.service.get(first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const third = await f.service.create({ templateId: 'research', name: '研究人员' })
  expect(third.id).not.toBe(first.id)
  f.switchAccount(originalAccount)
  expect((await f.service.catalog()).people).toHaveLength(2)
})

test('configuration is a deep immutable creation snapshot independent of later template changes', async () => {
  const f = await fixture()
  const template = {
    id: 'product',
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
  expect(Object.isFrozen(InternalPersonTemplates[0].configuration.tools)).toBe(true)
})

test('invalid catalogs and account identity mismatches remain byte-for-byte intact on read and create', async () => {
  const f = await fixture()
  await f.service.create({ templateId: 'quality', name: '质量人员' })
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
      f.service.create({ templateId: 'product', name: '另一人员' })
    ).rejects.toMatchObject({
      code: 'STORAGE_READ_FAILED',
    })
    expect(await readFile(path, 'utf8')).toBe(raw)
  }
})

test('account switches and revoked login generations reject pending creation without writing another account', async () => {
  const f = await fixture()
  const originalAccount = f.account()
  const creating = f.service.create({ templateId: 'design', name: '设计人员' })
  f.switchAccount('later-account')
  await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).people).toEqual([])
  f.switchAccount(originalAccount)
  expect((await f.service.catalog()).people).toEqual([])

  const revoked = f.service.create({ templateId: 'design', name: '设计人员' })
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
    account: f.account,
    access: f.access,
    store: {
      list: f.store.list.bind(f.store),
      create: async (account, name, template, assertCurrent) => {
        const person = await f.store.create(account, name, template, assertCurrent)
        savedId = person.id
        persisted.resolve()
        await release.promise
        return person
      },
    },
  })
  const creating = service.create({ templateId: 'product', name: '产品人员' })
  await persisted.promise
  f.switchAccount('later-account')
  release.resolve()
  await expect(creating).rejects.toMatchObject({ code: 'AUTH' })
  expect((await f.service.catalog()).people).toEqual([])
  f.switchAccount(originalAccount)
  expect((await f.service.get(savedId)).id).toBe(savedId)
})
