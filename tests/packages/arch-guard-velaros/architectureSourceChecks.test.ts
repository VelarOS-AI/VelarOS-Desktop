import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'bun:test'

import { markdownLinkIntegrity } from '../../../packages/arch-guard-velaros/src/checks/generic/docs/markdownLinkIntegrity'
import {
  type Check,
  definePlugin,
  runArchGuard,
} from '../../../packages/arch-guard-velaros/src/engine'
import velaros from '../../../packages/arch-guard-velaros/src/index'

describe('architecture source checks', () => {
  test('keeps shared, renderer, preload and main imports one-way', async () => {
    await withFixture(
      {
        'src/renderer/src/features/panel.ts': [
          "import { mainValue } from '../../../main/application/services/value'",
          "import { preloadValue } from '../../../preload/value'",
          "import { sharedValue } from '@shared/constants/value'",
          'export const panel = [mainValue, preloadValue, sharedValue]',
          '',
        ].join('\n'),
        'src/shared/constants/value.ts':
          "import { panel } from '@/features/panel'\nexport const sharedValue = panel\n",
        'src/main/application/services/value.ts': [
          "import icon from '../../../renderer/public/icon.png?asset'",
          "import { rule } from '../../domain/rules/rule'",
          'export const mainValue = [icon, rule]',
          '',
        ].join('\n'),
        'src/main/domain/rules/rule.ts': 'export const rule = 1\n',
        'src/preload/value.ts': 'export const preloadValue = 1\n',
      },
      async (repositoryRoot) => {
        expect((await runProjectChecks(repositoryRoot, 'imports/layer-boundaries')).sort()).toEqual(
          [
            'src/renderer/src/features/panel.ts (renderer) cannot import "../../../main/application/services/value" → main.',
            'src/renderer/src/features/panel.ts (renderer) cannot import "../../../preload/value" → preload.',
            'src/shared/constants/value.ts (shared) cannot import "@/features/panel" → renderer.',
          ]
        )
      }
    )
  })

  test('limits the historical-link exception to its exact document and target', async () => {
    await withFixture(
      {
        'docs/frozen-baseline.md':
          '[retired owner](../src/retired-owner)\n[other missing](./missing.md)\n',
      },
      async (repositoryRoot) => {
        expect(
          await runChecks(repositoryRoot, [markdownLinkIntegrity], {
            'docs/markdown-link-integrity': {
              docsDirs: ['docs'],
              allowedMissingTargets: ['docs/frozen-baseline.md::../src/retired-owner'],
            },
          })
        ).toEqual(['docs/frozen-baseline.md -> ./missing.md: target does not exist.'])
      }
    )
  })

  test.each(['\n', '\r\n'])(
    'checks prose links while preserving fenced protocol examples (%j)',
    async (newline) => {
      await withFixture(
        {
          'docs/links.md': [
            '````md',
            '[sample](file:///tmp/missing)',
            '```',
            '[nested](./example.md)',
            '````',
            '~~~md',
            '[sample](file:///C:/report.pdf)',
            '~~~',
            '[broken](./missing.md)',
          ].join(newline),
        },
        async (repositoryRoot) => {
          expect(await runChecks(repositoryRoot, [markdownLinkIntegrity], {})).toEqual([
            'docs/links.md -> ./missing.md: target does not exist.',
          ])
        }
      )
    }
  )

  test('excludes archived documents without weakening active document checks', async () => {
    await withFixture(
      {
        'docs/archive/designs/frozen.md': '[old topology](../../missing.md)\n',
        'docs/current.md': '[missing](./missing.md)\n',
      },
      async (repositoryRoot) => {
        expect(
          await runChecks(repositoryRoot, [markdownLinkIntegrity], {
            'docs/markdown-link-integrity': {
              docsDirs: ['docs'],
              excludedPathPrefixes: ['docs/archive/'],
            },
          })
        ).toEqual(['docs/current.md -> ./missing.md: target does not exist.'])
      }
    )
  })

  test('renderer sources import owning modules instead of root barrels', async () => {
    const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
    for (const rendererSourceFile of await collectTypeScriptFiles(
      resolve(repositoryRoot, 'src/renderer/src')
    )) {
      const source = await readFile(rendererSourceFile, 'utf8')
      expect(source).not.toMatch(
        /from ['"]@\/(?:components|features|hooks|pages|styles|utils)['"]/u
      )
      expect(source).not.toMatch(
        /from ['"]@\/(?:components\/shell|features\/(?:agentSurface|onboarding|shell\/contributions))['"]/u
      )
    }
  })

  test('accepts a typed createRequire boundary but not a bare inline import type', async () => {
    await withFixture(
      {
        'src/main/example/OptionalRuntime.ts': [
          "import { createRequire } from 'node:module'",
          '',
          "const require = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)",
          'export const loadRuntime = () =>',
          "  require('optional-runtime') as typeof import('optional-runtime')",
          '',
        ].join('\n'),
        'src/main/example/InlineType.ts':
          "export type Runtime = typeof import('optional-runtime')\n",
      },
      async (repositoryRoot) => {
        const messages = await runProjectChecks(repositoryRoot, 'velaros/source-layer-boundaries')

        expect(messages).toHaveLength(1)
        expect(messages[0]).toContain('InlineType.ts:1: inline import() type/property references')
      }
    )
  })

  test('rejects renderer imports from every root barrel', async () => {
    await withFixture(
      {
        'src/renderer/src/features/example.ts': [
          "import { isRecord } from '@/utils'",
          "import { TopBar } from '@/components'",
          "import { useAgentSurfaceComposer } from '@/features/agentSurface'",
          'export const value = [isRecord({}), TopBar, useAgentSurfaceComposer]',
          '',
        ].join('\n'),
      },
      async (repositoryRoot) => {
        const messages = await runProjectChecks(repositoryRoot, 'velaros/source-layer-boundaries')

        expect(
          messages.filter((message) => message.includes('root barrel imports are forbidden'))
        ).toHaveLength(2)
        expect(messages).toContainEqual(
          expect.stringContaining('eager implementation barrel imports are forbidden')
        )
      }
    )
  })

  test('rejects renderer runtime cycles even when they avoid root barrels', async () => {
    await withFixture(
      {
        'src/renderer/src/features/a.ts': "import { b } from './b'\nexport const a = b + 1\n",
        'src/renderer/src/features/b.ts': "import { a } from './a'\nexport const b = a + 1\n",
      },
      async (repositoryRoot) => {
        const messages = await runProjectChecks(repositoryRoot, 'velaros/source-layer-boundaries')

        expect(messages).toContainEqual(expect.stringContaining('renderer runtime import cycle'))
      }
    )
  })

  test('keeps execution aggregation private while shared surfaces reuse resource hooks', async () => {
    await withFixture(
      {
        'src/renderer/src/features/workbench/ExecutionWorkbench.tsx': [
          "import { useExecutionWorkbenchSurface } from '@/features/workbench/hooks/useExecutionWorkbenchSurface'",
          'export const workbench = useExecutionWorkbenchSurface',
        ].join('\n'),
        'src/renderer/src/features/workbench/hooks/useExecutionWorkbenchSurface.ts':
          'export function useExecutionWorkbenchSurface() { return {} }\n',
        'src/renderer/src/features/workbench/hooks/incorrectBrowser.ts': [
          "import { useAgentSurfaceWorkspaceBrowser } from '@/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser'",
          'export const incorrect = useAgentSurfaceWorkspaceBrowser',
        ].join('\n'),
        'src/renderer/src/features/teams/incorrectAggregate.ts': [
          "import { useExecutionWorkbenchSurface } from '@/features/workbench/hooks/useExecutionWorkbenchSurface'",
          'export const incorrect = useExecutionWorkbenchSurface',
        ].join('\n'),
        'src/renderer/src/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser.ts':
          'export function useAgentSurfaceWorkspaceBrowser() { return {} }\n',
        'src/renderer/src/features/browser/resource.ts': [
          "import { useAgentSurfaceWorkspaceBrowser } from '@/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser'",
          'export const resource = useAgentSurfaceWorkspaceBrowser',
        ].join('\n'),
      },
      async (repositoryRoot) => {
        const messages = await runProjectChecks(repositoryRoot, 'velaros/source-layer-boundaries')
        expect(messages).toHaveLength(2)
        expect(messages).toContainEqual(
          expect.stringContaining('useExecutionWorkbenchSurface is private to ExecutionWorkbench')
        )
        expect(messages).toContainEqual(
          expect.stringContaining('ExecutionWorkbench must use the lightweight workspace hook')
        )
      }
    )
  })
})

async function collectTypeScriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) return collectTypeScriptFiles(path)
      return /\.tsx?$/u.test(entry.name) ? [path] : []
    })
  )
  return files.flat()
}

