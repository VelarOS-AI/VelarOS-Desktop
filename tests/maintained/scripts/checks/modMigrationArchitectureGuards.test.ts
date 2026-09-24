import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { definePlugin, runArchGuard, type Check } from '@velaros-ai/arch-guard'

import { toolFileBoundaries } from '../../../../packages/arch-guard-velaros/src/checks/architecture/toolFileBoundaries'
import { capabilityOwnershipBoundary } from '../../../../packages/arch-guard-velaros/src/checks/architecture/capabilityOwnershipBoundary'
import { markdownLinkIntegrity } from '../../../../packages/arch-guard-velaros/src/checks/generic/docs/markdownLinkIntegrity'
import { checkSourceBoundaries } from '../../../../packages/arch-guard-velaros/src/project/architectureSourceChecks.mjs'

describe('Mod migration architecture guard adaptations', () => {
  test('accepts frozen Mod tool collections while retaining the reserved suffix', async () => {
    await withFixture(
      {
        'src/plugins/computeruse/main/tools/ComputerUse.tool.ts': [
          'type ComputerUseToolCollection = Record<string, unknown>',
          'export const ComputerUseTools = Object.freeze<ComputerUseToolCollection>(',
          "  Object.fromEntries([['computer:click', {}]])",
          ')',
          '',
        ].join('\n'),
        'src/mods/office/main/tools/Office.tool.ts':
          'export const OfficeTools = Object.freeze({ convert: {} })\n',
      },
      async (repositoryRoot) => {
        expect(await runChecks(repositoryRoot, [toolFileBoundaries])).toEqual([])
      }
    )
  })

  test('does not let an arbitrary frozen value claim the .tool.ts suffix', async () => {
    await withFixture(
      {
        'src/main/tools/NotATool.tool.ts':
          'export const FrozenConfiguration = Object.freeze({ enabled: true })\n',
      },
      async (repositoryRoot) => {
        expect(await runChecks(repositoryRoot, [toolFileBoundaries])).toContainEqual(
          expect.stringContaining('.tool.ts 是项目保留后缀')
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

  test('keeps Mod identity facades renderer-safe', async () => {
    const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
    const identityFiles = ['browser', 'project', 'system'].map((modId) =>
      resolve(repositoryRoot, `src/mods/${modId}/identity.ts`)
    )
    const messages: string[] = []
    const report = {
      add(message: string) {
        messages.push(message)
      },
      section() {
        return {
          add(message: string) {
            messages.push(message)
          },
          addAll(sectionMessages: readonly string[]) {
            messages.push(...sectionMessages)
          },
        }
      },
    }

    await checkSourceBoundaries(
      {
        allSourceFiles: identityFiles,
        allTypeScriptFiles: [],
        sourceFiles: [],
      },
      report
    )

    expect(messages).toEqual([])
    for (const identityFile of identityFiles) {
      const source = await readFile(identityFile, 'utf8')
      expect(source).not.toContain('/composition')
      expect(source).not.toContain('/runtime')
      expect(source).not.toContain('/tools')
    }
    const browserScreenshotSource = await readFile(
      resolve(
        repositoryRoot,
        'src/mods/browser/renderer/components/chat/BrowserScreenshotGroup.tsx'
      ),
      'utf8'
    )
    expect(browserScreenshotSource).not.toMatch(/from ['"](?:@utils|@\/utils)['"]/u)

    const rendererSourceFiles = (
      await Promise.all([
        collectTypeScriptFiles(resolve(repositoryRoot, 'src/renderer/src')),
        collectTypeScriptFiles(resolve(repositoryRoot, 'src/mods')),
      ])
    ).flat()
    for (const rendererSourceFile of rendererSourceFiles) {
      const relativeSourceFile = rendererSourceFile.slice(repositoryRoot.length + 1)
      if (
        !relativeSourceFile.startsWith('src/renderer/src/') &&
        !/^src\/mods\/[^/]+\/renderer\//u.test(relativeSourceFile)
      )
        continue

      expect(await readFile(rendererSourceFile, 'utf8')).not.toMatch(
        /from ['"](?:@(?:business|components|features|hooks|mods|pages|shared|styles|utils)|@\/(?:components|features|hooks|mods|pages|shared|styles|utils))['"]/u
      )
      expect(await readFile(rendererSourceFile, 'utf8')).not.toMatch(
        /from ['"](?:@components\/shell|@features\/(?:agentSurface|onboarding|shell\/contributions)|@\/components\/shell|@\/features\/(?:agentSurface|onboarding|shell\/contributions))['"]/u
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
        const files = ['OptionalRuntime', 'InlineType'].map((name) =>
          resolve(repositoryRoot, `src/main/example/${name}.ts`)
        )
        const messages: string[] = []
        const report = {
          add(message: string) {
            messages.push(message)
          },
          section() {
            return {
              add(message: string) {
                messages.push(message)
              },
              addAll(sectionMessages: readonly string[]) {
                messages.push(...sectionMessages)
              },
            }
          },
        }

        await checkSourceBoundaries(
          { allSourceFiles: [], allTypeScriptFiles: files, sourceFiles: [] },
          report
        )

        expect(messages).toHaveLength(1)
        expect(messages[0]).toContain('InlineType.ts:1: inline import() type/property references')
      }
    )
  })

  test('rejects renderer imports from every root barrel', async () => {
    await withFixture(
      {
        'src/renderer/src/features/example.ts': [
          "import { isRecord } from '@utils'",
          "import { BrowserMod } from '@mods'",
          "import { useAgentSurfaceComposer } from '@/features/agentSurface'",
          'export const value = [isRecord({}), BrowserMod, useAgentSurfaceComposer]',
          '',
        ].join('\n'),
      },
      async (repositoryRoot) => {
        const sourceFile = resolve(repositoryRoot, 'src/renderer/src/features/example.ts')
        const messages: string[] = []
        const report = {
          add(message: string) {
            messages.push(message)
          },
          section() {
            return {
              add(message: string) {
                messages.push(message)
              },
              addAll(sectionMessages: readonly string[]) {
                messages.push(...sectionMessages)
              },
            }
          },
        }

        checkSourceBoundaries(
          {
            allSourceFiles: [sourceFile],
            allTypeScriptFiles: [sourceFile],
            sourceFiles: [sourceFile],
          },
          report
        )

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
        const sourceFiles = ['a', 'b'].map((name) =>
          resolve(repositoryRoot, `src/renderer/src/features/${name}.ts`)
        )
        const messages: string[] = []
        const report = {
          add(message: string) {
            messages.push(message)
          },
          section() {
            return {
              add(message: string) {
                messages.push(message)
              },
              addAll(sectionMessages: readonly string[]) {
                messages.push(...sectionMessages)
              },
            }
          },
        }

        checkSourceBoundaries(
          {
            allSourceFiles: sourceFiles,
            allTypeScriptFiles: sourceFiles,
            sourceFiles,
          },
          report
        )

        expect(messages).toContainEqual(expect.stringContaining('renderer runtime import cycle'))
      }
    )
  })

  test('rejects Flagged Tasks service, tool and conversation card returning to Host', async () => {
    await withFixture(
      {
        'src/main/agent/FlaggedTaskService.ts': 'export class FlaggedTaskService {}\n',
        'src/main/tools/collections/builtin/FlagTask.tool.ts':
          "const tool = { name: 'task:flag' }\n",
        'src/renderer/src/components/chat/conversation/tools/FlaggedTaskSuggestionCard.tsx':
          'export function FlaggedTaskSuggestionCard() { return null }\n',
      },
      async (repositoryRoot) => {
        const messages = await runChecks(repositoryRoot, [capabilityOwnershipBoundary])
        expect(messages).toContainEqual(expect.stringContaining('已归 velaros.flagged-tasks Mod'))
        expect(messages).toContainEqual(
          expect.stringContaining('建议任务对话卡与状态镜像已迁入官方 Mod')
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
      Object.entries(files).map(async ([relativePath, source]) => {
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
