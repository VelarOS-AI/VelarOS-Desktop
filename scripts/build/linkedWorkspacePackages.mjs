// 用途：发现 Desktop 明确链接到仓外的 @velaros-ai 包，并校验其公开构建产物是否完整。

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const FingerprintReadBatchSize = 8

function isPathInside(path, root) {
  const relation = relative(resolve(root), resolve(path))
  return (
    relation === '' ||
    (!isAbsolute(relation) && !relation.startsWith(`..${sep}`) && relation !== '..')
  )
}

function listLinkedVelarosPackageRoots(desktopRoot) {
  return listInstalledVelarosPackageRoots(desktopRoot).filter(
    (entry) => !isPathInside(entry.realRoot, resolve(desktopRoot, 'node_modules'))
  )
}

function listInstalledVelarosPackageRoots(desktopRoot) {
  const manifest = JSON.parse(readFileSync(resolve(desktopRoot, 'package.json'), 'utf8'))
  const names = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]
    .filter((name) => name.startsWith('@velaros-ai/'))
    .sort()

  return [...new Set(names)].flatMap((name) => {
    const logicalRoot = resolve(desktopRoot, 'node_modules', name)
    if (!existsSync(logicalRoot)) return []

    return [{ name, logicalRoot, realRoot: realpathSync(logicalRoot) }]
  })
}

function parsePlainSemver(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(value.trim())
  return match ? match.slice(1).map(Number) : null
}

function comparePlainSemver(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index]
  }
  return 0
}

function listDesktopManifestRoots(desktopRoot) {
  const roots = [desktopRoot]
  const packagesRoot = resolve(desktopRoot, 'packages')
  if (!existsSync(packagesRoot)) return roots

  for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const packageRoot = resolve(packagesRoot, entry.name)
    if (existsSync(resolve(packageRoot, 'package.json'))) roots.push(packageRoot)
  }
  return roots
}

/**
 * 开发启动只校验按版本号能判定的声明（exact / caret / tilde）。本机链接（link / workspace / file）与公开仓库的
 * git 引用（github: / git+，由 bun.lock 锁到提交号）比不出新旧，交给 bun install。
 */
function installedVersionSatisfiesSpec(name, version, spec) {
  const normalizedSpec = spec.trim()
  if (
    ['@velaros-ai/host-runtime', '@velaros-ai/host-build', '@velaros-ai/engineering'].includes(
      name
    ) &&
    normalizedSpec.startsWith('https:')
  ) {
    const id = name.slice('@velaros-ai/'.length)
    const tag = encodeURIComponent(id + '@' + version)
    return (
      normalizedSpec ===
      'https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/' +
        tag +
        '/velaros-ai-' +
        id +
        '-' +
        version +
        '.tgz'
    )
  }
  // 固定 GitHub Release 归档使用文件名中的包版本；发布标签是仓库版本。
  const releaseArchive =
    /^https:\/\/github\.com\/VelarOS-AI\/VelarOS-(?:Platform|UI)\/releases\/download\/v\d+\.\d+\.\d+\/velaros-ai-[a-z-]+-(\d+\.\d+\.\d+)\.tgz$/.exec(
      normalizedSpec
    )
  if (releaseArchive) return version === releaseArchive[1]
  if (/^(workspace:|file:|link:|github:|git\+)/.test(normalizedSpec)) return true

  const operator =
    normalizedSpec.startsWith('^') || normalizedSpec.startsWith('~') ? normalizedSpec[0] : ''
  const minimum = parsePlainSemver(operator ? normalizedSpec.slice(1) : normalizedSpec)
  const installed = parsePlainSemver(version)
  if (!minimum || !installed) return version === normalizedSpec
  if (!operator) return comparePlainSemver(installed, minimum) === 0
  if (comparePlainSemver(installed, minimum) < 0) return false

  if (operator === '~') return installed[0] === minimum[0] && installed[1] === minimum[1]
  if (minimum[0] > 0) return installed[0] === minimum[0]
  if (minimum[1] > 0) return installed[0] === 0 && installed[1] === minimum[1]
  return installed[0] === 0 && installed[1] === 0 && installed[2] === minimum[2]
}

function assertInstalledVelarosPackageVersions(desktopRoot) {
  const mismatches = listDesktopManifestRoots(desktopRoot).flatMap((manifestRoot) => {
    const manifest = JSON.parse(readFileSync(resolve(manifestRoot, 'package.json'), 'utf8'))
    const declared = { ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) }
    const owner = relative(desktopRoot, manifestRoot) || '.'

    return Object.entries(declared)
      .filter(([name]) => name.startsWith('@velaros-ai/'))
      .flatMap(([name, spec]) => {
        const localPackageRoot = resolve(manifestRoot, 'node_modules', name)
        const rootPackageRoot = resolve(desktopRoot, 'node_modules', name)
        const installedRoot = existsSync(localPackageRoot) ? localPackageRoot : rootPackageRoot
        const installed = existsSync(resolve(installedRoot, 'package.json'))
          ? JSON.parse(readFileSync(resolve(realpathSync(installedRoot), 'package.json'), 'utf8'))
              .version
          : undefined
        if (
          typeof installed === 'string' &&
          installedVersionSatisfiesSpec(name, installed, String(spec))
        ) {
          return []
        }
        return [`${owner} / ${name}：声明 ${spec}，当前 ${installed ?? '未安装'}`]
      })
  })

  if (mismatches.length > 0) {
    throw new Error(
      `Platform 依赖没有同步，继续启动会运行旧组件：\n- ${mismatches.join('\n- ')}\n` +
        '请先执行 bun install，再重新启动 Desktop。'
    )
  }
}

