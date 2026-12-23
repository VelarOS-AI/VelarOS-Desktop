import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import type { PublicApiScope } from '@velaros/ipc'

import { discoveryProvider } from '@main/adapters/publicApi/PublicApiCapabilities'
import {
  scheduledTasksPublicApiProvider,
  type PublicTaskAccess,
} from '@main/adapters/publicApi/ScheduledTasksPublicApiProvider'
import { ScheduledTaskService } from '@main/application/services/ScheduledTaskService'
import {
  type ScheduledTaskEntry,
  ScheduledTaskStore,
} from '@main/infrastructure/storage/ScheduledTaskStore'

import { request, serveProviders } from './publicApiFixture'

const Catalog = '/v1/capabilities'
const Tasks = '/v1/scheduled-tasks'
const Report = 'eeee1111-aaaa-4444-8000-000000000001'
const Other = 'eeee1111-aaaa-4444-8000-000000000002'
const Hidden = 'eeee1111-aaaa-4444-8000-000000000003'
const Missing = 'eeee1111-aaaa-4444-8000-000000000004'
const Start = '2099-11-15T13:30'
const Summary = {
  id: Report,
  name: 'Report',
  enabled: true,
  readiness: 'ready' as const,
  nextAt: new Date(Start).getTime(),
}

async function setup(t: TestContext, tasks?: Pick<PublicTaskAccess, 'list' | 'command'>) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-public-api-'))
  const taskPath = join(root, 'scheduled-tasks.json')
  const scheduler = new ScheduledTaskService({
    path: taskPath,
    changed() {},
    async run() {
      assert.fail('No task execution is expected')
    },
    async buildWorkflow() {
      assert.fail('No workflow generation is expected')
    },
  })
  const calls = { lists: 0, pauses: [] as string[] }
  const service = tasks ?? scheduler
  const fixture = serveProviders(root, [
    discoveryProvider,
    scheduledTasksPublicApiProvider({
      ownsTask: (id) => id !== Hidden,
      list() {
        calls.lists++
        return service.list()
      },
      command(command, beforeApply) {
        calls.pauses.push(command.id)
        return service.command(command, beforeApply)
      },
    }),
  ])
  t.after(async () => {
    await fixture.server.stop()
    await scheduler.close()
    await rm(root, { recursive: true, force: true })
  })
  return { ...fixture, calls, scheduler, taskPath }
}

function plan(id: string, name: string): ScheduledTaskEntry {
  return {
    id,
    name,
    prompt: 'Private prompt',
    schedule: { start: Start, frequency: 'once' },
    after: Date.now(),
    enabled: true,
    readiness: 'ready',
    workflow: {
      version: 1,
      sourceTrialRunId: 'trial',
      generatedAt: 1,
      summary: 'Private workflow',
      steps: ['Prepare'],
      successCriteria: ['Ready'],
      blockedConditions: [],
      outputContract: 'Report',
    },
  }
}

void test('native applications discover their scopes, read selected task summaries and pause through the scheduler', async (t) => {
  const { server, grants, calls, scheduler, taskPath } = await setup(t)
  await new ScheduledTaskStore(taskPath).write({
    tasks: [plan(Report, 'Report'), plan(Other, 'Other app'), plan(Hidden, 'Local only')],
    runs: [
      {
        id: 'run',
        taskId: Report,
        trigger: 'manual',
        dueAt: 1,
        startedAt: 1,
        status: 'completed',
        text: 'Private output',
      },
    ],
  })
  const reader = grants.issue({
    appId: 'reader',
    name: 'Reader',
    scopes: ['capabilities:read', 'tasks:read'],
    resources: { 'scheduled-tasks': [Report, Hidden] },
  })
  const writer = grants.issue({
    appId: 'writer',
    name: 'Writer',
    scopes: ['tasks:pause'],
    resources: { 'scheduled-tasks': [Report, Hidden] },
  })
  const endpoint = await server.start()
  assert.ok(endpoint)
  const catalog = await request(endpoint, Catalog, reader)
  assert.equal(catalog.status, 200)
  assert.equal(catalog.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(catalog.body).capabilities, [
    { scope: 'capabilities:read', feature: 'open-api', method: 'GET', path: Catalog, version: 1 },
    { scope: 'tasks:read', feature: 'scheduled-tasks', method: 'GET', path: Tasks, version: 1 },
  ])
  assert.equal(calls.lists, 0)
  const list = await request(endpoint, Tasks, reader)
  assert.equal(list.status, 200)
  assert.deepEqual(JSON.parse(list.body), { tasks: [Summary] })
  const pause = (id: string, token: string) =>
    request(endpoint, `${Tasks}/${id}/pause`, { method: 'POST', token })
  assert.equal((await request(endpoint, Tasks, writer)).status, 403)
  assert.equal((await pause(Report, reader.token)).status, 403)
  for (const id of [Hidden, Other, Missing]) {
    const denied = await pause(id, writer.token)
    assert.equal(denied.status, 403)
    assert.deepEqual(JSON.parse(denied.body), { error: 'forbidden' })
  }
  assert.deepEqual(calls.pauses, [])
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await pause(Report, writer.token)
    assert.equal(result.status, 204)
    assert.equal(result.body, '')
  }
  const snapshot = await scheduler.list()
  assert.deepEqual(
    snapshot.tasks.map(({ id, enabled }) => [id, enabled]),
    [
      [Report, false],
      [Other, true],
      [Hidden, true],
    ]
  )
  assert.equal(snapshot.tasks[0].readiness, 'paused')
  assert.deepEqual(calls.pauses, [Report, Report])
  grants.setScopes(writer.app.appId, ['tasks:pause'], { 'scheduled-tasks': 'all' })
  assert.equal((await pause(Missing, writer.token)).status, 404)
  grants.revoke(writer.app.appId)
  assert.equal((await pause(Report, writer.token)).status, 401)
  assert.equal((await request(endpoint, Tasks, reader)).status, 200)
})

