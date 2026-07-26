// 用途：验证 renderer Model 门禁接受浏览器入口，并拒绝 Node 子路径及其传递内建模块。
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RendererModelBoundaryCheck } from '../../../../scripts/checks/rendererModelBoundary.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('RendererModelBoundaryCheck', () => {
  it('accepts the portable Model entry when its browser bundle is clean', async () => {
    const repositoryRoot = await createFixture({
      packageSource: 'export const browserSafe = true\n',
      rendererSource: "import { browserSafe } from '@velaros-ai/model-runtime'\nvoid browserSafe\n",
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
      packageSource: 'export const browserSafe = true\n',
      rendererSource:
        "import { ProviderScriptRegistry } from '@velaros-ai/model-runtime/node'\nvoid ProviderScriptRegistry\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /renderer-facing code must use @velaros-ai\/model-runtime/u
    )
  })

  it('rejects side-effect imports from a Node-only Model subpath', async () => {
    const repositoryRoot = await createFixture({
      packageSource: 'export const browserSafe = true\n',
      rendererSource: "import '@velaros-ai/model-runtime/node'\n",
    })

    await assert.rejects(
      () =>
        new RendererModelBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /renderer-facing code must use @velaros-ai\/model-runtime/u
    )
  })

  it('rejects Node builtins re-exported through the portable Model entry', async () => {
    const repositoryRoot = await createFixture({
      packageSource:
        "import { createRequire } from 'node:module'\nexport const requireFromHost = createRequire(import.meta.url)\n",
      rendererSource:
        "import { requireFromHost } from '@velaros-ai/model-runtime'\nvoid requireFromHost\n",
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

async function createFixture({ packageSource, rendererSource }) {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-renderer-model-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const packageRoot = join(repositoryRoot, 'node_modules/@velaros-ai/model-runtime')
  await Promise.all([
    mkdir(packageRoot, { recursive: true }),
    mkdir(join(repositoryRoot, 'renderer'), { recursive: true }),
  ])
  await Promise.all([
    writeFile(
      join(packageRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: '@velaros-ai/model-runtime',
          type: 'module',
          exports: {
            '.': './index.js',
            './node': './node.js',
          },
        },
        null,
        2
      )}\n`
    ),
    writeFile(join(packageRoot, 'index.js'), packageSource),
    writeFile(join(packageRoot, 'node.js'), 'export class ProviderScriptRegistry {}\n'),
    writeFile(join(repositoryRoot, 'renderer/index.ts'), rendererSource),
  ])
  return repositoryRoot
}
