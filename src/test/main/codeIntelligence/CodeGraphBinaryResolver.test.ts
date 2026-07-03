/**
 * @test-meta
 * title: 代码图谱二进制解析器
 * summary: 主进程 · 代码智能代码智能：代码图谱二进制解析器的符号、图谱与并发解析。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { parseCodeGraphSearchResults, parseCodeGraphStatus } from '../../../main/codeIntelligence/codegraph/normalize'

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'vela-codegraph-bundled-'))
    try {
      return await fn(dir)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
}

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
    assert.ok(spec, 'expected resolver to find the installed platform package')
    assert.ok(spec.command)
    assert.equal(spec.env.CODEGRAPH_NO_DOWNLOAD, '1')
})

test('CodeGraphBinaryResolver resolve can use bundled app resources without node_modules resolution', async () => {
    await withTempDir(async (resourcesRoot) => {
      const packageName = `@colbymchenry/codegraph-${process.platform}-${process.arch}`
      const packageRoot = join(resourcesRoot, 'codegraph', packageName)
      await mkdir(join(packageRoot, 'bin'), { recursive: true })
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ version: '9.9.9' }))
      await writeFile(join(packageRoot, 'bin', 'codegraph'), '#!/bin/sh\n')

      const { CodeGraphBinaryResolver } = await import(
        '../../../main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
      )
      const resolver = new CodeGraphBinaryResolver({
        packageResolver: () => null,
        resourceRoots: [resourcesRoot],
      })
      const spec = resolver.resolve()

      assert.ok(spec, 'expected resolver to find bundled CodeGraph resource')
      assert.equal(spec.packageRoot, packageRoot)
      assert.equal(spec.version, '9.9.9')
      assert.equal(spec.command, join(packageRoot, 'bin', 'codegraph'))
    })
})

test('CodeGraphBinaryResolver resolve honors user disable while resolveIgnoringDisabled does not', async () => {
    await withTempDir(async (resourcesRoot) => {
      const packageName = `@colbymchenry/codegraph-${process.platform}-${process.arch}`
      const packageRoot = join(resourcesRoot, 'codegraph', packageName)
      await mkdir(join(packageRoot, 'bin'), { recursive: true })
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ version: '9.9.9' }))
      await writeFile(join(packageRoot, 'bin', 'codegraph'), '#!/bin/sh\n')

      const { CodeGraphBinaryResolver } = await import(
        '../../../main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
      )
      const { appResourceRuntime } = await import('@velaros/core')
      const resolver = new CodeGraphBinaryResolver({
        packageResolver: () => null,
        resourceRoots: [resourcesRoot],
      })

      appResourceRuntime.setDisabledPlugins(['codegraph'])
      try {
        assert.equal(resolver.resolve(), null)
        const spec = resolver.resolveIgnoringDisabled()
        assert.ok(spec, 'expected physical install state to ignore the disable switch')
        assert.equal(spec.packageRoot, packageRoot)
      } finally {
        appResourceRuntime.setDisabledPlugins([])
      }
    })
})

test('CodeGraphBinaryResolver scans registry extra roots ahead of defaults', async () => {
    await withTempDir(async (resourcesRoot) => {
      const packageName = `@colbymchenry/codegraph-${process.platform}-${process.arch}`
      const packageRoot = join(resourcesRoot, 'codegraph', packageName)
      await mkdir(join(packageRoot, 'bin'), { recursive: true })
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ version: '1.2.3' }))
      await writeFile(join(packageRoot, 'bin', 'codegraph'), '#!/bin/sh\n')

      const { CodeGraphBinaryResolver } = await import(
        '../../../main/codeIntelligence/codegraph/CodeGraphBinaryResolver'
      )
      const { appResourceRuntime } = await import('@velaros/core')
      appResourceRuntime.registerExtraResourceRoots([resourcesRoot])
      try {
        const resolver = new CodeGraphBinaryResolver({ packageResolver: () => null })
        const spec = resolver.resolveIgnoringDisabled()
        assert.ok(spec, 'expected resolver to find resource via registry extra root')
        assert.equal(spec.packageRoot, packageRoot)
      } finally {
        // 注册表无移除接口：额外根指向临时目录，测试结束后目录删除即自然失效。
      }
    })
})
