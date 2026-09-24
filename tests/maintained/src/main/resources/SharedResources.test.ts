import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import { CodeGraphBinaryResolver } from '../../../../../src/main/platform/infrastructure/resources/CodeGraphBinaryResolver'
import { velarosSharedResources } from '@velaros-ai/core/platform/shared-resources'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

void describe('VelarOS shared resource store', () => {
  void test('uses one stable organization root for macOS products', () => {
    const options = {
      platform: 'darwin' as const,
      env: {},
      homeDirectory: '/Users/example',
    }

    assert.equal(
      velarosSharedResources.dataRoot(options),
      join('/Users/example', 'Library', 'Application Support', 'VelarOS')
    )
    assert.equal(
      velarosSharedResources.resourcesRoot(options),
      join('/Users/example', 'Library', 'Application Support', 'VelarOS', 'shared', 'resources')
    )
  })

  void test('honors an explicit portable shared-data root on every platform', () => {
    assert.equal(
      velarosSharedResources.resourcesRoot({
        platform: 'win32',
        env: { VELAROS_SHARED_DATA_ROOT: 'D:\\VelarOS-Shared' },
        homeDirectory: 'C:\\Users\\example',
      }),
      join('D:\\VelarOS-Shared', 'shared', 'resources')
    )
  })

  void test('CodeGraph resolver prefers the shared copy over a product node package', () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-desktop-shared-resource-'))
    temporaryRoots.push(root)
    const packageName = `@colbymchenry/codegraph-${process.platform}-${process.arch}`
    const sharedPackageRoot = join(root, 'shared', 'codegraph', packageName)
    const nodePackageRoot = join(root, 'node', packageName)
    createCodeGraphPackage(sharedPackageRoot, 'shared-version')
    createCodeGraphPackage(nodePackageRoot, 'node-version')

    const resolver = new CodeGraphBinaryResolver({
      resourceRoots: [join(root, 'shared')],
      packageResolver: (specifier) => {
        if (specifier === `${packageName}/package.json`) {
          return join(nodePackageRoot, 'package.json')
        }
        return null
      },
    })

    const launch = resolver.resolveIgnoringDisabled()
    assert.equal(launch?.packageRoot, sharedPackageRoot)
    assert.equal(launch?.version, 'shared-version')
  })
})

function createCodeGraphPackage(packageRoot: string, version: string): void {
  mkdirSync(packageRoot, { recursive: true })
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ version }))
  if (process.platform === 'win32') {
    mkdirSync(join(packageRoot, 'lib', 'dist', 'bin'), { recursive: true })
    writeFileSync(join(packageRoot, 'node.exe'), '')
    writeFileSync(join(packageRoot, 'lib', 'dist', 'bin', 'codegraph.js'), '')
    return
  }
  mkdirSync(join(packageRoot, 'bin'), { recursive: true })
  writeFileSync(join(packageRoot, 'bin', 'codegraph'), '#!/bin/sh\n')
}
