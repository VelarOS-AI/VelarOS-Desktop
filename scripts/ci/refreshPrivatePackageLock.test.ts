import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { PrivatePackageLockRefresher } from './refreshPrivatePackageLock.mjs'

const temporaryDirectories: string[] = []
const bunRuntime = Reflect.get(globalThis, 'Bun')

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true })
    )
  )
})

describe('PrivatePackageLockRefresher', () => {
  test('updates exact private dependencies from each declaring manifest directory', async () => {
    const repositoryRoot = await createFixture()
    const commands: Array<{
      args: string[]
      command: string
      cwd: string
    }> = []
    const refresher = createRefresher(repositoryRoot, {
      runCommand: (command, args, options) => {
        commands.push({ args, command, cwd: options.cwd })
        return { status: 0 }
      },
    })

    const result = await refresher.run()

    expect(result.packageNames).toEqual([
      '@velaros-ai/core',
      '@velaros-ai/ui',
    ])
    expect(commands).toEqual([
      {
        args: [
          'update',
          '@velaros-ai/core',
          '--lockfile-only',
          '--ignore-scripts',
        ],
        command: 'bun',
        cwd: repositoryRoot,
      },
      {
        args: [
          'update',
          '@velaros-ai/core',
          '@velaros-ai/ui',
          '--lockfile-only',
          '--ignore-scripts',
        ],
        command: 'bun',
        cwd: path.join(repositoryRoot, 'packages/local'),
      },
    ])
    expect(commands.flatMap(({ args }) => args)).not.toContain('--recursive')
    expect(commands[0]?.args).not.toContain('@velaros-ai/ui')
    expect(commands.flatMap(({ args }) => args)).not.toContain(
      '@velaros-ai/local'
    )
  })

  test('rejects a canonical resolution outside the declared semantic range', async () => {
    const repositoryRoot = await createFixture({ coreVersion: '0.2.9' })
    const refresher = createRefresher(repositoryRoot)

    await expect(refresher.run({ validateOnly: true })).rejects.toThrow(
      'does not satisfy ^0.3.0'
    )
  })

  test('rejects private packages resolved outside GitHub Packages', async () => {
    const repositoryRoot = await createFixture({
      coreRegistryUrl: 'https://registry.npmjs.org/@velaros-ai/core/-/core-0.3.0.tgz',
    })
    const refresher = createRefresher(repositoryRoot)

    await expect(refresher.run({ validateOnly: true })).rejects.toThrow(
      'must resolve from https://npm.pkg.github.com'
    )
  })

  test('rejects any package manifest byte mutation during update', async () => {
    const repositoryRoot = await createFixture()
    const rootManifest = path.join(repositoryRoot, 'package.json')
    const refresher = createRefresher(repositoryRoot, {
      runCommand: () => {
        writeFileSync(rootManifest, '{"name":"mutated"}\n')
        return { status: 0 }
      },
    })

    await expect(refresher.run()).rejects.toThrow('only bun.lock may change')
  })
})

function createRefresher(
  repositoryRoot: string,
  overrides: Partial<ConstructorParameters<typeof PrivatePackageLockRefresher>[0]> = {}
) {
  return new PrivatePackageLockRefresher({
    repositoryRoot,
    parseLockfile: JSON.parse,
    runCommand: () => ({ status: 0 }),
    satisfiesRange: (version, range) =>
      bunRuntime.semver.satisfies(version, range),
    ...overrides,
  })
}

async function createFixture({
  coreRegistryUrl = githubPackagesUrl('@velaros-ai/core', '0.3.0'),
  coreVersion = '0.3.0',
}: {
  coreRegistryUrl?: string
  coreVersion?: string
} = {}) {
  const repositoryRoot = await mkdtemp(
    path.join(tmpdir(), 'velaros-private-lock-test-')
  )
  temporaryDirectories.push(repositoryRoot)
  const localPackageDirectory = path.join(repositoryRoot, 'packages/local')
  await mkdir(localPackageDirectory, { recursive: true })

  const rootManifest = {
    name: 'fixture-root',
    dependencies: {
      '@velaros-ai/core': '^0.3.0',
      '@velaros-ai/local': 'workspace:*',
    },
  }
  const localManifest = {
    name: '@velaros-ai/local',
    dependencies: {
      '@velaros-ai/core': '^0.3.0',
      '@velaros-ai/ui': '^0.2.1',
    },
  }
  const lockfile = {
    lockfileVersion: 1,
    workspaces: {
      '': {
        dependencies: rootManifest.dependencies,
        name: rootManifest.name,
      },
      'packages/local': {
        dependencies: localManifest.dependencies,
        name: localManifest.name,
      },
    },
    packages: {
      '@velaros-ai/core': [
        `@velaros-ai/core@${coreVersion}`,
        coreRegistryUrl,
      ],
      '@velaros-ai/ui': [
        '@velaros-ai/ui@0.2.1',
        githubPackagesUrl('@velaros-ai/ui', '0.2.1'),
      ],
    },
  }

  await Promise.all([
    writeFile(
      path.join(repositoryRoot, 'package.json'),
      `${JSON.stringify(rootManifest, null, 2)}\n`
    ),
    writeFile(
      path.join(localPackageDirectory, 'package.json'),
      `${JSON.stringify(localManifest, null, 2)}\n`
    ),
    writeFile(
      path.join(repositoryRoot, 'bun.lock'),
      `${JSON.stringify(lockfile, null, 2)}\n`
    ),
  ])
  return repositoryRoot
}

function githubPackagesUrl(packageName: string, version: string) {
  return `https://npm.pkg.github.com/download/${packageName}/${version}/test-package-id`
}
