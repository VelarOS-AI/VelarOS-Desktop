import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'

import {
  mcpHostProvider,
  type ControlledAuthorApiBinding,
} from '@main/adapters/publicApi/ControlledAuthorApiProvider'
import {
  discoveryProvider,
  NoToolArguments,
  PublicApiProviderRegistry,
  type PublicApiOperation,
  type PublicApiProvider,
} from '@main/adapters/publicApi/PublicApiCapabilities'
import { scheduledTasksPublicApiProvider } from '@main/adapters/publicApi/ScheduledTasksPublicApiProvider'
import { callTool, serveProviders } from './publicApiFixture'

const title = { 'zh-CN': '书签', 'en-US': 'Bookmarks' }
const bookmark = 'bookmarks:rename'
const invoke = 'feature-operations:invoke'
const discover = 'capabilities:read'
const client = { appId: 'reader', name: 'Reader' }
const sharedId = '845e19ca-11d8-4bf1-b9fe-67e4190e5258'

async function listen(t: TestContext, providers: PublicApiProvider[]) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-providers-'))
  const fixture = serveProviders(root, providers)
  t.after(async () => {
    await fixture.server.stop()
    await rm(root, { recursive: true, force: true })
  })
  const endpoint = await fixture.server.start()
  assert.ok(endpoint)
  return { ...fixture, endpoint }
}

function bookmarks(write: (id: string, title: string, recheck: () => void) => Promise<void>) {
  const input = z.strictObject({ title: z.string().min(1) })
  const rename: PublicApiOperation<z.infer<typeof input>> = {
    scope: bookmark,
    mcp: { name: 'rename', description: 'Rename' },
    byId: true,
    resource: 'bookmarks',
    label: title,
    input,
    async handle({ resourceId, recheck }, { title }) {
      await write(resourceId!, title, recheck)
    },
  }
  return {
    owner: 'reading-list',
    resources: [
      {
        key: 'bookmarks',
        matchesId: (id) => /^[a-z0-9-]+$/u.test(id),
        allowAll: false,
        label: title,
        options: () => [
          { id: sharedId, label: title },
          { id: 'inbox', label: title },
        ],
      },
    ],
    operations: [rename],
  } satisfies PublicApiProvider
}

void test('a second host provider registers its own method, input and resource grants', async (t) => {
  const committed: string[] = []
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const provider = bookmarks(async (id, title, recheck) => {
    if (title === 'pending') {
      entered.resolve()
      await resume.promise
    }
    recheck()
    committed.push(`${id}/${title}`)
  })
  const tasks = scheduledTasksPublicApiProvider({
    list: async () => ({ tasks: [] }),
    command: async () => {},
    ownsTask: (id) => id === sharedId,
  })
  const { endpoint, grants, state } = await listen(t, [discoveryProvider, provider, tasks])
  const { token } = grants.issue({
    ...client,
    scopes: [discover, bookmark, 'tasks:pause'],
    resources: { bookmarks: ['inbox'], 'scheduled-tasks': [sharedId] },
  })
  const catalog = async () =>
    (await callTool(endpoint, 'velaros_capabilities', { token })).value.capabilities
  const rename = (id: string, payload: unknown) =>
    callTool(endpoint, 'rename', { token }, { id, ...(payload as Record<string, unknown>) })
  assert.deepEqual((await catalog())[1], {
    scope: bookmark,
    tool: 'rename',
    feature: 'reading-list',
    options: [{ id: 'inbox', label: title }],
  })
  assert.equal((await rename('inbox', { title: 'saved' })).error, null)
  assert.deepEqual(
    (await callTool(endpoint, 'velaros_pause_task', { token }, { id: sharedId })).value,
    { ok: true }
  )
  assert.equal((await rename(sharedId, { title: 'denied' })).error, 'PERMISSION')
  assert.equal((await rename('inbox', { title: 1 })).error, 'VALIDATION')
  state.disabled.add('reading-list')
  assert.deepEqual(
    (await catalog()).map((item: { scope: string }) => item.scope),
    [discover, 'tasks:pause']
  )
  assert.equal((await rename('inbox', { title: 'disabled' })).error, -32602)
  state.disabled.delete('reading-list')
  const pending = rename('inbox', { title: 'pending' })
  await Promise.race([
    entered.promise,
    pending.then(({ status }) => assert.fail(`Unexpected response ${status}`)),
  ])
  grants.revoke(client.appId)
  resume.resolve()
  assert.equal((await pending).status, 401)
  assert.deepEqual(committed, ['inbox/saved'])
})

void test('duplicate tool names, scopes, owners and resource keys fail at assembly', () => {
  const provider = bookmarks(async () => {})
  const route = {
    mcp: { name: 'read', description: 'Read' },
    scope: 'shelf:read',
    label: title,
    input: NoToolArguments,
    handle() {},
  } satisfies PublicApiOperation
  const sibling = { owner: 'shelf', operations: [route] }
  const build = (other: PublicApiProvider) => new PublicApiProviderRegistry([provider, other])
  const registry = build(sibling)
  assert.deepEqual(
    registry.mcpRoutes().map(({ capability }) => capability.tool),
    ['rename', 'read']
  )
  for (const conflict of [
    { ...sibling, owner: provider.owner },
    { ...sibling, resources: provider.resources },
    { ...sibling, operations: [{ ...route, mcp: provider.operations[0].mcp }] },
    { ...sibling, operations: [{ ...route, scope: bookmark }] },
  ])
    assert.throws(() => build(conflict), { code: 'CONFLICT' })
  assert.throws(() => build({ ...sibling, operations: [{ ...route, resource: 'bookmarks' }] }), {
    code: 'VALIDATION',
  })
})