function collectExportTargets(value, targets = []) {
  if (typeof value === 'string') {
    if (/^\.\/(?:dist|modules|lib)\//u.test(value) && !value.includes('*')) targets.push(value)
    return targets
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, targets)
    return targets
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, targets)
  }
  return targets
}

function linkedPackageExportsReady(entry) {
  try {
    const manifest = JSON.parse(readFileSync(resolve(entry.realRoot, 'package.json'), 'utf8'))
    const targets = [...new Set(collectExportTargets(manifest.exports))]
    return (
      targets.length > 0 && targets.every((target) => existsSync(resolve(entry.realRoot, target)))
    )
  } catch {
    return false
  }
}

/** 统一发行包还将内嵌 Script、Core 等子路径发布在 modules 下；两处产物共同构成快照。 */
function packageOutputDirectories(entry) {
  if (entry.name === '@velaros-ai/engineering') return ['lib', 'dist', 'bin']
  if (entry.name === '@velaros-ai/host-build') return ['lib']
  return existsSync(resolve(entry.realRoot, 'modules')) ? ['dist', 'modules'] : ['dist']
}

async function linkedPackageDistFingerprint(entry) {
  if (!linkedPackageExportsReady(entry)) return null

  const hash = createHash('sha256')
  hash.update(readFileSync(resolve(entry.realRoot, 'package.json')))
  hash.update('\0')
  const files = []
  const visit = async (directory) => {
    for (const child of (await readdir(directory, { withFileTypes: true })).sort((left, right) =>
      left.name.localeCompare(right.name)
    )) {
      const path = resolve(directory, child.name)
      if (child.isDirectory()) {
        await visit(path)
        continue
      }
      if (!child.isFile()) continue

      files.push(path)
    }
  }

  try {
    for (const output of packageOutputDirectories(entry))
      await visit(resolve(entry.realRoot, output))
    // 限量并发读取，避免 Windows 冷盘逐文件同步阻塞；按路径顺序合并，完成顺序不影响指纹。
    for (let index = 0; index < files.length; index += FingerprintReadBatchSize) {
      const batch = files.slice(index, index + FingerprintReadBatchSize)
      const contents = await Promise.all(batch.map((path) => readFile(path)))
      for (let offset = 0; offset < batch.length; offset++) {
        const bytes = contents[offset]
        hash.update(relative(entry.realRoot, batch[offset]))
        hash.update('\0')
        hash.update(bytes.length.toString())
        hash.update('\0')
        // 只由实际字节决定缓存身份；相同内容重新落盘不应清空整个预构建缓存。
        hash.update(bytes)
        hash.update('\0')
      }
    }
    return hash.digest('hex')
  } catch {
    return null
  }
}

/**
 * Renderer 依赖预构建缓存的版本指纹。
 *
 * 本地开发既可能用仓外 symlink，也可能把 Platform dist 复制覆盖进 node_modules。后者不是
 * linked package，旧逻辑完全看不到它，Vite 就会继续复用覆盖前的 optimized deps。这里对全部已
 * 安装 @velaros-ai 包取一个 manifest + dist 内容指纹，供启动链只在内容变化时清缓存。
 */
async function installedVelarosPackageDistFingerprint(desktopRoot) {
  const entries = listInstalledVelarosPackageRoots(desktopRoot)
  const hash = createHash('sha256')
  for (const entry of entries) {
    hash.update(entry.name)
    hash.update('\0')
    hash.update((await linkedPackageDistFingerprint(entry)) ?? 'missing-or-incomplete')
    hash.update('\0')
  }
  return hash.digest('hex')
}

function isLinkedPackageDistPath(path, entries) {
  return entries.some((entry) =>
    packageOutputDirectories(entry).some(
      (output) =>
        isPathInside(path, resolve(entry.logicalRoot, output)) ||
        isPathInside(path, resolve(entry.realRoot, output))
    )
  )
}

export {
  assertInstalledVelarosPackageVersions,
  isLinkedPackageDistPath,
  isPathInside,
  installedVelarosPackageDistFingerprint,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listInstalledVelarosPackageRoots,
  listLinkedVelarosPackageRoots,
  packageOutputDirectories,
}
