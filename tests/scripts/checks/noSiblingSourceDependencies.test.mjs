// 用途：锁定 Desktop 默认链只消费正式包，并把跨仓 Memory 回归保留为显式集成命令。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, it } from 'node:test'

import ts from 'typescript'

import {
  NoSiblingSourceDependencyCheck,
  RequiredUiStyleImports,
} from '../../../scripts/checks/noSiblingSourceDependencies.mjs'
import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('Desktop sibling-source boundary', () => {
  it('accepts official UI package style exports', async () => {
    const repositoryRoot = await createFixture()
    const result = new NoSiblingSourceDependencyCheck({
      repositoryRoot,
      sourceDirectories: ['apps'],
    }).run()

    assert.deepEqual(result.styleImports, RequiredUiStyleImports)
  })

  it('rejects runtime files that traverse into a sibling source repository', async () => {
    const repositoryRoot = await createFixture()
    await writeFile(
      join(repositoryRoot, 'apps/runtime.ts'),
      "import '../../../VelarOS-UI/src/index.ts'\n"
    )

    assert.throws(
      () =>
        new NoSiblingSourceDependencyCheck({
          repositoryRoot,
          sourceDirectories: ['apps'],
        }).run(),
      /hard-codes sibling source path/u
    )
  })

  it('rejects sibling paths assembled from repository segments', async () => {
    const repositoryRoot = await createFixture()
    await writeFile(
      join(repositoryRoot, 'apps/runtime.ts'),
      "const extension = join(root, '..', 'VelarOS-Extension')\n"
    )

    assert.throws(
      () =>
        new NoSiblingSourceDependencyCheck({
          repositoryRoot,
          sourceDirectories: ['apps'],
        }).run(),
      /hard-codes sibling source path/u
    )
  })

  it('runs in the default gate', async () => {
    assert.equal(getFullRootScriptCommand('check'), 'node scripts/checks/runQualityChecks.mjs')
    const source = ts.createSourceFile(
      'runQualityChecks.mjs',
      await readFile(
        new URL('../../../scripts/checks/runQualityChecks.mjs', import.meta.url),
        'utf8'
      ),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS
    )
    const checks = source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => statement.declarationList.declarations)
      .find(
        (declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === 'checks'
      )?.initializer
    assert.ok(checks && ts.isArrayLiteralExpression(checks))
    assert.ok(
      checks.elements.some(
        (element) => ts.isStringLiteral(element) && element.text === 'check:sibling-sources'
      )
    )
  })
})

async function createFixture() {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-sibling-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const tailwindEntry = join(repositoryRoot, 'src/renderer/src/styles/entry/tailwind.css')
  const uiManifest = join(repositoryRoot, 'node_modules/@velaros-ai/ui/package.json')
  await Promise.all([
    mkdir(join(repositoryRoot, 'apps'), { recursive: true }),
    mkdir(join(repositoryRoot, 'node_modules/@velaros-ai/ui'), {
      recursive: true,
    }),
    mkdir(dirname(tailwindEntry), { recursive: true }),
  ])
  await Promise.all([
    writeFile(
      tailwindEntry,
      `${RequiredUiStyleImports.map((specifier) => `@import '${specifier}';`).join('\n')}\n`
    ),
    writeFile(
      uiManifest,
      `${JSON.stringify(
        {
          exports: Object.fromEntries(
            RequiredUiStyleImports.map((specifier) => [
              `./${specifier.slice('@velaros-ai/ui/'.length)}`,
              `./dist/${specifier.slice('@velaros-ai/ui/'.length)}`,
            ])
          ),
          name: '@velaros-ai/ui',
        },
        null,
        2
      )}\n`
    ),
  ])
  return repositoryRoot
}
