/// <reference types="bun-types/sqlite" />
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'

import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { createLocalShellHost } from '@velaros-ai/velaros/execution/local'
import { createSkillRegistry } from '@velaros-ai/velaros/skills'

import { createDesktopSkillInstaller } from '../../../../../src/main/infrastructure/SkillInstaller'
import {
  resolveStandardNodeExecutable,
  resolveStandardNodeVersion,
  resolveStandardNpmCli,
} from '../../../../../src/main/infrastructure/StandardNodeRuntime'

test('bundled Node and npm install a locked Skill in the real local host, with lifecycle scripts opt-in', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-skill-npm-'))
  const host = createLocalShellHost({
    cwd: root,
    processConfinement: { mode: 'danger-full-access' },
  })
  try {
    const source = join(root, 'source')
    const store = join(root, 'store')
    await mkdir(join(source, 'vendor/local-proof'), { recursive: true })
    await mkdir(store)
    const executable = resolveStandardNodeExecutable()
    const manifest = {
      name: 'installation-proof',
      version: '1.0.0',
      dependencies: { 'local-proof': 'file:vendor/local-proof' },
      scripts: {
        preinstall: 'node installation-proof.cjs',
      },
      agentSkill: { packages: ['local-proof'] },
    }
    await writeFile(join(source, 'package.json'), JSON.stringify(manifest))
    await writeFile(
      join(source, 'installation-proof.cjs'),
      "require('node:fs').writeFileSync('script-ran', process.version)"
    )
    await writeFile(
      join(source, 'vendor/local-proof/package.json'),
      JSON.stringify({ name: 'local-proof', version: '1.0.0', main: 'index.cjs' })
    )
    await writeFile(join(source, 'vendor/local-proof/index.cjs'), 'module.exports = 42;')
    const registry = createSkillRegistry({
      directory: store,
      nodeVersion: resolveStandardNodeVersion(),
      lock: createExclusiveSqliteLock(() => new Database(join(store, 'lock.sqlite'))),
      installer: createDesktopSkillInstaller({
        executable,
        npmCli: resolveStandardNpmCli(),
        cacheDirectory: join(store, 'npm-cache'),
        host,
      }),
    })
    const installed = await registry.install({ directory: source }, new AbortController().signal)
    expect(existsSync(join(installed.directory, 'script-ran'))).toBe(false)
    const lock = await readFile(join(installed.directory, 'package-lock.json'), 'utf8')
    expect(JSON.parse(lock).packages['node_modules/local-proof'].version).toBe('1.0.0')
    await writeFile(join(source, 'package-lock.json'), lock)
    const upgraded = await registry.install(
      { directory: source, allowDependencyScripts: true },
      new AbortController().signal
    )
    expect(await readFile(join(upgraded.directory, 'script-ran'), 'utf8')).toBe(
      `v${resolveStandardNodeVersion()}`
    )
    expect(await readFile(join(upgraded.directory, 'package-lock.json'), 'utf8')).toBe(lock)
    const lease = await registry.acquire([
      { name: upgraded.manifest.name, generation: upgraded.generation, grants: [] },
    ])
    expect(lease.environment.packages.map((item) => item.name)).toEqual(['local-proof'])
    await lease.release()
    await writeFile(
      join(source, 'package.json'),
      JSON.stringify({ ...manifest, dependencies: { missing: 'file:vendor/missing' } })
    )
    await expect(
      registry.install({ directory: source }, new AbortController().signal)
    ).rejects.toThrow()
    expect((await registry.list())[0]!.generation).toBe(upgraded.generation)
  } finally {
    await host.dispose()
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