void test('HTTP accepts only native loopback, an application Bearer and the three bodyless operations', async (t) => {
  const { server, grants, calls } = await setup(t)
  const { token } = grants.issue({
    appId: 'native',
    name: 'Native',
    scopes: ['capabilities:read', 'tasks:read', 'tasks:pause'],
    resources: { 'scheduled-tasks': 'all' },
  })
  const endpoint = await server.start()
  assert.ok(endpoint)
  const unauthorized = await request(endpoint, Catalog)
  assert.equal(unauthorized.status, 401)
  assert.equal(unauthorized.headers['www-authenticate'], 'Bearer realm="VelarOS"')
  assert.equal((await request(endpoint, Catalog, { token: 'test-hook-credential' })).status, 401)
  assert.equal(
    (await request(endpoint, Catalog, { headers: { 'x-velar-hook-token': token } })).status,
    401
  )
  assert.equal((await request(endpoint, `${Catalog}?token=${token}`)).status, 401)
  for (const headers of [
    { Host: 'untrusted.invalid' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'same-origin' },
  ] as Record<string, string>[]) {
    assert.equal((await request(endpoint, Catalog, { token, headers })).status, 403)
  }
  assert.equal((await request(endpoint, '/v2/capabilities', { token })).status, 406)
  for (const path of [
    '/v1/commands',
    '/v1/apps',
    '/v1/hooks/command',
    `${Tasks}/${Report}/run`,
    `${Tasks}/invalid/pause`,
    `${Tasks}?extra=true`,
  ]) {
    assert.equal((await request(endpoint, path, { token, method: 'POST' })).status, 404)
  }
  const wrongMethod = await request(endpoint, `${Tasks}/${Report}/pause`, { token })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')
  assert.equal(
    (await request(endpoint, `${Tasks}/${Report}/pause`, { method: 'POST', token, body: '{}' }))
      .status,
    400
  )
  assert.deepEqual(calls, { lists: 0, pauses: [] })
})

void test('feature, API and local permission changes apply to active listeners and the catalog', async (t) => {
  const { server, grants, state, calls } = await setup(t)
  const app = grants.issue({
    appId: 'local',
    name: 'Local',
    scopes: ['capabilities:read', 'tasks:read', 'tasks:pause'],
    resources: { 'scheduled-tasks': 'all' },
  })
  state.api = false
  assert.equal(await server.start(), null)
  state.api = true
  state.disabled.add('open-api')
  assert.equal(await server.start(), null)
  state.disabled.delete('open-api')
  const [endpoint, second] = await Promise.all([server.start(), server.start()])
  assert.ok(endpoint)
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/u)
  assert.equal(second, endpoint)
  assert.equal(server.endpoint, endpoint)
  state.disabled.add('scheduled-tasks')
  const disabled = await request(endpoint, Tasks, app)
  assert.equal(disabled.status, 403)
  assert.deepEqual(JSON.parse(disabled.body), { error: 'feature_disabled' })
  assert.equal(
    (await request(endpoint, `${Tasks}/${Report}/pause`, { ...app, method: 'POST' })).status,
    403
  )
  const available = async () =>
    JSON.parse((await request(endpoint, Catalog, app)).body).capabilities.map(
      (capability: { scope: string }) => capability.scope
    )
  assert.deepEqual(await available(), ['capabilities:read'])
  state.disabled.delete('scheduled-tasks')
  state.denied.add('tasks:read')
  assert.deepEqual(await available(), ['capabilities:read', 'tasks:pause'])
  assert.equal((await request(endpoint, Tasks, app)).status, 403)
  state.disabled.add('open-api')
  assert.equal((await request(endpoint, Catalog, app)).status, 503)
  state.disabled.delete('open-api')
  state.api = false
  assert.equal((await request(endpoint, Tasks, app)).status, 503)
  assert.deepEqual(calls, { lists: 0, pauses: [] })
  assert.equal(await server.start(), null)
  assert.equal(server.endpoint, null)
  await assert.rejects(request(endpoint, Catalog, app))
  state.api = true
  const pending = server.start()
  const stopping = server.stop()
  const restarting = server.start()
  assert.equal(await pending, null)
  await stopping
  const restarted = await restarting
  assert.ok(restarted)
  assert.equal((await request(restarted, Catalog, app)).status, 200)
})

