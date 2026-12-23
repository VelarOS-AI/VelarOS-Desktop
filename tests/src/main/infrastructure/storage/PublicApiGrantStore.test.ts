import {
  discoveryProvider,
  PublicApiProviderRegistry,
} from '@main/adapters/publicApi/PublicApiCapabilities'
import { scheduledTasksPublicApiProvider } from '@main/adapters/publicApi/ScheduledTasksPublicApiProvider'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'

import {
  type PublicApiGrantSession,
  PublicApiGrantStore,
} from '@main/infrastructure/storage/PublicApiGrantStore'

const TaskId = 'acaea4eb-b445-47eb-a670-0b1d53ad1234'
const firstSession = () => ({ accountId: 'first-account', sessionFamilyId: 'first-family' })

const registry = new PublicApiProviderRegistry([
  discoveryProvider,
  scheduledTasksPublicApiProvider({
    list: async () => ({ tasks: [] }),
    command: async () => {},
    ownsTask: () => true,
  }),
])
const validate = registry.validateGrant.bind(registry)
function openStore(path: string): PublicApiGrantStore {
  return new PublicApiGrantStore(path, firstSession, dirname(path), validate)
}

async function grantPath(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-public-grants-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return join(root, 'private', 'grants.json')
}

void test('per-app grants survive restart, rotate independently and expose only a one-time secret', async (t) => {
  const path = await grantPath(t)
  const store = openStore(path)
  assert.deepEqual(store.list(), [])
  const one = store.issue({
    appId: 'dev.example.one',
    name: 'Reports',
    scopes: ['tasks:read'],
    resources: { 'scheduled-tasks': [TaskId] },
  })
  const two = store.issue({ appId: 'dev.example.two', name: 'Reports', scopes: ['tasks:pause'] })
  assert.notEqual(one.token, two.token)
  assert.deepEqual(two.app.resources, {})
  const stored = await readFile(path, 'utf8')
  assert(!stored.includes(one.token))
  assert(!stored.includes(two.token))
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.deepEqual(Object.keys(store.list()[0]).sort(), ['appId', 'name', 'resources', 'scopes'])
  assert(
    !stored.includes(firstSession().accountId) && !stored.includes(firstSession().sessionFamilyId)
  )
  const restored = openStore(path)
  assert.deepEqual(restored.authenticate(one.token), one.app)
  assert.deepEqual(restored.authenticate(two.token), two.app)
  assert.equal(restored.authenticate(JSON.parse(stored).apps[0].digest), null)

  const listed = restored.list()[0]
  listed.scopes.push('tasks:pause')
  assert.notEqual(listed.resources['scheduled-tasks'], 'all')
  if (listed.resources['scheduled-tasks'] !== 'all') listed.resources['scheduled-tasks'].length = 0
  assert.deepEqual(restored.authenticate(one.token), one.app)
  const updated = restored.setScopes(two.app.appId, ['tasks:read', 'tasks:pause'], {
    'scheduled-tasks': 'all',
  })
  assert.deepEqual(restored.authenticate(two.token), updated)
  assert.deepEqual(restored.setScopes(one.app.appId, []).resources['scheduled-tasks'], [TaskId])
  const replacement = restored.issue({ ...one.app, resources: { 'scheduled-tasks': [] } })
  assert.notEqual(replacement.token, one.token)
  assert.equal(restored.authenticate(one.token), null)
  assert.deepEqual(restored.authenticate(replacement.token), replacement.app)
  assert.equal(restored.revoke(one.app.appId), true)
  assert.equal(restored.revoke(one.app.appId), false)
  const restarted = openStore(path)
  assert.equal(restarted.authenticate(replacement.token), null)
  assert.deepEqual(restarted.list(), [updated])
  assert.deepEqual(restarted.authenticate(two.token), updated)
})

void test('invalid scopes, task IDs and damaged grant files fail closed', async (t) => {
  const path = await grantPath(t)
  const store = openStore(path)
  const { app, token } = store.issue({ appId: 'reader', name: 'Reader', scopes: ['tasks:read'] })
  assert.throws(() => store.setScopes(app.appId, ['tasks:run']))
  assert.throws(() =>
    store.setScopes(app.appId, ['tasks:read'], { 'scheduled-tasks': ['anything'] })
  )
  assert.throws(() => store.issue({ ...app, appId: '' }))
  assert.deepEqual(store.authenticate(token), app)
  const saved = JSON.parse(await readFile(path, 'utf8'))
  const invalid = JSON.stringify({ ...saved, apps: [{ ...saved.apps[0], digest: 'broken' }] })
  await writeFile(path, invalid)
  const reopened = openStore(path)
  assert.throws(() => reopened.authenticate(token))
  assert.throws(() => reopened.issue(app))
  assert.equal(await readFile(path, 'utf8'), invalid)
})

