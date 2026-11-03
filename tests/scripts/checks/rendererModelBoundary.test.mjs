// 用途：验证 renderer Model 门禁只接受显式浏览器入口，并拒绝根入口、Node 子路径及传递内建模块。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { RendererModelBoundaryCheck } from '../../../scripts/checks/rendererModelBoundary.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('RendererModelBoundaryCheck', () => {
  it('accepts the explicit Model contracts and catalog entries when their browser bundle is clean', async () => {
    const repositoryRoot = await createFixture({
      contractsSource: 'export const browserSafeContract = true\n',
      catalogSource: 'export const browserSafeCatalog = true\n',
      rendererSource:
        "import { browserSafeContract } from '@velaros-ai/velaros/model/contracts'\n" +
        "import { browserSafeCatalog } from '@velaros-ai/velaros/model/catalog'\n" +
        'void browserSafeContract\nvoid browserSafeCatalog\n',
    })

    const result = await new RendererModelBoundaryCheck({
      repositoryRoot,
      sourceDirectories: ['renderer'],
    }).run()

    assert.equal(result.scannedFiles, 1)
    assert.ok(result.bundledInputs >= 2)
  })

  it('rejects renderer imports from the Node-only Model entry', async () => {
    const repositoryRoot = await createFixture({
      rendererSource:
        "import { ProviderScriptRegistryApi } from '@velaros-ai/velaros/model'\nvoid ProviderScriptRegistryApi\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /must use @velaros-ai\/(?:velaros\/)?model\/contracts or @velaros-ai\/(?:velaros\/)?model\/catalog/u
    )
  })

  it('rejects side-effect imports from a Node-only Model subpath', async () => {
    const repositoryRoot = await createFixture({
      rendererSource: "import '@velaros-ai/velaros/model'\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /must use @velaros-ai\/(?:velaros\/)?model\/contracts or @velaros-ai\/(?:velaros\/)?model\/catalog/u
    )
  })

  it('rejects the Model root entry in renderer-facing code', async () => {
    const repositoryRoot = await createFixture({
      rendererSource:
        "import { legacyRootValue } from '@velaros-ai/velaros/model'\nvoid legacyRootValue\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /must use @velaros-ai\/(?:velaros\/)?model\/contracts or @velaros-ai\/(?:velaros\/)?model\/catalog/u
    )
  })

  it('rejects Node builtins re-exported through an explicit browser entry', async () => {
    const repositoryRoot = await createFixture({
      contractsSource:
        "import { createRequire } from 'node:module'\nexport const requireFromHost = createRequire(import.meta.url)\n",
      rendererSource:
        "import { requireFromHost } from '@velaros-ai/velaros/model/contracts'\nvoid requireFromHost\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /browser bundle pulled a Node-only dependency/u
    )
  })
})

async function createFixture({
  contractsSource = 'export const browserSafeContract = true\n',
  catalogSource = 'export const browserSafeCatalog = true\n',
  rendererSource,
}) {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-renderer-model-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const packageRoot = join(repositoryRoot, 'node_modules/@velaros-ai/velaros/model')
  await Promise.all([
    mkdir(packageRoot, { recursive: true }),
    mkdir(join(repositoryRoot, 'renderer'), { recursive: true }),
  ])
  await Promise.all([
    writeFile(
      join(packageRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: '@velaros-ai/velaros/model',
          type: 'module',
          exports: {
            '.': './index.js',
            './catalog': './catalog.js',
            './contracts': './contracts.js',
            './node': './node.js',
          },
        },
        null,
        2
      )}\n`
    ),
    writeFile(join(packageRoot, 'index.js'), 'export const legacyRootValue = true\n'),
    writeFile(join(packageRoot, 'catalog.js'), catalogSource),
    writeFile(join(packageRoot, 'contracts.js'), contractsSource),
    writeFile(join(packageRoot, 'node.js'), 'export class ProviderScriptRegistryApi {}\n'),
    writeFile(join(repositoryRoot, 'renderer/index.ts'), rendererSource),
  ])
  return repositoryRoot
}
