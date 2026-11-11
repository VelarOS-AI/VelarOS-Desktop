import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'bun:test'

import { ConversationSessionStore } from '../../../../../src/main/application/state/ConversationSessionStore'
import { sha256Hex } from '../../../../../src/main/utils/storage'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'conversation-context-'))
  roots.push(root)
  const executionRoot = join(root, 'project')
  await mkdir(executionRoot)
  const store = new ConversationSessionStore(join(root, 'sessions'))
  const assertCurrent = (): void => {}
  const select = (personId: Nullable<string>, revision = 'initial') =>
    store.selectContext(
      'session',
      'account',
      {
        personId,
        executionRoot,
        handoff: null,
        configurationKey: sha256Hex(revision),
        binding: store.executionBinding('session', 'account', personId),
      },
      assertCurrent
    )
  return { root, executionRoot, store, select, assertCurrent }
}

test('同一人员连续执行复用上下文，换人及再次返回均使用新私有目录', async () => {
  const f = await fixture()
  expect(await f.store.read('session', 'account', f.assertCurrent)).toBeNull()
  const firstPerson = randomUUID()
  const first = await f.select(firstPerson)
  const same = await f.select(firstPerson)
  expect(same.context.id).toBe(first.context.id)
  expect(same.previousContextId).toBeNull()
  await writeFile(
    join(f.store.contextPath('session', first.context.id), 'private.txt'),
    'first-only'
  )
  const second = await f.select(randomUUID())
  expect(second.context.id).not.toBe(first.context.id)
  expect(second.previousContextId).toBe(first.context.id)
  expect(second.context.binding.executionIdentity).not.toBe(first.context.binding.executionIdentity)
  await expect(
    readFile(join(f.store.contextPath('session', second.context.id), 'private.txt'))
  ).rejects.toMatchObject({ code: 'ENOENT' })
  const returned = await f.select(firstPerson)
  expect(returned.context.id).not.toBe(first.context.id)
  expect(returned.context.binding.authorizationScope).toBe(first.context.binding.authorizationScope)
  const state = await new ConversationSessionStore(join(f.root, 'sessions')).read(
    'session',
    'account',
    f.assertCurrent
  )
  expect(state?.currentContextId).toBe(returned.context.id)
  expect(state?.contexts).toHaveLength(3)
  const historical = await f.store.readContext(
    'session',
    'account',
    first.context.id,
    f.assertCurrent
  )
  expect(historical.context?.binding).toEqual(first.context.binding)
  expect(historical.contexts.map(({ id, isCurrent }) => ({ id, isCurrent }))).toEqual([
    { id: first.context.id, isCurrent: false },
    { id: second.context.id, isCurrent: false },
    { id: returned.context.id, isCurrent: true },
  ])
  await expect(
    f.store.readContext('session', 'account', randomUUID(), f.assertCurrent)
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await f.store.read('session', 'account', f.assertCurrent))?.currentContextId).toBe(
    returned.context.id
  )
})

test('执行依赖变化切换上下文，共享项目资源与用户文件继续保留', async () => {
  const f = await fixture()
  const original = await f.select(null)
  await writeFile(join(f.store.resourcesPath('session'), 'receipt.json'), '{}')
  const changed = await f.select(null, 'new-runtime')
  expect(changed.context.id).not.toBe(original.context.id)
  expect(await readFile(join(f.store.resourcesPath('session'), 'receipt.json'), 'utf8')).toBe('{}')
  await writeFile(join(f.executionRoot, 'work.txt'), 'user work')
  await f.store.delete('session')
  expect(await readFile(join(f.executionRoot, 'work.txt'), 'utf8')).toBe('user work')
  expect(await f.store.read('session', 'account', f.assertCurrent)).toBeNull()
})

test('账号与固定执行目录保持一致，损坏和旧格式不会被读取或覆盖', async () => {
  const f = await fixture()
  await f.select(null)
  await expect(f.store.read('session', 'other', f.assertCurrent)).rejects.toMatchObject({
    code: 'PERMISSION',
  })
  await expect(
    f.store.selectContext(
      'session',
      'account',
      {
        personId: null,
        executionRoot: f.root,
        configurationKey: sha256Hex('other'),
        handoff: null,
        binding: f.store.executionBinding('session', 'account', null),
      },
      f.assertCurrent
    )
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const path = join(f.store.path('session'), 'conversation.json')
  await writeFile(path, '{broken')
  await expect(f.select(null)).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  expect(await readFile(path, 'utf8')).toBe('{broken')
  await mkdir(f.store.path('old'), { recursive: true })
  await writeFile(join(f.store.path('old'), 'person.json'), '{"version":1}')
  await expect(f.store.read('old', 'account', f.assertCurrent)).rejects.toMatchObject({
    code: 'STORAGE_READ_FAILED',
  })
})
