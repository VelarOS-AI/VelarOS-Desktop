import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createModelRequestClient, createModelRuntimeComposition } from '@velaros-ai/velaros/model'

import { createDesktopModelFetchForProvider } from '../../../../../src/main/infrastructure/native/DesktopModelTransport'

void test('Codex CLI uses the captured CLI User-Agent on the same gateway as Chat Completions', async () => {
  const calls: Array<{
    path: string
    userAgent: Nullable<string>
    authorization: Nullable<string>
  }> = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    const { pathname: path } = new URL(request.url)
    calls.push({
      path,
      userAgent: request.headers.get('User-Agent'),
      authorization: request.headers.get('Authorization'),
    })
    if (request.method === 'GET') return Response.json({ data: [{ id: 'gpt-5.4' }] })
    return Response.json({ error: { message: 'Fixture stop' } }, { status: 400 })
  }
  const runtime = createModelRuntimeComposition({
    fetch,
    fetchForProvider: createDesktopModelFetchForProvider(fetch),
    providerScripts: { configPaths: [] },
  })
  const client = createModelRequestClient()
  for (const provider of ['openai-responses', 'openai-compatible-gateway'] as const) {
    const selection = { provider, apiKey: 'fixture-key', baseURL: 'https://gateway.example/v1' }
    const catalog = runtime.providerModelCatalogService
    assert.equal((await catalog.validateProviderRuntime(selection)).ok, true)
    assert.equal((await catalog.listProviderModels(selection)).models[0]?.id, 'gpt-5.4')
    const model = runtime.agentModelRuntime.createAgentProvider(selection)('gpt-5.4')
    await assert.rejects(
      client.generateText({ endpoint: 'test.cli-user-agent', model, prompt: 'Ping' }),
      /Fixture stop/
    )
  }

  const codexCliUserAgent =
    'codex-tui/0.171.0-alpha.13.2 (Windows 10.0.19045; x86_64) dumb (codex-tui; 0.171.0-alpha.13.2)'
  assert.deepEqual(
    calls.map((call) => call.path),
    [
      '/v1/models',
      '/v1/models',
      '/v1/responses',
      '/v1/models',
      '/v1/models',
      '/v1/chat/completions',
    ]
  )
  assert.ok(calls.slice(0, 3).every((call) => call.userAgent === codexCliUserAgent))
  assert.ok(calls.slice(3).every((call) => call.userAgent !== codexCliUserAgent))
  assert.ok(calls.every((call) => call.authorization === 'Bearer fixture-key'))
})
