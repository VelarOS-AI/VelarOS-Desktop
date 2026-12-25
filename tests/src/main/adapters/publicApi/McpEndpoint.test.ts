import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { assemblePublicApi } from '@main/bootstrap/assembly/PublicApiAssembly'
import { request } from './publicApiFixture'

const task = '845e19ca-11d8-4bf1-b9fe-67e4190e5258'
const hidden = '845e19ca-11d8-4bf1-b9fe-67e4190e5259'
const app = { appId: 'assistant', name: 'Assistant' }

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mcp-'))
  const enabled = new Set(['mcp-server', 'scheduled-tasks'])
  const calls: string[] = []
  const gate = { beforeFocus: () => {} }
  const { publicApi: server, publicApiGrants: grants } = assemblePublicApi({
    port: 0,
    resourceRoot: root,
    grantsPath: join(root, 'grants.json'),
    getAccountSession: () => ({ accountId: 'alice', sessionFamilyId: 'test' }),
    featureAccess: { isEnabled: (id) => enabled.has(id) },
    async focusPage(path, recheck) {
      gate.beforeFocus()
      recheck()
      calls.push(path)
    },
    scheduledTasks: {
      list: async () => ({
        tasks: [task, hidden].map((id) => ({
          id,
          name: 'Example',
          readiness: 'ready' as const,
          enabled: true,
          nextAt: 1,
        })),
      }),
      ownsTask: (id) => [task, hidden].includes(id),
      async command(command, beforeApply) {
        beforeApply()
        calls.push(command.id)
      },
    },
    authorOperations: {
      list: () => [
        {
          featureId: '@example/report',
          version: '1.0.0',
          generation: 'first',
          operation: 'count',
          label: { 'zh-CN': '统计', 'en-US': 'Count' },
        },
      ],
      async invoke(binding, input, recheck) {
        recheck()
        return { name: binding.operation, input }
      },
    },
  })
  const endpoint = await server.start()
  assert.ok(endpoint)
  const client = new Client({ name: 'test-agent', version: '1.0.0' })
  t.after(async () => {
    await client.close()
    await server.stop()
    await rm(root, { recursive: true, force: true })
  })
  const connect = async (token: string) =>
    client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint + '/mcp'), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      })
    )
  const tools = async () => (await client.listTools()).tools.map((tool) => tool.name).sort()
  return { server, grants, endpoint, client, connect, tools, calls, enabled, gate }
}

void test('MCP 客户端协商、按授权发现工具、执行任务及受控操作，撤权即时生效', async (t) => {
  const { grants, server, client, connect, tools, calls, enabled, gate } = await fixture(t)
  const id = server.catalog.resources.find((item) => item.key === 'feature-operations')!.options![0]
    .id
  const { token } = grants.issue({
    ...app,
    scopes: ['capabilities:read', 'tasks:read', 'tasks:pause', 'feature-operations:invoke'],
    resources: { 'scheduled-tasks': [task], 'feature-operations': [id] },
  })
  await connect(token)
  assert.deepEqual(await tools(), [
    'velaros_capabilities',
    'velaros_invoke_feature',
    'velaros_list_tasks',
    'velaros_pause_task',
  ])
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args })
  assert.match(JSON.stringify((await call('velaros_capabilities')).content), new RegExp(id))
  const list = JSON.stringify((await call('velaros_list_tasks')).content)
  assert.ok(list.includes(task) && !list.includes(hidden))
  assert.equal((await call('velaros_pause_task', { id: hidden })).isError, true)
  await call('velaros_pause_task', { id: task })
  assert.deepEqual(calls, [task])
  await assert.rejects(call('velaros_focus_window', { page: 'chat' }))
  assert.deepEqual(
    (await call('velaros_invoke_feature', { id, input: { text: 'hello' } })).content,
    [{ type: 'text', text: '{"name":"count","input":{"text":"hello"}}' }]
  )
  enabled.delete('scheduled-tasks')
  assert.deepEqual(await tools(), ['velaros_capabilities', 'velaros_invoke_feature'])
  await assert.rejects(call('velaros_pause_task', { id: task }))
  grants.setScopes(app.appId, ['windows:focus'])
  assert.deepEqual(await tools(), ['velaros_focus_window'])
  assert.equal((await call('velaros_focus_window', { page: 'file:///bad' })).isError, true)
  await call('velaros_focus_window', { page: 'chat' })
  assert.deepEqual(calls, [task, '/chat'])
  gate.beforeFocus = () => {
    grants.revoke(app.appId)
  }
  await assert.rejects(call('velaros_focus_window', { page: 'settings' }))
  assert.deepEqual(calls, [task, '/chat'])
  await assert.rejects(tools())
})

void test('MCP 沿用回环来源、令牌、请求体和停用约束，空授权不暴露工具', async (t) => {
  const { grants, endpoint, connect, tools, server } = await fixture(t)
  const { token } = grants.issue({ ...app, scopes: [] })
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  const post = { method: 'POST', headers, body: '{}', token }
  assert.equal((await request(endpoint, '/mcp', { ...post, token: 'invalid' })).status, 401)
  assert.equal(
    (
      await request(endpoint, '/mcp', {
        ...post,
        headers: { ...headers, Origin: 'https://example.org' },
      })
    ).status,
    403
  )
  assert.equal((await request(endpoint, '/mcp', { token })).status, 405)
  assert.equal((await request(endpoint, '/mcp', { ...post, body: '[]' })).status, 400)
  assert.equal(
    (await request(endpoint, '/mcp', { ...post, body: JSON.stringify('x'.repeat(65536)) })).status,
    400
  )
  await connect(token)
  assert.deepEqual(await tools(), [])
  await server.stop()
  await assert.rejects(tools())
})
