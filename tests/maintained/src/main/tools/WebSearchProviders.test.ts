import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  WebSearchProviderMode,
  WebSearchRuntimeConfig,
} from '../../../../../src/mods/web-search/contracts'
import {
  extractWebPage,
  searchWeb,
} from '../../../../../src/mods/web-search/main/tools/WebProviders'

function config(provider: WebSearchProviderMode): WebSearchRuntimeConfig {
  return {
    provider,
    searchDepth: 'auto',
    maxResults: 5,
    includeAnswer: true,
    requestTimeoutMs: 15_000,
  }
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

void test('fixed web-search providers use their official endpoints and normalize results', async () => {
  const originalFetch = globalThis.fetch
  const originalEnvironment = {
    TAVILY_API_KEY: process.env.TAVILY_API_KEY,
    EXA_API_KEY: process.env.EXA_API_KEY,
    BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY,
    FIRECRAWL_API_KEY: process.env.FIRECRAWL_API_KEY,
  }
  const calls: Array<{ url: string; init: RequestInit }> = []
  process.env.TAVILY_API_KEY = 'tavily-key'
  process.env.EXA_API_KEY = 'exa-key'
  process.env.BRAVE_SEARCH_API_KEY = 'brave-key'
  process.env.FIRECRAWL_API_KEY = 'firecrawl-key'

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    calls.push({ url, init })
    if (url === 'https://api.tavily.com/search')
      return jsonResponse({
        query: 'tavily query',
        answer: 'tavily answer',
        results: [
          { title: 'Tavily', url: 'https://tavily.example', content: 'Tavily result', score: 0.9 },
        ],
      })
    if (url === 'https://api.tavily.com/extract')
      return jsonResponse({ results: [{ raw_content: 'Tavily article' }] })
    if (url === 'https://api.exa.ai/search')
      return jsonResponse({
        results: [
          { title: 'Exa', url: 'https://exa.example', highlights: ['Exa highlight'] },
        ],
      })
    if (url === 'https://api.exa.ai/contents')
      return jsonResponse({ results: [{ text: 'Exa article' }] })
    if (url.startsWith('https://api.search.brave.com/res/v1/web/search?'))
      return jsonResponse({
        query: { original: 'brave query' },
        web: {
          results: [
            {
              title: 'Brave',
              url: 'https://brave.example',
              description: 'Brave result',
              extra_snippets: ['Extra context'],
            },
          ],
        },
      })
    if (url === 'https://api.firecrawl.dev/v2/search')
      return jsonResponse({
        success: true,
        data: {
          web: [
            {
              title: 'Firecrawl',
              url: 'https://firecrawl.example',
              description: 'Firecrawl result',
            },
          ],
        },
      })
    if (url === 'https://api.firecrawl.dev/v2/scrape')
      return jsonResponse({ success: true, data: { markdown: 'Firecrawl article' } })
    throw new Error(`Unexpected fetch: ${url}`)
  }

  try {
    const tavily = await searchWeb(config('tavily'), 'query', 'basic', 3)
    const exa = await searchWeb(config('exa'), 'query', 'advanced', 3)
    const brave = await searchWeb(config('brave'), 'query', 'basic', 3)
    const firecrawl = await searchWeb(config('firecrawl'), 'query', 'basic', 3)

    assert.equal(tavily.source, 'tavily')
    assert.equal(tavily.answer, 'tavily answer')
    assert.equal(tavily.results[0]?.content, 'Tavily result')
    assert.equal(exa.results[0]?.content, 'Exa highlight')
    assert.equal(brave.results[0]?.content, 'Brave result Extra context')
    assert.equal(firecrawl.results[0]?.content, 'Firecrawl result')

    assert.equal(await extractWebPage(config('tavily'), 'https://article.example'), 'Tavily article')
    assert.equal(await extractWebPage(config('exa'), 'https://article.example'), 'Exa article')
    assert.equal(
      await extractWebPage(config('firecrawl'), 'https://article.example'),
      'Firecrawl article'
    )
    assert.equal(await extractWebPage(config('brave'), 'https://article.example'), '')

    assert.ok(calls.some(({ url }) => url === 'https://api.tavily.com/search'))
    assert.ok(calls.some(({ url }) => url === 'https://api.exa.ai/search'))
    assert.ok(
      calls.some(({ url }) => url.startsWith('https://api.search.brave.com/res/v1/web/search?'))
    )
    assert.ok(calls.some(({ url }) => url === 'https://api.firecrawl.dev/v2/search'))
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
