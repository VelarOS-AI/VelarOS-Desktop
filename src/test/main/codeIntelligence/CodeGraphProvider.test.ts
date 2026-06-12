/**
 * @test-meta
 * title: CodeGraph provider hardening
 * summary: Main process code intelligence provider should keep path boundaries and avoid partial placeholder analysis.
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { test } from 'bun:test'

import type { CodeNode } from '@velaros/core/types/codeIntelligence'

import type { CodeGraphProvider as CodeGraphProviderClass } from '../../../main/codeIntelligence/codegraph/CodeGraphProvider'

interface CodeGraphProviderModule {
  CodeGraphProvider: typeof CodeGraphProviderClass
}

function createNode(name: string, filePath: string, line = 1): CodeNode {
  return {
    id: `node:${filePath}:${name}`,
    kind: 'function',
    name,
    qualifiedName: name,
    filePath,
    language: 'typescript',
    range: {
      startLine: line,
      startColumn: 1,
      endLine: line,
      endColumn: 20,
    },
    isExported: true,
  }
}

function createProvider(cli: Record<string, unknown>) {
  const { CodeGraphProvider } =
    require('../../../main/codeIntelligence/codegraph/CodeGraphProvider') as CodeGraphProviderModule
  const provider = new CodeGraphProvider(cli as any)
  Reflect.set(provider, 'launch', {
    command: 'codegraph',
    args: [],
    env: {},
    packageRoot: '/tmp/codegraph',
    version: 'test',
  })
  return provider
}

test('readProjectSourceUtf8 rejects absolute paths outside a same-prefix project root', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'vela-codegraph-path-'))
  const projectRoot = join(tempRoot, 'project')
  const siblingRoot = join(tempRoot, 'project-other')
  const siblingFile = join(siblingRoot, 'secret.ts')

  try {
    await mkdir(projectRoot, { recursive: true })
    await mkdir(siblingRoot, { recursive: true })
    await writeFile(join(projectRoot, 'inside.ts'), 'export const inside = true')
    await writeFile(siblingFile, 'export const secret = true')

    const { readProjectSourceUtf8 } =
      await import('../../../main/codeIntelligence/codegraph/ProjectSourceReader')
    const content = await readProjectSourceUtf8(projectRoot, siblingFile)

    assert.equal(content, null)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('CodeGraphProvider findReferences returns caller locations instead of definitions', async () => {
  const target = createNode('targetSymbol', 'src/target.ts', 3)
  const caller = createNode('callerSymbol', 'src/caller.ts', 12)
  let queryCount = 0
  let callersCount = 0
  const provider = createProvider({
    query: async () => {
      queryCount += 1
      return [{ node: target, score: 1 }]
    },
    callers: async () => {
      callersCount += 1
      return [{ node: caller, edgeKind: 'calls', depth: 1 }]
    },
  })

  const references = await provider.findReferences({
    projectRoot: '/repo',
    path: 'src/target.ts',
    line: 3,
    column: 1,
    symbol: 'targetSymbol',
  })

  assert.equal(queryCount, 0)
  assert.equal(callersCount, 1)
  assert.deepEqual(references, [
    {
      path: 'src/caller.ts',
      line: 12,
      column: 1,
      endLine: 12,
      endColumn: 20,
      nodeId: 'node:src/caller.ts:callerSymbol',
    },
  ])
})

test('CodeGraphProvider findDeadCode scans tracked files beyond the first batch', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'vela-codegraph-dead-'))
  try {
    const files = Array.from({ length: 81 }, (_, index) => {
      const name = index === 80 ? 'deadTail' : `used${index}`
      return {
        path: `src/file-${index}.ts`,
        name,
      }
    })
    for (const file of files) {
      await mkdir(join(tempRoot, 'src'), { recursive: true })
      await writeFile(join(tempRoot, file.path), `export function ${file.name}() { return 1 }\n`)
    }

    const provider = createProvider({
      files: async () =>
        files.map((file) => ({ path: file.path, language: 'typescript', nodeCount: 1, size: 1 })),
      query: async (_root: string, _launch: unknown, search: string) => {
        const file = files.find((entry) => entry.name === search)
        if (!file) return []
        return [{ node: createNode(file.name, file.path), score: 1 }]
      },
      callers: async (_root: string, _launch: unknown, symbol: string) =>
        symbol === 'deadTail'
          ? []
          : [
              {
                node: createNode(`callerFor${symbol}`, 'src/caller.ts'),
                edgeKind: 'calls',
                depth: 1,
              },
            ],
    })

    const dead = await provider.findDeadCode({ projectRoot: tempRoot, limit: 5 })

    assert.ok(dead.some((node) => node.name === 'deadTail'))
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('CodeGraphProvider node id resolution scans all tracked files before falling back', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'vela-codegraph-node-'))
  try {
    const files = Array.from({ length: 151 }, (_, index) => ({
      path: `src/file-${index}.ts`,
      name: index === 150 ? 'deepNode' : `shallow${index}`,
    }))
    for (const file of files) {
      await mkdir(join(tempRoot, 'src'), { recursive: true })
      await writeFile(join(tempRoot, file.path), `export function ${file.name}() { return 1 }\n`)
    }
    const deepNode = createNode('deepNode', 'src/file-150.ts')
    const provider = createProvider({
      files: async () =>
        files.map((file) => ({ path: file.path, language: 'typescript', nodeCount: 1, size: 1 })),
      query: async (_root: string, _launch: unknown, search: string) => {
        const file = files.find((entry) => entry.name === search)
        if (!file) return []
        return [
          {
            node: file.name === 'deepNode' ? deepNode : createNode(file.name, file.path),
            score: 1,
          },
        ]
      },
    })
    const resolveNodeById = Reflect.get(provider, 'resolveNodeById') as (
      projectRoot: string,
      launch: unknown,
      nodeId: string
    ) => Promise<CodeNode | null>

    const resolved = await resolveNodeById.call(
      provider,
      resolve(tempRoot),
      Reflect.get(provider, 'launch'),
      deepNode.id
    )

    assert.equal(resolved?.id, deepNode.id)
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})

test('CodeGraphProvider full dependency graph caps adjacency reads and reuses cache', async () => {
  const files = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']
  let dependencyReads = 0
  const provider = createProvider({
    files: async () =>
      files.map((path) => ({ path, language: 'typescript', nodeCount: 1, size: 1 })),
  })

  Reflect.set(
    provider,
    'collectFileDependencies',
    async (_projectRoot: string, path: string): Promise<string[]> => {
      dependencyReads += 1
      return path === 'src/a.ts' ? ['src/b.ts'] : []
    }
  )

  const graph = await provider.getDependencyGraph({
    projectRoot: '/repo',
    mode: 'full',
    maxNodes: 2,
  })

  assert.equal(dependencyReads, 2)
  assert.deepEqual(
    graph.nodes.map((node) => node.filePath),
    ['src/a.ts', 'src/b.ts']
  )
  assert.deepEqual(
    graph.edges.map((edge) => `${edge.fromNodeId}->${edge.toNodeId}`),
    ['file:src/a.ts->file:src/b.ts']
  )
  assert.equal(graph.truncated, true)

  await provider.getDependencyGraph({
    projectRoot: '/repo',
    mode: 'full',
    maxNodes: 2,
  })

  assert.equal(dependencyReads, 2)

  const clearProjectCaches = Reflect.get(provider, 'clearProjectCaches') as (
    projectRoot: string
  ) => void
  clearProjectCaches.call(provider, resolve('/repo'))

  await provider.getDependencyGraph({
    projectRoot: '/repo',
    mode: 'full',
    maxNodes: 2,
  })

  assert.equal(dependencyReads, 4)
})
