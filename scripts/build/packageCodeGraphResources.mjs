#!/usr/bin/env node
// 用途：把 CodeGraph 可执行资源复制到桌面应用资源目录。
import { chmod, cp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const repoRequire = createRequire(join(repoRoot, 'package.json'))
const platformPackageName = `@colbymchenry/codegraph-${process.platform}-${process.arch}`
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'codegraph')
const outputPackageRoot = join(outputRoot, platformPackageName)

function resolvePackageJson(specifier, resolver = repoRequire) {
  try {
    return resolver.resolve(specifier)
  } catch {
    return null
  }
}

function resolvePlatformPackageRoot() {
  const directPackageJson = resolvePackageJson(`${platformPackageName}/package.json`)
  if (directPackageJson) return dirname(directPackageJson)

  const hostPackageJson = resolvePackageJson('@colbymchenry/codegraph/package.json')
  if (!hostPackageJson) return null

  const hostRequire = createRequire(hostPackageJson)
  const nestedPackageJson = resolvePackageJson(`${platformPackageName}/package.json`, hostRequire)
  return nestedPackageJson ? dirname(nestedPackageJson) : null
}

const packageRoot = resolvePlatformPackageRoot()
if (!packageRoot) {
  console.error(`CodeGraph platform package not found: ${platformPackageName}`)
  process.exit(1)
}

await mkdir(outputRoot, { recursive: true })
await rm(outputPackageRoot, { recursive: true, force: true })
await cp(packageRoot, outputPackageRoot, { recursive: true })

if (process.platform !== 'win32') {
  await chmod(join(outputPackageRoot, 'bin', 'codegraph'), 0o755).catch(() => undefined)
}

console.log(`Bundled CodeGraph resource: ${platformPackageName}`)