async function withFixture(
  files: Readonly<Record<string, string>>,
  run: (repositoryRoot: string) => Promise<void>
): Promise<void> {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-mod-guard-'))
  try {
    await Promise.all(
      Object.entries({
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: {
              '@/*': ['./src/renderer/src/*'],
              '@shared/*': ['./src/shared/*'],
            },
          },
        }),
        ...files,
      }).map(async ([relativePath, source]) => {
        const path = join(repositoryRoot, relativePath)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, source, 'utf8')
      })
    )
    await run(repositoryRoot)
  } finally {
    await rm(repositoryRoot, { force: true, recursive: true })
  }
}

async function runChecks(
  repositoryRoot: string,
  checks: readonly Check[],
  defaults?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): Promise<string[]> {
  const plugin = definePlugin({ name: 'mod-migration-guard-test', checks, defaults })
  const result = await runArchGuard({
    config: { rootDir: repositoryRoot, plugins: [plugin], checks: [] },
    reporters: [{ name: 'silent', report() {} }],
    logLevel: 'error',
    ignoreBaseline: true,
    warnStaleBaseline: false,
    fix: false,
  })
  return result.aggregate.allViolations.map(({ message }) => message)
}

async function runProjectChecks(repositoryRoot: string, checkId: string): Promise<string[]> {
  const result = await runArchGuard({
    config: { rootDir: repositoryRoot, plugins: [velaros()], checks: [] },
    filter: { only: [checkId] },
    reporters: [],
    logLevel: 'error',
    ignoreBaseline: true,
    fix: false,
  })
  expect(result.aggregate.executionErrors).toEqual([])
  return result.aggregate.allViolations.map(({ message }) => message)
}
