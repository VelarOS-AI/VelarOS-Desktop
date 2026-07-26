import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ProviderScriptRegistryPort } from '@velaros-ai/model-runtime'

import {
  tavilyExtract,
  tavilySearch,
} from '../../../../../apps/desktop/src/main/tools/collections/richOutput/WebTavily'

function createProviderScriptRegistry(
  label: string,
  calls: string[]
): ProviderScriptRegistryPort {
  return {
    supportsProvider: () => true,
    listProviderManifests: () => [
      {
        id: `${label}-provider`,
      },
    ],
    fetchTavily: async (path: string) => {
      calls.push(`${label}:${path}`)
      if (path.endsWith('/extract')) {
        return {
          results: [{ url: 'https://example.test', raw_content: `${label} article` }],
        }
      }
      return {
        query: label,
        answer: `${label} answer`,
        results: [
          {
            title: label,
            url: `https://${label}.example.test`,
            content: `${label} result`,
            score: 1,
          },
        ],
      }
    },
  } as unknown as ProviderScriptRegistryPort
}

void test('Tavily helpers use only the explicitly injected provider registry', async () => {
  const previousTransport = process.env.VELAROS_WEB_SEARCH_PROVIDER
  process.env.VELAROS_WEB_SEARCH_PROVIDER = 'provider-script'
  const calls: string[] = []
  const registryA = createProviderScriptRegistry('a', calls)
  const registryB = createProviderScriptRegistry('b', calls)

  try {
    const searchA = await tavilySearch(registryA, 'query', 'basic', 3)
    const searchB = await tavilySearch(registryB, 'query', 'basic', 3)
    const extractA = await tavilyExtract(registryA, 'https://example.test')

    assert.equal(searchA.query, 'a')
    assert.equal(searchB.query, 'b')
    assert.equal(extractA, 'a article')
    assert.deepEqual(calls, [
      'a:/api/tavily/search',
      'b:/api/tavily/search',
      'a:/api/tavily/extract',
    ])
  } finally {
    if (previousTransport === undefined) delete process.env.VELAROS_WEB_SEARCH_PROVIDER
    else process.env.VELAROS_WEB_SEARCH_PROVIDER = previousTransport
  }
})
