import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { IpcChannel } from '@velaros/ipc'
import { mock } from 'bun:test'

// 仅替换 Electron 的进程传输。门面、preload、sender、schema 和 HTTP 均走产品入口。
const handlers = new Map()
mock.module('electron', () => ({
  BrowserWindow: {},
  webUtils: {},
  ipcMain: {
    handle: (channel, handler) => handlers.set(channel, handler),
    removeHandler: (channel) => handlers.delete(channel),
  },
}))
const { createPublicApiIpc } = await import('@main/adapters/ipc/PublicApiIpc')
const { PublicApiServer } = await import('@main/adapters/publicApi/PublicApiServer')
const { PublicApiGrantStore } = await import('@main/infrastructure/storage/PublicApiGrantStore')
const { createRendererIpcBridge } = await import('../../../../../../src/preload/IpcBridge.ts')

const desktop = { url: 'file:///desktop/index.html' }
desktop.top = desktop
let senderFrame = desktop
const bridge = createRendererIpcBridge({
  invoke: async (channel, ...args) => {
    const result = await handlers.get(channel)({ senderFrame }, ...args)
    if (channel !== IpcChannel.PublicApi_Issue || !result.ok) {
      assert(!JSON.stringify(result).includes('vpa1.'), 'Only an issue receipt can contain a token')
    }
    return result
  },
})
globalThis.window = { electron: { ipcRenderer: bridge } }
const { rendererIpc } = await import('@/ipc')
const { getDebugIpcEntries } = await import('@/hooks/debug/debugIpcTraceStore')

const root = await mkdtemp(join(tmpdir(), 'velaros-public-api-ipc-'))
const grantPath = join(root, 'grants.json')
const firstSession = { accountId: 'a', sessionFamilyId: 'shared-session' }
let session = firstSession
const task = {
  id: '845e19ca-11d8-4bf1-b9fe-67e4190e5258',
  name: 'Daily report',
  enabled: true,
  readiness: 'ready',
  nextAt: 1,
}
const { PublicApiProviderRegistry, discoveryProvider } =
  await import('@main/adapters/publicApi/PublicApiCapabilities')
const { scheduledTasksPublicApiProvider } =
  await import('@main/adapters/publicApi/ScheduledTasksPublicApiProvider')
const registry = new PublicApiProviderRegistry([
  discoveryProvider,
  scheduledTasksPublicApiProvider({
    list: async () => ({ tasks: [task] }),
    command: () => assert.fail('read only'),
    ownsTask: () => true,
  }),
])
const validate = registry.validateGrant.bind(registry)
const grants = new PublicApiGrantStore(grantPath, () => session, root, validate)
const server = new PublicApiServer({
  grants,
  registry,
  port: 0,
  isApiEnabled: () => true,
  isFeatureEnabled: () => true,
})
const catalog = registry.catalog
const release = createPublicApiIpc({ grants, server }).register()
const api = rendererIpc.publicApi
const application = {
  appId: 'com.example.reader',
  name: 'Reader',
  scopes: ['tasks:read'],
}

function value(result) {
  assert.equal(result.ok, true, result.error?.message)
  return result.data
}

function rejected(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}