const report: ControlledAuthorApiBinding = {
  featureId: '@example/report',
  version: '1.2.0',
  generation: 'installation-one',
  operation: 'summary',
  label: { 'zh-CN': '报告 · 摘要', 'en-US': 'Reports · Summary' },
}

void test('one host route discovers only individually authorized installed author operations and validates JSON before invocation', async (t) => {
  let active = [
    report,
    { ...report, operation: 'pages' },
    { ...report, featureId: '@velaros-ai/official' },
  ]
  const calls: unknown[] = []
  const { endpoint, grants, server } = await listen(t, [
    mcpHostProvider({
      list: () => active,
      async invoke(binding, input, beforeCommit) {
        beforeCommit()
        calls.push({ binding, input })
        return { accepted: input }
      },
    }),
  ])
  const choices = () =>
    server.catalog.resources.find(({ key }) => key === 'feature-operations')!.options!
  const [summary, pages] = choices()
  assert.equal(choices().length, 2)
  assert.deepEqual(JSON.parse(Buffer.from(summary.id, 'base64url').toString('utf8')), [
    report.featureId,
    report.version,
    report.generation,
    report.operation,
  ])
  const { label, ...identity } = report
  assert.deepEqual(summary, { id: summary.id, label, identity })
  const scopes = [discover, invoke]
  for (const ids of ['all' as const, ['unknown']]) {
    assert.throws(
      () => grants.issue({ ...client, scopes, resources: { 'feature-operations': ids } }),
      { code: 'VALIDATION' }
    )
  }
  const { token } = grants.issue({
    ...client,
    scopes,
    resources: { 'feature-operations': [summary.id] },
  })
  const catalog = async () =>
    (await callTool(endpoint, 'velaros_capabilities', { token })).value.capabilities
  const post = (id: string, input: unknown) =>
    callTool(endpoint, 'velaros_invoke_feature', { token }, { id, input })
  assert.deepEqual((await catalog())[1].options, [summary])
  const data = { text: '原文', n: 2 }
  const response = await post(summary.id, data)
  assert.deepEqual(response.value, { accepted: data })
  assert.equal((await post(pages.id, data)).error, 'PERMISSION')
  for (const args of [{ id: summary.id }, { id: summary.id, input: 1, operation: 'pages' }])
    assert.equal(
      (await callTool(endpoint, 'velaros_invoke_feature', { token }, args)).error,
      'VALIDATION'
    )
  assert.deepEqual(calls, [{ binding: report, input: data }])
  const unrelated = { ...report, featureId: '@other/reader' }
  for (const conflicting of [report, { ...report, generation: 'other-install' }]) {
    active = [unrelated, report, conflicting]
    assert.deepEqual(
      choices().map(({ identity }) => identity?.featureId),
      [unrelated.featureId]
    )
    assert.deepEqual((await catalog())[1].options, [])
    assert.equal((await post(summary.id, data)).error, 'PERMISSION')
  }
  for (const replacement of [
    [],
    [{ ...report, version: '2.0.0' }],
    [{ ...report, generation: 'reinstalled' }],
  ]) {
    active = replacement
    assert.equal((await post(summary.id, data)).error, 'PERMISSION')
    assert.deepEqual((await catalog())[1].options, [])
  }
})

void test('author binding and app grant are checked at commit and again before sending the result', async (t) => {
  let active = [report]
  let changeAt: 'commit' | 'reply' = 'commit'
  let change = () => {}
  const written: string[] = []
  const { endpoint, server, grants } = await listen(t, [
    mcpHostProvider({
      list: () => active,
      async invoke(binding, input, beforeCommit) {
        await Promise.resolve()
        if (changeAt === 'commit') change()
        beforeCommit()
        written.push(binding.operation)
        if (changeAt === 'reply') change()
        return input
      },
    }),
  ])
  const id = server.catalog.resources[0].options![0].id
  const app = { ...client, scopes: [invoke], resources: { 'feature-operations': [id] } }
  const post = (token: string) =>
    callTool(endpoint, 'velaros_invoke_feature', { token }, { id, input: 'private-result' })
  change = () => {
    active = [{ ...report, generation: 'reinstalled' }]
  }
  assert.equal((await post(grants.issue(app).token)).error, 'PERMISSION')
  active = [report]
  change = () => {
    grants.setScopes(app.appId, app.scopes, {})
  }
  assert.equal((await post(grants.issue(app).token)).error, 'PERMISSION')
  assert.deepEqual(written, [])
  changeAt = 'reply'
  change = () => {
    grants.revoke(app.appId)
  }
  const denied = await post(grants.issue(app).token)
  assert.equal(denied.status, 401)
  assert(!denied.body.includes('private-result'))
  assert.deepEqual(written, [report.operation])
})
