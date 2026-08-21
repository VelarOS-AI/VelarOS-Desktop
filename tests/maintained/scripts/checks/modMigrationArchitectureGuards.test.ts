import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { definePlugin, runArchGuard, type Check } from '@velaros-ai/arch-guard'

import { toolFileBoundaries } from '../../../../packages/arch-guard-velaros/src/checks/architecture/toolFileBoundaries'
import { capabilityOwnershipBoundary } from '../../../../packages/arch-guard-velaros/src/checks/architecture/capabilityOwnershipBoundary'
import { markdownLinkIntegrity } from '../../../../packages/arch-guard-velaros/src/checks/generic/docs/markdownLinkIntegrity'
import { checkSourceBoundaries } from '../../../../packages/arch-guard-velaros/src/legacy/architectureSourceChecks.mjs'

describe('Mod migration architecture guard adaptations', () => {
  test('accepts frozen Mod tool collections while retaining the reserved suffix', async () => {
    await withFixture(
      {
        'src/mods/computer-use/main/tools/ComputerUse.tool.ts': [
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
        ).toEqual([
          'docs/frozen-baseline.md -> ./missing.md: target does not exist.',
        ])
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

  test('keeps Mod identity facades renderer-safe and accepts a typed createRequire boundary', async () => {
    const repositoryRoot = resolve(import.meta.dir, '../../../..')
    const identityFiles = ['browser', 'development', 'project', 'system'].map((modId) =>
      resolve(repositoryRoot, `src/mods/${modId}/identity.ts`)
    )
    const readinessFile = resolve(
      repositoryRoot,
      'src/mods/computer-use/main/runtime/ComputerUseReadiness.ts'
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
        allTypeScriptFiles: [readinessFile],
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
  })

  test('rejects CLI connector service and settings implementations returning to Host', async () => {
    await withFixture(
      {
        'src/main/desktop/Ipc.ts': 'const service = new CliConnectorService()\n',
        'src/renderer/src/hooks/settings/useCliConnectorSettings.ts':
          'export function useCliConnectorSettings() {}\n',
      },
      async (repositoryRoot) => {
        const messages = await runChecks(repositoryRoot, [capabilityOwnershipBoundary])
        expect(messages).toContainEqual(
          expect.stringContaining('registry/service/marketplace runtime 已归 velaros.cli-connectors Mod')
        )
        expect(messages).toContainEqual(
          expect.stringContaining('CLI Connectors renderer 已迁入官方 Mod')
        )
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
        expect(messages).toContainEqual(
          expect.stringContaining('已归 velaros.flagged-tasks Mod')
        )
        expect(messages).toContainEqual(
          expect.stringContaining('建议任务对话卡与状态镜像已迁入官方 Mod')
        )
      }
    )
  })
})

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
