/**
 * @test-meta
 * title: 代码图谱二进制解析器
 * summary: 主进程 · 代码智能代码智能：代码图谱二进制解析器的符号、图谱与并发解析。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { parseCodeGraphSearchResults, parseCodeGraphStatus } from '../../../main/codeIntelligence/codegraph/normalize'

test('CodeGraph normalization parses status JSON from fixture shape', () => {
    const parsed = parseCodeGraphStatus('/tmp/project', {
      initialized: true,
      fileCount: 2,
      nodeCount: 10,
      edgeCount: 8,
      backend: 'node-sqlite',
      journalMode: 'wal',
      nodesByKind: { function: 5 },
      languages: ['typescript'],
      pendingChanges: { modified: 1 },
    })
    assert.equal(parsed.initialized, true)
    assert.equal(parsed.stats.fileCount, 2)
    assert.equal(parsed.pendingFiles.length, 1)
})

test('CodeGraph normalization parses query results', () => {
    const results = parseCodeGraphSearchResults('/tmp/project', [
      {
        node: {
          id: 'function:abc',
          kind: 'function',
          name: 'greet',
          qualifiedName: 'greet',
          filePath: 'src/a.ts',
          language: 'typescript',
          startLine: 1,
          endLine: 3,
          startColumn: 1,
          endColumn: 1,
          isExported: true,
        },
        score: 90,
      },
    ])
    assert.equal(results.length, 1)
    assert.equal(results[0]?.node.name, 'greet')
    assert.equal(results[0]?.node.filePath, 'src/a.ts')
})

test('CodeGraphBinaryResolver resolve returns launch spec when platform package is installed', async () => {
    const { codeGraphBinaryResolver } = await import(
      '../../../main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
    )
    const spec = codeGraphBinaryResolver.resolve()
  if (spec) {
    assert.ok(spec.command)
    assert.equal(spec.env.CODEGRAPH_NO_DOWNLOAD, '1')
  }
})