void test('unscoped format v1 credentials expire and the same app can receive a fresh grant', async (t) => {
  const path = await grantPath(t)
  const { app, token } = openStore(path).issue({
    appId: 'reader',
    name: 'Reader',
    scopes: ['tasks:read'],
  })
  const saved = JSON.parse(await readFile(path, 'utf8'))
  const { resources: _resources, ...legacy } = saved.apps[0]
  await writeFile(
    path,
    JSON.stringify({ version: 1, owner: saved.owner, apps: [{ ...legacy, taskIds: 'all' }] })
  )
  const reopened = openStore(path)
  assert.equal(reopened.authenticate(token), null)
  assert.deepEqual(reopened.list(), [])
  const replacement = reopened.issue(app)
  const current = openStore(path)
  assert.equal(current.authenticate(token), null)
  assert.deepEqual(current.authenticate(replacement.token)?.resources, {})
  assert.equal(JSON.parse(await readFile(path, 'utf8')).version, 2)
})

void test('a failed save does not publish a grant change or revoke a different credential', async (t) => {
  const path = await grantPath(t)
  const store = openStore(path)
  const { app, token } = store.issue({ appId: 'reader', name: 'Reader', scopes: ['tasks:read'] })
  await rename(path, `${path}.saved`)
  await mkdir(path)
  assert.throws(() => store.issue({ ...app, scopes: ['tasks:pause'] }))
  assert.throws(() => store.revoke(app.appId))
  assert.deepEqual(store.authenticate(token), app)
  await rm(path, { recursive: true })
  await rename(`${path}.saved`, path)
  assert.equal(store.revoke(app.appId), true)
  assert.equal(openStore(path).authenticate(token), null)
})

void test('both account and session family bind grants, including after a cold start', async (t) => {
  const path = await grantPath(t)
  let session: Nullable<PublicApiGrantSession> = firstSession()
  const open = () => new PublicApiGrantStore(path, () => session, dirname(path), validate)
  const store = open()
  const reader = store.issue({
    appId: 'reader',
    name: 'A',
    scopes: ['tasks:read'],
    resources: { 'scheduled-tasks': [TaskId] },
  })
  session = null
  const cold = open()
  assert.deepEqual(cold.list(), [])
  assert.equal(cold.authenticate(reader.token), null)
  assert.throws(() => cold.issue(reader.app), { code: 'AUTH' })
  session = firstSession()
  assert.deepEqual(cold.authenticate(reader.token), reader.app)

  session = { ...firstSession(), accountId: 'second-account' }
  assert.deepEqual(cold.list(), [])
  assert.equal(cold.authenticate(reader.token), null)
  assert.throws(() => cold.setScopes('reader', ['tasks:pause']), { code: 'NOT_FOUND' })
  assert.equal(cold.revoke('reader'), false)
  const writer = cold.issue({ appId: 'reader', name: 'B', scopes: ['tasks:pause'] })
  assert.deepEqual(cold.list(), [writer.app])
  assert.equal(cold.authenticate(reader.token), null)
  session = { ...session, sessionFamilyId: 'new-family' }
  assert.equal(open().authenticate(writer.token), null)
  session = firstSession()
  assert.equal(open().authenticate(reader.token), null)
})

void test('a logout erases grants even if the same shared login is adopted again', async (t) => {
  const path = await grantPath(t)
  const store = openStore(path)
  const { app, token } = store.issue({ appId: 'reader', name: 'Reader', scopes: ['tasks:read'] })
  store.clearSession()
  assert.equal(store.authenticate(token), null)
  const reopened = openStore(path)
  assert.deepEqual(reopened.list(), [])
  assert.equal(reopened.authenticate(token), null)
  const replacement = reopened.issue(app)
  assert(replacement.token !== token)
  assert.deepEqual(reopened.authenticate(replacement.token), app)
})

void test('a failed logout cleanup cannot restore the previous in-memory or on-disk token', async (t) => {
  const path = await grantPath(t)
  const store = openStore(path)
  const { token } = store.issue({ appId: 'reader', name: 'Reader', scopes: ['tasks:read'] })
  await rename(path, `${path}.saved`)
  await mkdir(path)
  assert.throws(() => store.clearSession())
  assert.throws(() => store.authenticate(token))
  await rm(path, { recursive: true })
  await rename(`${path}.saved`, path)
  assert.equal(store.authenticate(token), null)
  assert.equal(openStore(path).authenticate(token), null)
})

void test('an all-tasks grant cannot move between libraries sharing the same desktop credential file', async (t) => {
  const path = await grantPath(t)
  const library = (name: string) =>
    new PublicApiGrantStore(path, firstSession, join(dirname(path), name), validate)
  const one = library('data-a').issue({
    appId: 'reader',
    name: 'Reader',
    scopes: ['tasks:read'],
    resources: { 'scheduled-tasks': 'all' },
  })
  assert.deepEqual(library('data-a').authenticate(one.token), one.app)
  const other = library('data-b')
  assert.equal(other.authenticate(one.token), null)
  assert.deepEqual(other.list(), [])
  assert.equal(other.revoke(one.app.appId), false)
  const two = other.issue(one.app)
  assert.deepEqual(other.authenticate(two.token), two.app)
  const reopened = library('data-a')
  assert.equal(reopened.authenticate(two.token), null)
  assert.equal(reopened.authenticate(one.token), null)
})