void test('the scheduler rechecks a queued pause before touching the local task', async (t) => {
  let changeAccess: () => void
  const { server, grants, scheduler, taskPath, state } = await setup(t, {
    list: () => assert.fail('A pause-only app does not need to list tasks'),
    command(command, beforeApply): Promise<void> {
      // 真正的业务命令已提交，恢复和串行写入还在排队。
      const pending = scheduler.command(command, beforeApply)
      changeAccess()
      return pending
    },
  })
  await new ScheduledTaskStore(taskPath).write({ tasks: [plan(Report, 'Report')], runs: [] })
  const endpoint = await server.start()
  assert.ok(endpoint)
  const application = {
    appId: 'writer',
    name: 'Writer',
    scopes: ['tasks:pause'] satisfies PublicApiScope[],
    resources: { 'scheduled-tasks': [Report] },
  }
  const pause = () =>
    request(endpoint, `${Tasks}/${Report}/pause`, { ...grants.issue(application), method: 'POST' })
  changeAccess = () => {
    grants.revoke(application.appId)
  }
  assert.equal((await pause()).status, 401)
  changeAccess = () => {
    state.session = { accountId: 'second', sessionFamilyId: 'two' }
  }
  assert.equal((await pause()).status, 401)
  changeAccess = () => {
    grants.clearSession()
  }
  assert.equal((await pause()).status, 401)
  changeAccess = () => {
    grants.setScopes(application.appId, application.scopes, { 'scheduled-tasks': [] })
  }
  assert.equal((await pause()).status, 403)
  changeAccess = () => {
    state.disabled.add('scheduled-tasks')
  }
  const disabled = await pause()
  assert.equal(disabled.status, 403)
  assert.deepEqual(JSON.parse(disabled.body), { error: 'feature_disabled' })
  assert.equal((await scheduler.list()).tasks[0].enabled, true)
})

for (const change of [
  'credential',
  'account',
  'relogin',
  'scope',
  'resources',
  'feature',
  'api',
] as const) {
  void test(`pending task read observes a change to ${change} before releasing data`, async (t) => {
    const entered = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const { server, grants, state } = await setup(t, {
      async list() {
        entered.resolve()
        await finish.promise
        return { tasks: [Summary] }
      },
      async command() {
        assert.fail('No command is expected')
      },
    })
    const app = grants.issue({
      appId: 'reader',
      name: 'Reader',
      scopes: ['tasks:read'],
      resources: { 'scheduled-tasks': 'all' },
    })
    const endpoint = await server.start()
    assert.ok(endpoint)
    const pending = request(endpoint, Tasks, app)
    await Promise.race([
      entered.promise,
      pending.then(({ status }) => assert.fail(`Unexpected early response ${status}`)),
    ])
    switch (change) {
      case 'credential':
        grants.revoke(app.app.appId)
        break
      case 'account':
        state.session = { accountId: 'second', sessionFamilyId: 'two' }
        break
      case 'relogin': {
        const previous = state.session
        state.session = null
        grants.clearSession()
        state.session = previous
        break
      }
      case 'scope':
        grants.setScopes(app.app.appId, [])
        break
      case 'resources':
        grants.setScopes(app.app.appId, ['tasks:read'], { 'scheduled-tasks': [] })
        break
      case 'feature':
        state.disabled.add('scheduled-tasks')
        break
      case 'api':
        state.api = false
        break
    }
    finish.resolve()
    const response = await pending
    assert.equal(
      response.status,
      {
        credential: 401,
        account: 401,
        relogin: 401,
        scope: 403,
        resources: 200,
        feature: 403,
        api: 503,
      }[change]
    )
    assert(!response.body.includes(Report))
    if (change === 'resources') assert.deepEqual(JSON.parse(response.body), { tasks: [] })
  })
}
