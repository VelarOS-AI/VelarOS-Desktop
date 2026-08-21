import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { definePlugin, runArchGuard } from '@velaros-ai/arch-guard'

import { capabilityOwnershipBoundary } from '../../../../packages/arch-guard-velaros/src/checks/architecture/capabilityOwnershipBoundary'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('capabilityOwnershipBoundary', () => {
  test('accepts renderer imports through identity, contracts and rendererCatalog', async () => {
    const repositoryRoot = await createFixture({
      'src/mods/future-capability/contracts.ts': 'export interface FutureContract {}\n',
      'src/mods/future-capability/identity.ts':
        "export const FutureCapabilityModId = 'velaros.future-capability'\n",
      'src/mods/future-capability/renderer/contribution.ts': [
        "import type { FutureContract } from '../contracts'",
        "import { FutureCapabilityModId } from '../identity'",
        "import type { DesktopRendererModContribution } from '../../rendererCatalog'",
        'void ({} as FutureContract)',
        'void FutureCapabilityModId',
        'void ({} as DesktopRendererModContribution)',
        '',
      ].join('\n'),
      'src/renderer/src/bootstrap.ts':
        "import { DesktopOfficialRendererModContributions } from '@mods/rendererCatalog'\nvoid DesktopOfficialRendererModContributions\n",
    })

    expect(await runBoundary(repositoryRoot)).toEqual([])
  })

  test('rejects retired Memory, Computer Use and Web rich-output Host paths', async () => {
    const repositoryRoot = await createFixture({
      'src/main/memory/Runtime.ts': 'export const memoryRuntime = true\n',
      'src/main/tools/collections/richOutput/WebSearch.tool.ts':
        'export const webSearchTool = true\n',
      'src/main/tools/computerUseReadiness.ts':
        'export const computerUseReadiness = true\n',
    })

    const messages = await runBoundary(repositoryRoot)

    expect(messages).toContainEqual(expect.stringContaining('src/main/memory'))
    expect(messages).toContainEqual(
      expect.stringContaining('src/main/tools/collections/richOutput/WebSearch.tool.ts')
    )
    expect(messages).toContainEqual(
      expect.stringContaining('src/main/tools/computerUseReadiness.ts')
    )
  })

  test('keeps Office preview implementation and registration out of System, Project and Host', async () => {
    const repositoryRoot = await createFixture({
      'src/mods/project/renderer/officePreviewRenderer.tsx':
        "export const officePreviewRenderer = { id: 'office' }\n",
      'src/mods/project/renderer/contribution.tsx':
        'export const contribution = { codeViewerPreviewRenderers: [projectPreview] }\n',
      'src/mods/system/renderer/registerPreview.ts':
        'CodeViewerPreviewRendererRegistry.register(systemOfficeRenderer)\n',
      'src/renderer/src/features/codeViewer/OfficeFileViewer.tsx':
        'export function OfficeFileViewer() { return null }\n',
      'src/renderer/src/officeRendererLeak.ts':
        "import { OfficeRendererContribution } from '@mods/office/renderer/contribution'\nvoid OfficeRendererContribution\n",
    })

    const messages = await runBoundary(repositoryRoot)

    expect(messages.filter((message) => message.includes('Office 预览实现与声明'))).toHaveLength(2)
    expect(messages).toContainEqual(expect.stringContaining('不得直接注册预览 renderer'))
    expect(messages).toContainEqual(
      expect.stringContaining('renderer contribution 不得静态携带预览 renderer')
    )
    expect(messages).toContainEqual(
      expect.stringContaining('Office renderer 实现只能由 Office contribution 导入')
    )
  })

  test('rejects renderer imports that cross into Mod manifest, main or catalog', async () => {
    const repositoryRoot = await createFixture({
      'src/mods/future-capability/renderer/catalogLeak.ts':
        "import { DesktopBundledModCatalog } from '../../catalog'\nvoid DesktopBundledModCatalog\n",
      'src/mods/future-capability/renderer/mainLeak.ts':
        "import { FutureMainContribution } from '../main'\nvoid FutureMainContribution\n",
      'src/renderer/src/manifestLeak.ts':
        "import { OfficeAgentModManifest } from '@mods/office/manifest'\nvoid OfficeAgentModManifest\n",
    })

    const messages = await runBoundary(repositoryRoot)

    expect(messages.filter((message) => message.includes('renderer 构建不得导入 Mod'))).toHaveLength(
      3
    )
  })

  test('discovers a new Mod skeleton without adding its id to the guard', async () => {
    const repositoryRoot = await createFixture({}, ['src/mods/future-capability/main/contribution.ts'])

    expect(await runBoundary(repositoryRoot)).toContainEqual(
      expect.stringContaining(
        'src/mods/future-capability: 缺少必需入口 main/contribution.ts'
      )
    )
  })
})

async function createFixture(
  files: Readonly<Record<string, string>>,
  omittedFiles: readonly string[] = []
): Promise<string> {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-capability-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const fixtureFiles: Record<string, string> = {
    'package.json': `${JSON.stringify(
      {
        dependencies: {
          '@velaros-ai/browser': '^1.0.0',
          '@velaros-ai/project': '^1.0.0',
        },
      },
      null,
      2
    )}\n`,
    'src/mods/future-capability/index.ts': '',
    'src/mods/future-capability/main/contribution.ts': '',
    'src/mods/future-capability/main/index.ts': '',
    'src/mods/future-capability/manifest.ts': '',
    'src/mods/future-capability/renderer/contribution.ts': '',
    'src/mods/future-capability/renderer/index.ts': '',
    ...files,
  }

  for (const relativePath of omittedFiles) delete fixtureFiles[relativePath]
  await Promise.all(
    Object.entries(fixtureFiles).map(async ([relativePath, source]) => {
      const path = join(repositoryRoot, relativePath)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, source, 'utf8')
    })
  )
  return repositoryRoot
}

async function runBoundary(repositoryRoot: string): Promise<string[]> {
  const plugin = definePlugin({
    name: 'capability-ownership-boundary-test',
    checks: [capabilityOwnershipBoundary],
  })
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
