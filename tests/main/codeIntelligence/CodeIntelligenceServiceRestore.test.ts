import { expect, test } from 'bun:test'

;(globalThis as any).Log = {
  tag: () => ({
    debug: () => {},
    info: () => {},
    warn: () => {},
  }),
}

const { CodeIntelligenceService } = await import(
  '../../../src/main/codeIntelligence/Service'
)

function status(healthy: boolean) {
  return {
    providerId: 'codegraph',
    providerLabel: 'CodeGraph',
    projectRoot: '/repo',
    initialized: healthy,
    healthy,
    indexing: false,
    watching: false,
    pendingFiles: [],
    stats: {
      fileCount: healthy ? 1 : 0,
      nodeCount: healthy ? 2 : 0,
      edgeCount: healthy ? 1 : 0,
      nodesByKind: {},
      languages: ['typescript'],
      frameworks: [],
    },
  }
}

test('CodeIntelligenceService restores project enablement from an existing healthy index', async () => {
  let statusCalls = 0
  const provider = {
    getStatus: async () => {
      statusCalls += 1
      return status(true)
    },
    getDependencyGraph: async () => ({
      nodes: [
        {
          id: 'file:src/index.ts',
          kind: 'file',
          name: 'index.ts',
          qualifiedName: 'src/index.ts',
          filePath: 'src/index.ts',
          language: 'typescript',
          range: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 },
          isExported: false,
        },
      ],
      edges: [],
    }),
  }
  const service = new CodeIntelligenceService(() => provider as any)

  expect(service.isProjectEnabled('/repo')).toBe(false)

  const restored = await service.restoreProjectFromExistingIndex({ projectRoot: '/repo' })

  expect(restored.healthy).toBe(true)
  expect(statusCalls).toBe(1)
  expect(service.isProjectEnabled('/repo')).toBe(true)
  await expect(
    service.getDependencyGraph({ projectRoot: '/repo', mode: 'full' })
  ).resolves.toMatchObject({ nodes: [{ id: 'file:src/index.ts' }] })
})

test('CodeIntelligenceService keeps unhealthy existing indexes disabled', async () => {
  const service = new CodeIntelligenceService(
    () =>
      ({
        getStatus: async () => status(false),
      }) as any
  )

  const restored = await service.restoreProjectFromExistingIndex({ projectRoot: '/repo' })

  expect(restored.healthy).toBe(false)
  expect(service.isProjectEnabled('/repo')).toBe(false)
})
