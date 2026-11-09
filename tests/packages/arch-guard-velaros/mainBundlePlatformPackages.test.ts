import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { mainBundlePlatformPackages } from '../../../packages/arch-guard-velaros/src/checks/architecture/mainBundlePlatformPackages'

async function check(
  source: string,
  bundled: string[] = [],
  native: unknown = ['@velaros-ai/velaros', '@velaros-ai/capabilities'],
  dependencies: Record<string, string[]> = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-esm-boundary-'))
  try {
    await mkdir(join(root, 'scripts/build'), { recursive: true })
    await mkdir(join(root, 'src/main'), { recursive: true })
    await writeFile(
      join(root, 'scripts/build/mainBundledPlatformPackages.json'),
      JSON.stringify(bundled)
    )
    await writeFile(
      join(root, 'scripts/build/mainExternalEsmPlatformPackages.json'),
      JSON.stringify(native)
    )
    for (const [name, entries] of Object.entries(dependencies)) {
      const directory = join(root, 'node_modules', name)
      await mkdir(directory, { recursive: true })
      await writeFile(
        join(directory, 'package.json'),
        JSON.stringify({
          dependencies: Object.fromEntries(entries.map((entry) => [entry, '*'])),
        })
      )
    }
    await writeFile(join(root, 'src/main/entry.ts'), source)
    const issues: string[] = []
    await mainBundlePlatformPackages.run({
      context: {
        rootDir: root,
        cache: { readSource: (path: string) => readFileSync(path, 'utf8') },
      },
      report: { section: () => ({ add: (message: string) => issues.push(message) }) },
    } as never)
    return issues
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void test('registered ESM packages permit static imports and exports including public subpaths', async () => {
  for (const source of [
    "import { createRuntime } from '@velaros-ai/velaros'",
    "import * as shell from '@velaros-ai/velaros/execution/local'",
    "import runtime from '@velaros-ai/velaros'",
    "import '@velaros-ai/velaros'",
    "export { createRuntime } from '@velaros-ai/velaros'",
    "export * from '@velaros-ai/capabilities/project'",
  ])
    assert.deepEqual(await check(source), [])
  assert.deepEqual(
    await check("import { Log } from '@velaros-ai/velaros/core'", ['@velaros-ai/fixture']),
    []
  )
})

void test('platform value references reject require and dynamic import regardless of registration', async () => {
  for (const source of [
    "require('@velaros-ai/velaros')",
    "module.require('@velaros-ai/capabilities/project')",
    "import runtime = require('@velaros-ai/velaros')",
    "await import('@velaros-ai/velaros')",
    'await import(`@velaros-ai/velaros/execution/local`)',
    "require('@velaros-ai/velaros/core')",
    "await import('@velaros-ai/velaros/core')",
  ])
    assert((await check(source, ['@velaros-ai/fixture'])).some((issue) => issue.includes('禁止')))
})

void test('type references and text do not become runtime dependencies', async () => {
  assert.deepEqual(
    await check(`
    import type { Missing } from '@velaros-ai/unregistered'
    import { type Other } from '@velaros-ai/unregistered'
    export type { Missing } from '@velaros-ai/unregistered'
    export { type Other } from '@velaros-ai/unregistered'
    type Data = import('@velaros-ai/unregistered').Data
    // require('@velaros-ai/unregistered')
    const text = "import('@velaros-ai/unregistered')"
  `),
    []
  )
  assert((await check("import { type Data, value } from '@velaros-ai/unregistered'")).length > 0)
  assert((await check("import {} from '@velaros-ai/unregistered'")).length > 0)
})

void test('undeclared packages, intersecting lists and invalid manifests fail', async () => {
  assert(
    (await check("import '@velaros-ai/unregistered'")).some((issue) => issue.includes('尚未登记'))
  )
  assert(
    (await check("await import('@velaros-ai/unregistered')")).some((issue) =>
      issue.includes('尚未登记')
    )
  )
  assert((await check('', ['@velaros-ai/velaros'])).some((issue) => issue.includes('同时')))
  assert((await check('', [], {})).some((issue) => issue.includes('无效')))
})

void test('bundled dependency closure accepts declared external ESM and rejects missing ownership', async () => {
  const dependencies = { '@velaros-ai/fixture': ['@velaros-ai/velaros', 'node-only-package'] }
  assert.deepEqual(
    await check('', ['@velaros-ai/fixture'], ['@velaros-ai/velaros'], dependencies),
    []
  )
  assert(
    (await check('', ['@velaros-ai/fixture'], [], dependencies)).some((issue) =>
      issue.includes('传递依赖尚未登记')
    )
  )
})
