import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { WebSearchRuntimeConfig } from '../../../../../src/mods/web-search/contracts'
import {
  tavilyExtract,
  tavilySearch,
} from '../../../../../src/mods/web-search/main/tools/WebTavily'

const ProviderScriptConfig: WebSearchRuntimeConfig = {
  provider: 'provider-script',
  providerId: '',
  baseUrl: 'https://api.tavily.com',
  searchDepth: 'auto',
  maxResults: 5,
  includeAnswer: true,
  requestTimeoutMs: 15_000,
}

function createProviderScriptRegistry(label: string, calls: string[]): ProviderScriptRegistryPort {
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
  const calls: string[] = []
  const registryA = createProviderScriptRegistry('a', calls)
  const registryB = createProviderScriptRegistry('b', calls)

  const searchA = await tavilySearch(registryA, ProviderScriptConfig, 'query', 'basic', 3)
  const searchB = await tavilySearch(registryB, ProviderScriptConfig, 'query', 'basic', 3)
  const extractA = await tavilyExtract(registryA, ProviderScriptConfig, 'https://example.test')

  assert.equal(searchA.query, 'a')
  assert.equal(searchB.query, 'b')
  assert.equal(extractA, 'a article')
  assert.deepEqual(calls, ['a:/api/tavily/search', 'b:/api/tavily/search', 'a:/api/tavily/extract'])
})
