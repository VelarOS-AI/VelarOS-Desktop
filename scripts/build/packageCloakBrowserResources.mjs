#!/usr/bin/env node
// 用途：把 CloakBrowser 和 Playwright Core 打包进桌面应用资源目录。
// Bundle CloakBrowser + Playwright Core into out/resources/cloakbrowser so
// background browser delegates do not depend on app runtime node_modules.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const CloakBrowserVersion = ResourcePlugins.find(({ id }) => id === 'cloakbrowser').version
const PlaywrightCoreVersion = '1.60.0'
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageName = `cloakbrowser-${process.platform}-${process.arch}`
const outputRoot = join(repoRoot, 'out', 'resources', 'cloakbrowser')
const outputPackageRoot = join(outputRoot, packageName)

async function exists(path) {
  try {
    await access(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

async function run(command, args, options = {}) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: 'inherit',
      ...options,
    })
    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolveRun()
        return
      }
      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed with ${signal ? `signal ${signal}` : `exit code ${code}`}`
        )
      )
    })
  })
}

async function writePackageManifest(packageRoot) {
  await writeFile(
    join(packageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: packageName,
        version: CloakBrowserVersion,
        private: true,
        velaros: {
          tool: 'cloakbrowser',
          source: `cloakbrowser@${CloakBrowserVersion}`,
        },
        dependencies: {
          cloakbrowser: CloakBrowserVersion,
          'playwright-core': PlaywrightCoreVersion,
        },
      },
      null,
      2
    )}\n`
  )
}

async function copyPreparedRuntime(sourceRoot) {
  await mkdir(outputRoot, { recursive: true })
  await rm(outputPackageRoot, { recursive: true, force: true })
  await cp(sourceRoot, outputPackageRoot, { recursive: true })
  if (!(await exists(join(outputPackageRoot, 'package.json')))) {
    await writePackageManifest(outputPackageRoot)
  }
}

async function createRuntimeFromPackages() {
  await mkdir(outputRoot, { recursive: true })
  await rm(outputPackageRoot, { recursive: true, force: true })
  await mkdir(outputPackageRoot, { recursive: true })
  await writePackageManifest(outputPackageRoot)
  await run('bun', ['install', '--production'], { cwd: outputPackageRoot })

  if (process.env.VELAROS_CLOAKBROWSER_SKIP_BINARY === '1') {
    console.log('Bundled CloakBrowser node runtime (binary skipped via VELAROS_CLOAKBROWSER_SKIP_BINARY=1).')
    return
  }

  await run('bun', ['x', 'cloakbrowser', 'install'], {
    cwd: outputPackageRoot,
    env: {
      ...process.env,
      CLOAKBROWSER_CACHE_DIR: join(outputPackageRoot, 'cache'),
      CLOAKBROWSER_AUTO_UPDATE: 'false',
    },
  })
}

const preparedRuntimeRoot = process.env.VELAROS_CLOAKBROWSER_RESOURCE_SOURCE?.trim()
if (preparedRuntimeRoot) {
  await copyPreparedRuntime(resolve(preparedRuntimeRoot))
} else {
  await createRuntimeFromPackages()
}

console.log(`Bundled CloakBrowser resource: ${packageName}`)
