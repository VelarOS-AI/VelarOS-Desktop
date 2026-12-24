import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { mock } from 'bun:test'

import { TestFeatureActivation } from '../../../fixtures/builtinFeatures.ts'

const main = resolve(import.meta.dirname, '../../../../src/main')
const noop = () => {}
const appEvents = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => true,
  whenReady: async () => {},
  quit: () => appEvents.emit('will-quit'),
})
mock.module('electron', () => ({ app: appEvents, powerMonitor: new EventEmitter() }))
mock.module(join(main, 'bootstrap/assembly/SharedResources.ts'), () => ({
  shellEnvironment: { resolveShell: noop, dispose: noop },
}))
mock.module(join(main, 'bootstrap/ipc.ts'), () => ({
  createApplicationIpcRegistry: () => ({ register: () => noop }),
}))

const { MainServices } = await import(join(main, 'bootstrap/runtime/MainServices.ts'))
const { createApplication } = await import(join(main, 'bootstrap/runtime/ApplicationRuntime.ts'))
const { assemblePublicApi } = await import(join(main, 'bootstrap/assembly/PublicApiAssembly.ts'))
const { ScheduledTaskService } = await import(
  join(main, 'application/services/ScheduledTaskService.ts')
)

function pause(endpoint, token, id) {
  return new Promise((resolveStatus, reject) => {
    const call = request(
      `${endpoint}/v1/scheduled-tasks/${id}/pause`,
      {
        agent: false,
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      (response) => {
        response.on('error', reject)
        response.on('end', () => resolveStatus(response.statusCode))
        response.resume()
      }
    )
    call.on('error', reject)
    call.end()
  })
}

async function fixture(t, ...enabled) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-main-features-'))
  const features = Object.assign(new TestFeatureActivation(...enabled), {
    collect: noop,
    prepareBundled: async () => {},
    dispose: noop,
  })
  const path = join(root, 'scheduled-tasks.json')
  const ran = Promise.withResolvers()
  const tasks = new ScheduledTaskService({
    path,
    activation: () => features.access.signal('scheduled-tasks'),
    run: async ({ id }) => {
      ran.resolve(id)
      return '完成'
    },
    buildWorkflow: async () => assert.fail('测试计划已有工作流'),
    changed: noop,
  })
  const accountEvents = new EventEmitter()
  const api = assemblePublicApi({
    grantsPath: join(root, 'public-api-grants.json'),
    resourceRoot: root,
    getAccountSession: () => ({ accountId: 'local-account', sessionFamilyId: 'local-family' }),
    featureAccess: features.access,
    scheduledTasks: tasks,
    port: 0,
  })
  const idle = { close: noop, dispose: noop, interrupt: noop }
  const services = new MainServices(
    {
      ...api,
      features,
      featureAccess: features.access,
      scheduledTasks: tasks,
      hookBridge: { close: noop, reset: noop },
      hookTaskDelivery: idle,
      assistanceService: idle,
      runtimeInspection: idle,
      conversationRuntime: idle,
      cliService: idle,
      attachmentService: idle,
      shellHosts: idle,
      browserService: { start: noop, close: noop },
      historyService: idle,
      streamRecoveryStore: idle,
      workspaceRootService: idle,
      velarHookGuideRelay: { dispose: noop, clear: noop },
      velarHookHttpServer: { start: noop, stop: noop, revokeAuthenticatedConnections: noop },
      desktopUpdateService: { start: noop, reconnect: noop, dispose: noop },
      cloudAccountService: {
        ensureCredentialStorageAccess: noop,
        getSnapshot: noop,
        flushProductAnalytics: noop,
        subscribeSessionEnded(listener) {
          accountEvents.on('ended', listener)
          return () => accountEvents.off('ended', listener)
        },
      },
      productAnalyticsConsent: { start: noop, dispose: noop },
    },
    async () => {}
  )
  t.after(async () => {
    try {
      await services.disposeAsync()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  return { ...api, accountEvents, features, path, services, ran }
}

void test('主进程冷启恢复调度和正式 API，仅获暂停授权的应用可以直接操作本机计划', async (t) => {
  const f = await fixture(t, 'scheduled-tasks', 'open-api')
  const due = randomUUID()
  const future = randomUUID()
  const task = {
    enabled: true,
    readiness: 'ready',
    after: 0,
    name: '发布报告',
    prompt: '生成报告',
    locale: 'zh-CN',
    workflow: {
      version: 1,
      sourceTrialRunId: 'trial',
      generatedAt: 1,
      summary: '准备报告',
      steps: ['生成报告'],
      successCriteria: ['有完整报告'],
      blockedConditions: [],
      outputContract: 'Markdown',
    },
  }
  await writeFile(
    f.path,
    JSON.stringify({
      tasks: [
        { ...task, id: due, schedule: { frequency: 'once', start: '2020-01-01T09:00' } },
        { ...task, id: future, schedule: { frequency: 'once', start: '2099-01-01T09:00' } },
      ],
      runs: [],
    })
  )
  const { token } = f.publicApiGrants.issue({
    appId: 'scheduler',
    name: '本机应用',
    scopes: ['tasks:pause'],
    taskIds: 'all',
  })
  await Promise.all([f.services.warmup(), f.services.warmup()])
  assert.equal(await f.ran.promise, due)
  const first = f.publicApi.endpoint
  assert.match(first, /^http:\/\/127\.0\.0\.1:\d+$/u)
  assert.equal(await pause(first, token, future), 204)
  assert.equal(await pause(first, token, randomUUID()), 403)
  const state = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(state.tasks.find(({ id }) => id === future).readiness, 'paused')
  assert.deepEqual(
    state.runs.map(({ taskId }) => taskId),
    [due]
  )

  await f.features.set('open-api', false)
  assert.equal(f.publicApi.endpoint, null)
  await assert.rejects(pause(first, token, future), { code: 'ECONNREFUSED' })
  await f.features.set('open-api', true)
  const second = f.publicApi.endpoint
  await f.features.set('scheduled-tasks', false)
  assert.equal(await pause(second, token, future), 403)
  await f.features.set('scheduled-tasks', true)
  assert.equal(await pause(second, token, future), 204)
  await f.features.set('open-api', false)
  f.accountEvents.emit('ended')
  await f.features.set('open-api', true)
  const reopened = f.publicApi.endpoint
  assert.equal(await pause(reopened, token, future), 401)
  const closed = f.services.disposeAsync()
  assert.equal(f.publicApi.endpoint, null)
  await closed
  assert.equal(f.accountEvents.listenerCount('ended'), 0)
  await f.features.set('open-api', true)
  await assert.rejects(pause(reopened, token, future), { code: 'ECONNREFUSED' })
})

void test('关闭的内置服务冷启不占端口、不触碰计划文件；两项服务可独立启用', async (t) => {
  const f = await fixture(t)
  await writeFile(f.path, '{existing')
  await f.services.warmup()
  assert.equal(f.publicApi.endpoint, null)
  assert.equal(await readFile(f.path, 'utf8'), '{existing')
  await assert.rejects(f.features.set('scheduled-tasks', true), SyntaxError)
  await f.features.set('open-api', true)
  assert.ok(f.publicApi.endpoint)
  await writeFile(f.path, JSON.stringify({ tasks: [], runs: [] }))
  await f.features.set('scheduled-tasks', true)
})

void test('Pro 安装介质仍在解压时首窗已能打开，重复注册 IPC 只预热一次', async (t) => {
  const f = await fixture(t)
  const started = Promise.withResolvers()
  const prepared = Promise.withResolvers()
  let preparations = 0
  f.features.prepareBundled = () => {
    preparations++
    started.resolve()
    return prepared.promise
  }
  let opened = false
  const application = createApplication({
    prepareBeforeReady: noop,
    prepareAfterReady: noop,
    acquireStorage: () => true,
    createServices: () => f.services,
    prepareWindows: noop,
    openMainWindow: async () => {
      opened = true
    },
    focusMainWindow: noop,
    closeMainWindow: noop,
  })
  const startup = application.start()
  try {
    await started.promise
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(opened, true)
    assert.equal(await startup, 'ready')
    f.services.registerHandlers()
    assert.equal(preparations, 1)
  } finally {
    prepared.resolve()
    await application.shutdown()
  }
})
