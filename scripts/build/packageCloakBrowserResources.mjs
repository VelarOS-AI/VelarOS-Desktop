#!/usr/bin/env node
// 用途：把 CloakBrowser 和 Playwright Core 打包进桌面应用资源目录。
// Bundle CloakBrowser + Playwright Core into build/electron/resources/cloakbrowser so
// background browser delegates do not depend on app runtime node_modules.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import {
  forbiddenSourceExtension,
  inspectableBundleExtension,
  stripTrailingSourceMapDirective,
} from './releaseSecurity.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const CloakBrowserVersion = ResourcePlugins.find(({ id }) => id === 'cloakbrowser').version
const PlaywrightCoreVersion = '1.60.0'
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageName = `cloakbrowser-${process.platform}-${process.arch}`
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'cloakbrowser')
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

/**
 * 收集可剪枝文件，**跳过一切 `.app` 嵌套 bundle**。
 *
 * `cache` 下的 `Chromium.app` 是带签名的 bundle：改它里面任何一个字节都会让签名失效，
 * 后续 electron-builder 重签与公证当场失败。实测它内部也没有 `.map` / `.d.ts` / 松散 JS，
 * 全部 285 个待剪文件都在 `node_modules` 下，所以整个跳过它没有代价。
 */
async function collectSanitizableFiles(root) {
  const files = []
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.endsWith('.app')) continue
        await walk(path)
        continue
      }
      if (entry.isFile()) files.push(path)
    }
  }
  await walk(root)
  return files
}

/**
 * 让 vendor 运行时过得了发布门禁 —— **内置进应用包的前提**。
 *
 * `releaseSecurity.mjs` 的 afterPack 会扫 `Contents/Resources` 全树，命中 `.map` / `.d.ts` /
 * 尾部 `sourceMappingURL` 就整包失败；而 cloakbrowser + playwright-core 的 npm 产物带着
 * 285 个 map/声明文件和 96 个 map 注释。以前它走侧载、不进包，所以这事没暴露过。
 *
 * 选剪枝而不是给门禁开例外：例外会在 `Contents/Resources` 上开一个长期的白名单口子，
 * 而这些文件对运行时零用处（纯类型与调试产物，4.8M 死重量）。剪掉之后门禁**一条都不用放宽**。
 * 判据直接复用门禁自己的正则，不另抄一份。
 */
async function sanitizeRuntimeTree(root) {
  let removed = 0
  let stripped = 0
  for (const path of await collectSanitizableFiles(root)) {
    if (forbiddenSourceExtension.test(path)) {
      await rm(path)
      removed += 1
      continue
    }
    if (!inspectableBundleExtension.test(path)) continue
    const source = await readFile(path, 'utf8')
    const sanitized = stripTrailingSourceMapDirective(source)
    if (sanitized === source) continue
    await writeFile(path, sanitized)
    stripped += 1
  }
  console.log(`Sanitized CloakBrowser runtime: removed ${removed} source/map files, stripped ${stripped} sourceMappingURL directives.`)
}

async function copyPreparedRuntime(sourceRoot) {
  await mkdir(outputRoot, { recursive: true })
  await rm(outputPackageRoot, { recursive: true, force: true })
  // verbatimSymlinks 必须开:默认值会把符号链接**解析成绝对路径**再写下去,
  // 于是 Chromium.app 里 `Versions/Current -> 145.0.7632.109` 这类相对链接会变成指向
  // 构建机 build/electron/resources 的绝对路径。装到用户机上全是死链,codesign 当场报
  // 「invalid destination for symbolic link in bundle」,framework 结构也随之散架。
  await cp(sourceRoot, outputPackageRoot, { recursive: true, verbatimSymlinks: true })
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
// 剪枝放在两条构建路径**之后**：无论运行时是现装的还是拷来的，进包的那份都必须是干净的。
await sanitizeRuntimeTree(outputPackageRoot)

console.log(`Bundled CloakBrowser resource: ${packageName}`)
