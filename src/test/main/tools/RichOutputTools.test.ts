import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import '../../../shared/extensions'
import { richOutputTools } from '../../../main/tools/collections/RichOutputTools'
import { webTools } from '../../../main/tools/collections/rich-output/WebSearchTools'
import { memoryRecallTools } from '../../../main/tools/collections/rich-output/MemoryRecallTools'

// web_search / web_read 移到了独立的 web 类别 (WebSearchTools)，不再属于 richOutputTools；
// 测试通过 webTools.* 直接引用，保留原有覆盖。
import {
  MemoryIndexStatuses,
  MemoryKinds,
  MemoryMatchTypes,
} from '../../../shared/constants/storage'

function createAbortSignal(): AbortSignal {
  return new AbortController().signal
}

function createMemoryRecord(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'memory-1',
    kind: MemoryKinds.USER,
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
  const originalFetch = globalThis.fetch
  const searchUrl = 'https://example.com/page?utm=1'

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input)
    if (url.startsWith('https://api.duckduckgo.com/')) {
      return new Response(
        JSON.stringify({
          AbstractText: 'Example answer',
          RelatedTopics: [
            {
              FirstURL: searchUrl,
              Text: 'Example Page - Short search snippet',
            },
          ],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )
    }

    if (url === searchUrl) {
      return new Response(
        '<html><body><main>Full page content for web read.</main></body></html>',
        {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }
      )
    }

    return new Response('', { status: 404 })
  }) as typeof fetch

  try {
    const searchResult = (await webTools.web_search.execute({ query: 'example search' }, {
      abortSignal: createAbortSignal(),
    } as never)) as {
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
      { abortSignal: createAbortSignal() } as never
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
    globalThis.fetch = originalFetch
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
      } as never
    )

    assert.equal(typeof result, 'object')
    const path = (result as { path: string }).path
    assert.equal(path.endsWith('/.velaros/artifacts/markdown/report.md'), true)
    assert.equal(await readFile(path, 'utf8'), '# Report\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('recall_memory returns compact rich memory records', async () => {
  const memory = createMemoryRecord({
    score: 0.91,
    matchType: MemoryMatchTypes.TEXT,
    snippet: 'compact cards',
  })

  const result = await memoryRecallTools.recall_memory.execute(
    { query: 'ui preferences', limit: 5 },
    {
      abortSignal: createAbortSignal(),
      memory: {
        searchMemories: async () => [memory],
      },
    } as never
  )

  assert.deepEqual(result, {
    query: 'ui preferences',
    workspaceRoot: null,
    taskKey: null,
    count: 1,
    memories: [
      {
        id: 'memory-1',
        kind: MemoryKinds.USER,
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
  })
})
