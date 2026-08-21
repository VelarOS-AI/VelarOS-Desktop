import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { definePlugin, runArchGuard, type Check } from '@velaros-ai/arch-guard'

import { toolFileBoundaries } from '../../../../packages/arch-guard-velaros/src/checks/architecture/toolFileBoundaries'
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
        'docs/coding-agent-v1-baseline.md':
          '[retired memory](../src/main/memory)\n[other missing](./missing.md)\n',
      },
      async (repositoryRoot) => {
        expect(
          await runChecks(repositoryRoot, [markdownLinkIntegrity], {
            'docs/markdown-link-integrity': {
              docsDirs: ['docs'],
              allowedMissingTargets: [
                'docs/coding-agent-v1-baseline.md::../src/main/memory',
              ],
            },
          })
        ).toEqual([
          'docs/coding-agent-v1-baseline.md -> ./missing.md: target does not exist.',
        ])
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
