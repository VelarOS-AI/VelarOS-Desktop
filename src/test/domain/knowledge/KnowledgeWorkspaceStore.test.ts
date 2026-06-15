/**
 * @test-meta
 * title: 知识工作区存储
 * summary: 领域 · 知识：验证 CodeGraph 候选读取不会串行放大延迟。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { KnowledgeWorkspace } from '@velaros/memory'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

test('knowledge workspace ingestion code lives under knowledge/ingestion', () => {
  const oldFiles = [
    'packages/memory/src/knowledge/domain/Ingestion.ts',
    'packages/memory/src/knowledge/storage/WorkspaceStore.ts',
  ]

  for (const file of oldFiles) {
    assert.equal(existsSync(resolve(RootDir, file)), false, `${file} should move to ingestion`)
  }

  assert.equal(
    existsSync(resolve(RootDir, 'packages/memory/src/knowledge/ingestion/Ingestion.ts')),
    true
  )
  assert.equal(
    existsSync(resolve(RootDir, 'packages/memory/src/knowledge/ingestion/WorkspaceStore.ts')),
    true
  )
})

async function runTracked<T>(
  tracker: { active: number; peak: number },
  value: T
): Promise<T> {
  tracker.active += 1
  tracker.peak = Math.max(tracker.peak, tracker.active)
  try {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
    return value
  } finally {
    tracker.active -= 1
  }
}

test('KnowledgeWorkspace reads CodeGraph symbol and node candidates concurrently', async () => {
  const symbolSearch = { active: 0, peak: 0 }
  const codeLookup = { active: 0, peak: 0 }
  const workspace = new KnowledgeWorkspace({
    isProjectEnabled: () => true,
    searchNodes: async (_input: unknown) =>
      runTracked(symbolSearch, [
        {
          node: {
            id: `node-${symbolSearch.peak}-${Date.now()}`,
            filePath: `src/file-${symbolSearch.peak}.ts`,
            name: `symbol${symbolSearch.peak}`,
            kind: 'function',
            range: { startLine: 1, endLine: 3 },
          },
        },
      ]),
    findRelevantContext: async () => ({ nodes: [] }),
    getNodesInFile: async () => [],
    getCodeForNode: async (input: { nodeId: string }) =>
      runTracked(codeLookup, `export function ${input.nodeId}() { return true }\n`),
  } as any)

  const candidates = await workspace.listCodeCandidates({
    workspaceRoot: '/repo',
    symbolHints: ['alpha', 'beta', 'gamma'],
    pathHints: [],
    limit: 3,
  })

  assert.equal(candidates.length, 3)
  assert.ok(symbolSearch.peak > 1)
  assert.ok(codeLookup.peak > 1)
})
