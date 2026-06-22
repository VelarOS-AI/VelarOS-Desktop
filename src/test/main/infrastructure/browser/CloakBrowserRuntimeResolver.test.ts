import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { CloakBrowserRuntimeResolver } from '@velaros/browser-runtime'

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'vela-cloak-browser-runtime-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('CloakBrowserRuntimeResolver resolves bundled app resources without node_modules fallback', async () => {
  await withTempDir(async (resourcesRoot) => {
    const packageName = `cloakbrowser-${process.platform}-${process.arch}`
    const packageRoot = join(resourcesRoot, 'cloakbrowser', packageName)
    const moduleEntry = join(packageRoot, 'node_modules', 'cloakbrowser', 'dist', 'index.js')
    await mkdir(dirname(moduleEntry), { recursive: true })
    await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ version: '9.9.9' }))
    await writeFile(
      join(packageRoot, 'node_modules', 'cloakbrowser', 'package.json'),
      JSON.stringify({ version: '0.3.32', main: 'dist/index.js' })
    )
    await writeFile(moduleEntry, 'export const launch = async () => ({})\n')

    const resolver = new CloakBrowserRuntimeResolver({
      resourceRoots: [resourcesRoot],
      packageResolver: () => null,
    })
    const spec = resolver.resolve()

    assert.ok(spec, 'expected resolver to find bundled CloakBrowser resource')
    assert.equal(spec.packageRoot, packageRoot)
    assert.equal(spec.moduleEntry, moduleEntry)
    assert.equal(spec.version, '9.9.9')
    assert.equal(spec.env.CLOAKBROWSER_CACHE_DIR, join(packageRoot, 'cache'))
    assert.equal(spec.env.CLOAKBROWSER_AUTO_UPDATE, 'false')
  })
})
