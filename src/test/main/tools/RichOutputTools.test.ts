/**
 * @test-meta
 * title: 富输出工具
 * summary: 主进程 · 工具：验证富输出工具的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

// web_search / web_read 移到了独立的 web 类别 (WebSearchTools)，不再属于 richOutputTools；
// 测试通过 webTools.* 直接引用，保留原有覆盖。
import {
  MemoryIndexStatuses,
  MemoryKinds,
  MemoryMatchTypes,
} from '@velaros/core/constants/storage'
import { memoryTools } from '@velaros/memory'
import { airJellyGatewayClient } from '@velaros/model-runtime'

import { richOutputTools } from '../../../main/tools/collections/richOutput/Collection'
import { webTools } from '../../../main/tools/collections/richOutput/WebSearch.tool'

function createAbortSignal(): AbortSignal {
  return new AbortController().signal
}

function createAirJellyRuntimeContext() {
  return {
    abortSignal: createAbortSignal(),
    runtime: {
      provider: 'airjelly',
      model: 'airjelly/agent-model',
      apiKey: '',
      baseURL: '',
    },
  } as any
}

function createOpenAiRuntimeContext() {
  return {
    abortSignal: createAbortSignal(),
    runtime: {
      provider: 'openai',
      model: 'gpt-5.2',
      apiKey: '',
      baseURL: '',
    },
  } as any
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name]
  } else {
    process.env[name] = value
  }
}

function createMemoryRecord(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'memory-1',
    kind: MemoryKinds.PREFERENCE,
    title: 'Preferred UI',
    summary: 'User prefers compact cards.',
    content: 'Use compact cards with subtle borders.',
    source: 'test',
    tags: ['ui'],
    metadata: {},
    indexStatus: MemoryIndexStatuses.READY,
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lastAccessedAt: 1_700_000_000_000,
    ...overrides,
  }
}

test('web_search returns source ids that web_read can read progressively', async () => {
  const originalGatewayFetch = airJellyGatewayClient.fetch.bind(airJellyGatewayClient)
  const originalProvider = process.env.VELAROS_WEB_SEARCH_PROVIDER
  const searchUrl = 'https://example.com/page?utm=1'

  process.env.VELAROS_WEB_SEARCH_PROVIDER = 'airjelly'
  airJellyGatewayClient.fetch = (async (_gatewayUrl, input, init) => {
    const url = String(input)
    if (url.endsWith('/api/tavily/search')) return new Response(
        JSON.stringify({
          query: 'example search',
          answer: 'Example answer',
          results: [
            {
              title: 'Example Page',
              url: searchUrl,
              content: 'Short search snippet',
              score: 0.9,
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )

    if (url.endsWith('/api/tavily/extract')) {
      const body = JSON.parse(String(init?.body || '{}')) as { urls?: string[] }
      assert.deepEqual(body.urls, [searchUrl])
      return new Response(
        JSON.stringify({
          results: [
            {
              url: searchUrl,
              raw_content: 'Full page content for web read.',
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )
    }

    return new Response('not found', { status: 404 })
  }) as typeof airJellyGatewayClient.fetch

  try {
    const searchResult = (await webTools.web_search.execute(
      { query: 'example search' },
      createAirJellyRuntimeContext()
    )) as {
      answer: string
      count: number
      results: Array<{ source_id: string; title: string; url: string }>
      read_hint: string
    }

    assert.equal(searchResult.answer, 'Example answer')
    assert.equal(searchResult.count, 1)
    assert.match(searchResult.results[0].source_id, /^src_/)
    assert.equal(searchResult.results[0].url, searchUrl)
    assert.match(searchResult.read_hint, /web_read/)

    const readResult = (await webTools.web_read.execute(
      { source_id: searchResult.results[0].source_id },
      createAirJellyRuntimeContext()
    )) as {
      content: string
      chunk_index: number
      total_chunks: number
      has_more: boolean
    }

    assert.match(readResult.content, /Full page content/)
    assert.equal(readResult.chunk_index, 1)
    assert.equal(readResult.total_chunks, 1)
    assert.equal(readResult.has_more, false)
  } finally {
    airJellyGatewayClient.fetch = originalGatewayFetch
    restoreEnv('VELAROS_WEB_SEARCH_PROVIDER', originalProvider)
  }
})

test('web_read refuses unsafe source URLs before extract or fetch', async () => {
  const originalGatewayFetch = airJellyGatewayClient.fetch.bind(airJellyGatewayClient)
  const originalFetch = globalThis.fetch
  const originalProvider = process.env.VELAROS_WEB_SEARCH_PROVIDER
  const unsafeUrl = 'http://169.254.169.254/latest/meta-data/'
  let extractCalls = 0
  let directFetchCalls = 0

  process.env.VELAROS_WEB_SEARCH_PROVIDER = 'airjelly'
  airJellyGatewayClient.fetch = (async (_gatewayUrl, input) => {
    const url = String(input)
    if (url.endsWith('/api/tavily/search')) return new Response(
        JSON.stringify({
          query: 'metadata search',
          results: [
            {
              title: 'Metadata',
              url: unsafeUrl,
              content: 'Safe search snippet only.',
              score: 0.9,
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )

    if (url.endsWith('/api/tavily/extract')) {
      extractCalls += 1
      return new Response(
        JSON.stringify({
          results: [
            {
              url: unsafeUrl,
              raw_content: 'Unsafe extract content.',
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )
    }

    return new Response('not found', { status: 404 })
  }) as typeof airJellyGatewayClient.fetch
  globalThis.fetch = (async () => {
    directFetchCalls += 1
    return new Response('Unsafe direct content.')
  }) as typeof fetch

  try {
    const searchResult = (await webTools.web_search.execute(
      { query: 'metadata search' },
      createAirJellyRuntimeContext()
    )) as {
      results: Array<{ source_id: string; url: string }>
    }

    assert.equal(searchResult.results[0].url, unsafeUrl)

    const readResult = (await webTools.web_read.execute(
      { source_id: searchResult.results[0].source_id },
      createAirJellyRuntimeContext()
    )) as {
      content: string
      has_more: boolean
    }

    assert.equal(extractCalls, 0)
    assert.equal(directFetchCalls, 0)
    assert.equal(readResult.content, 'Safe search snippet only.')
    assert.equal(readResult.has_more, false)
  } finally {
    airJellyGatewayClient.fetch = originalGatewayFetch
    globalThis.fetch = originalFetch
    restoreEnv('VELAROS_WEB_SEARCH_PROVIDER', originalProvider)
  }
})

test('web_search retries with advanced Tavily depth when basic returns no results', async () => {
  const originalGatewayFetch = airJellyGatewayClient.fetch.bind(airJellyGatewayClient)
  const originalProvider = process.env.VELAROS_WEB_SEARCH_PROVIDER
  const searchDepths: string[] = []

  process.env.VELAROS_WEB_SEARCH_PROVIDER = 'airjelly'
  airJellyGatewayClient.fetch = (async (_gatewayUrl, input, init) => {
    const url = String(input)
    if (!url.endsWith('/api/tavily/search')) return new Response('not found', { status: 404 })

    const body = JSON.parse(String(init?.body || '{}')) as { search_depth?: string }
    searchDepths.push(body.search_depth || '')
    const hasResults = body.search_depth === 'advanced'

    return new Response(
      JSON.stringify({
        query: 'latest velaros',
        results: hasResults
          ? [
              {
                title: 'Advanced Result',
                url: 'https://example.com/advanced',
                content: 'Advanced search result content.',
                score: 0.8,
              },
            ]
          : [],
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }
    )
  }) as typeof airJellyGatewayClient.fetch

  try {
    const searchResult = (await webTools.web_search.execute(
      { query: 'latest velaros' },
      createAirJellyRuntimeContext()
    )) as {
      count: number
      results: Array<{ title: string; url: string }>
      source: string
    }

    assert.deepEqual(searchDepths, ['basic', 'advanced'])
    assert.equal(searchResult.source, 'airjelly_tavily')
    assert.equal(searchResult.count, 1)
    assert.equal(searchResult.results[0].title, 'Advanced Result')
  } finally {
    airJellyGatewayClient.fetch = originalGatewayFetch
    restoreEnv('VELAROS_WEB_SEARCH_PROVIDER', originalProvider)
  }
})

test('web_search uses Tavily only when VELAROS_WEB_SEARCH_PROVIDER=tavily', async () => {
  const originalFetch = globalThis.fetch
  const originalTavilyApiKey = process.env.TAVILY_API_KEY
  const originalProvider = process.env.VELAROS_WEB_SEARCH_PROVIDER
  const searchBodies: Array<Record<string, unknown>> = []

  process.env.TAVILY_API_KEY = 'test-tavily-key'
  process.env.VELAROS_WEB_SEARCH_PROVIDER = 'tavily'

  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    assert.equal(url, 'https://api.tavily.com/search')
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
    searchBodies.push(body)

    return new Response(
      JSON.stringify({
        query: body.query,
        results: [
          {
            title: 'Tavily Result',
            url: 'https://example.com/tavily',
            content: 'Tavily search content.',
            score: 0.7,
          },
        ],
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }
    )
  }) as typeof fetch

  try {
    const searchResult = (await webTools.web_search.execute(
      { query: 'tavily search' },
      createOpenAiRuntimeContext()
    )) as {
      count: number
      results: Array<{ title: string; url: string }>
      source: string
    }

    assert.equal(searchResult.source, 'tavily')
    assert.equal(searchResult.count, 1)
    assert.equal(searchResult.results[0].title, 'Tavily Result')
    assert.equal(searchBodies.length, 1)
    assert.equal(searchBodies[0].api_key, 'test-tavily-key')
    assert.equal(searchBodies[0].search_depth, 'basic')
  } finally {
    globalThis.fetch = originalFetch
    restoreEnv('TAVILY_API_KEY', originalTavilyApiKey)
    restoreEnv('VELAROS_WEB_SEARCH_PROVIDER', originalProvider)
  }
})

test('web_search rejects removed provider aliases', async () => {
  const originalProvider = process.env.VELAROS_WEB_SEARCH_PROVIDER

  try {
    for (const provider of ['gateway', 'direct']) {
      process.env.VELAROS_WEB_SEARCH_PROVIDER = provider
      const result = (await webTools.web_search.execute(
        { query: 'provider alias should fail' },
        createAirJellyRuntimeContext()
      )) as { error?: boolean; message?: string }

      assert.equal(result.error, true)
      assert.match(result.message ?? '', /only supports "airjelly" or "tavily"/)
    }
  } finally {
    restoreEnv('VELAROS_WEB_SEARCH_PROVIDER', originalProvider)
  }
})

test('produce_artifact writes content into the workspace artifact store', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-artifact-'))

  try {
    const result = await richOutputTools.produce_artifact.execute(
      {
        type: 'markdown',
        filename: 'report.md',
        title: 'Report',
        content: '# Report\n',
      },
      {
        abortSignal: createAbortSignal(),
        workspace: {
          getRootPath: () => root,
        },
      } as any
    )

    assert.equal(typeof result, 'object')
    const path = (result as { path: string }).path
    assert.equal(path.endsWith('/.velaros/artifacts/markdown/report.md'), true)
    assert.equal(await readFile(path, 'utf8'), '# Report\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('search_memories returns compact rich memory records', async () => {
  const memory = createMemoryRecord({
    score: 0.91,
    matchType: MemoryMatchTypes.TEXT,
    snippet: 'compact cards',
  })

  const result = await memoryTools.search_memories.execute(
    { query: 'ui preferences', limit: 5 },
    {
      abortSignal: createAbortSignal(),
      memory: {
        searchMemories: async () => [memory],
      },
    } as any
  )

  assert.deepEqual(result, {
    mode: 'search',
    query: 'ui preferences',
    workspaceRoot: null,
    taskKey: null,
    count: 1,
    memories: [
      {
        id: 'memory-1',
        kind: MemoryKinds.PREFERENCE,
        title: 'Preferred UI',
        summary: 'User prefers compact cards.',
        content: 'Use compact cards with subtle borders.',
        source: 'test',
        tags: ['ui'],
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        score: 0.91,
        snippet: 'compact cards',
      },
    ],
    results: [memory],
  })
})