try {
  assert.deepEqual(value(await api.list()), { catalog, endpoint: null, apps: [] })
  rejected(await api.issue(application), 'UNAVAILABLE')
  const endpoint = await server.start()
  assert.ok(endpoint)

  for (const frame of [
    { url: desktop.url, top: desktop },
    { url: 'velaros-feature://test/index.html' },
  ]) {
    frame.top ??= frame
    senderFrame = frame
    for (const result of [
      await api.list(),
      await api.issue(application),
      await api.setScopes({ appId: application.appId, scopes: [] }),
      await api.revoke(application.appId),
    ]) {
      rejected(result, 'FORBIDDEN')
    }
  }
  senderFrame = desktop
  rejected(await bridge.invoke(IpcChannel.PublicApi_List, {}), 'VALIDATION')
  rejected(await api.issue({ ...application, token: 'client-supplied' }), 'VALIDATION')
  rejected(await api.issue({ ...application, scopes: ['tasks:run'] }), 'VALIDATION')
  rejected(
    await api.issue({ ...application, resources: { 'scheduled-tasks': ['*'] } }),
    'VALIDATION'
  )
  rejected(
    await api.setScopes({ appId: application.appId, scopes: ['tasks:read', 'tasks:read'] }),
    'VALIDATION'
  )
  rejected(await api.revoke(''), 'VALIDATION')
  assert.deepEqual(value(await api.list()), { catalog, endpoint, apps: [] })

  const issued = value(await api.issue(application))
  assert.deepEqual(issued.app, { ...application, resources: {} })
  const readTasks = (token) =>
    fetch(`${endpoint}/v1/scheduled-tasks`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
    })
  const initial = await readTasks(issued.token)
  assert.equal(initial.status, 200)
  assert.deepEqual(await initial.json(), { tasks: [] })
  const scoped = { ...issued.app, resources: { 'scheduled-tasks': [task.id] } }
  assert.deepEqual(
    value(
      await api.setScopes({
        appId: scoped.appId,
        scopes: scoped.scopes,
        resources: scoped.resources,
      })
    ),
    scoped
  )
  assert.deepEqual(await (await readTasks(issued.token)).json(), { tasks: [task] })
  assert.deepEqual(value(await api.list()), { catalog, endpoint, apps: [scoped] })

  const rotated = value(await api.issue(scoped))
  assert(rotated.token !== issued.token)
  assert.equal((await readTasks(issued.token)).status, 401)
  assert.equal((await readTasks(rotated.token)).status, 200)
  const disk = await readFile(grantPath, 'utf8')
  for (const { token } of [issued, rotated]) assert(!disk.includes(token.split('.')[1]))
  assert.equal(value(await api.revoke(scoped.appId)), true)
  assert.equal((await readTasks(rotated.token)).status, 401)
  assert.equal(value(await api.revoke(scoped.appId)), false)

  const firstAccountGrant = value(await api.issue(scoped))
  session = null
  grants.clearSession()
  assert.deepEqual(value(await api.list()), {
    catalog: { operations: [], resources: [] },
    endpoint: null,
    apps: [],
  })
  rejected(await api.issue(scoped), 'AUTH')
  rejected(await api.setScopes({ appId: scoped.appId, scopes: [] }), 'AUTH')
  assert.equal(value(await api.revoke(scoped.appId)), false)
  const signedOut = await readTasks(firstAccountGrant.token)
  assert.equal(signedOut.status, 401)
  assert.equal(signedOut.headers.get('www-authenticate'), 'Bearer realm="VelarOS"')

  session = { ...firstSession, accountId: 'b' }
  assert.deepEqual(value(await api.list()), { catalog, endpoint, apps: [] })
  rejected(await api.setScopes({ appId: scoped.appId, scopes: [] }), 'NOT_FOUND')
  assert.equal(value(await api.revoke(scoped.appId)), false)
  const secondAccountGrant = value(await api.issue({ ...application, resources: {} }))
  assert.deepEqual(await (await readTasks(secondAccountGrant.token)).json(), { tasks: [] })
  assert.equal((await readTasks(firstAccountGrant.token)).status, 401)
  grants.clearSession()
  session = firstSession
  assert.deepEqual(value(await api.list()), { catalog, endpoint, apps: [] })
  assert.equal((await readTasks(firstAccountGrant.token)).status, 401)
  assert.equal((await readTasks(secondAccountGrant.token)).status, 401)

  const remaining = value(await api.issue(scoped))
  await server.stop()
  assert.deepEqual(value(await api.list()), { catalog, endpoint: null, apps: [scoped] })
  rejected(await api.setScopes({ appId: scoped.appId, scopes: [] }), 'UNAVAILABLE')
  assert.equal(value(await api.revoke(scoped.appId)), true)
  assert.equal(
    new PublicApiGrantStore(grantPath, () => session, root, validate).authenticate(remaining.token),
    null
  )
  assert.deepEqual(getDebugIpcEntries(), [])
} finally {
  release()
  await server.stop()
  await rm(root, { recursive: true, force: true })
}
assert.equal(handlers.size, 0)
console.info('Public API credential lifecycle verified')
