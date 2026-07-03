/**
 * @test-meta
 * title: 自定义 agent 市场客户端
 * summary: 主进程 · agent 市场：manifest 解析、安装状态合成、下载安装 + sha256 校验。
 * area: main
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { CustomAgentFileStore } from '../../../../main/agent/custom-agents/CustomAgentFileStore'
import { CustomAgentMarketClient } from '../../../../main/agent/custom-agents/CustomAgentMarketClient'

const agentContent = `---
name: API Doc Writer
description: 只在生成 API 文档时派发
base: explore
---

你是 API 文档写手。
`

function createFetchStub(files: Record<string, string>): typeof fetch {
  return (async (input: unknown) => {
    const url = input instanceof URL ? input.href : String(input)
    const key = Object.keys(files).find((name) => url.endsWith(name))
    if (!key) return { ok: false, text: async () => '' } as Response
    return { ok: true, text: async () => files[key]! } as Response
  }) as typeof fetch
}

async function withStore<T>(
  fn: (store: CustomAgentFileStore, dir: string) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'velar-agent-market-'))
  try {
    return await fn(new CustomAgentFileStore({ agentsDir: () => dir }), dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('listCatalog merges remote manifest with local install state', async () => {
  await withStore(async (store) => {
    const manifest = JSON.stringify({
      agents: [
        { id: 'api-doc-writer', name: 'API Doc Writer', description: 'd', version: '1.0.0', file: 'api-doc-writer.md' },
        { id: 'sql-tuner', name: 'SQL Tuner', description: 'd', version: '1.0.0', file: 'sql-tuner.md' },
      ],
    })
    const client = new CustomAgentMarketClient({
      store,
      marketBase: () => 'https://market.test/',
      fetchImpl: createFetchStub({ 'agents-manifest.json': manifest }),
    })

    store.saveContent(agentContent, { id: 'api-doc-writer' })

    const catalog = await client.listCatalog()
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]))
    assert.equal(byId.get('api-doc-writer')?.installState, 'installed')
    assert.equal(byId.get('sql-tuner')?.installState, 'not-installed')
  })
})

test('install downloads the file, verifies sha256, and writes it to the store', async () => {
  await withStore(async (store) => {
    const sha256 = createHash('sha256').update(agentContent, 'utf8').digest('hex')
    const manifest = JSON.stringify({
      agents: [
        { id: 'api-doc-writer', name: 'API Doc Writer', description: 'd', version: '1.0.0', file: 'api-doc-writer.md', sha256 },
      ],
    })
    const client = new CustomAgentMarketClient({
      store,
      marketBase: () => 'https://market.test/',
      fetchImpl: createFetchStub({
        'agents-manifest.json': manifest,
        'api-doc-writer.md': agentContent,
      }),
    })

    assert.equal(store.get('api-doc-writer'), null)
    await client.install('api-doc-writer')
    assert.ok(store.get('api-doc-writer'))

    const catalog = await client.listCatalog()
    assert.equal(catalog.entries[0]?.installState, 'installed')
    assert.equal(catalog.entries[0]?.install, undefined)
  })
})

test('install records a failure state on checksum mismatch', async () => {
  await withStore(async (store) => {
    const manifest = JSON.stringify({
      agents: [
        { id: 'api-doc-writer', name: 'API Doc Writer', description: 'd', version: '1.0.0', file: 'api-doc-writer.md', sha256: 'deadbeef' },
      ],
    })
    const client = new CustomAgentMarketClient({
      store,
      marketBase: () => 'https://market.test/',
      fetchImpl: createFetchStub({
        'agents-manifest.json': manifest,
        'api-doc-writer.md': agentContent,
      }),
    })

    await client.install('api-doc-writer')
    assert.equal(store.get('api-doc-writer'), null)
    const catalog = await client.listCatalog()
    assert.equal(catalog.entries[0]?.install?.phase, 'failed')
    assert.equal(catalog.entries[0]?.install?.error, 'agent-checksum-mismatch')
  })
})