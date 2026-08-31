// 用途：把资源插件的 npm 运行时闭包复制到独立产物，不让它们进入 Desktop 默认依赖图。
import { cp, mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

function packageTarget(root, packageName) {
  return join(root, 'node_modules', ...packageName.split('/'))
}

async function resolvePackageManifestPath(packageName, resolver) {
  try {
    return resolver.resolve(`${packageName}/package.json`)
  } catch {
    // 部分 ESM 包通过 exports 隐藏 package.json；从公开入口向上寻找同名 manifest。
  }
  let current = dirname(resolver.resolve(packageName))
  while (true) {
    const manifestPath = join(current, 'package.json')
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      if (manifest.name === packageName) return manifestPath
    } catch {
      // 继续向上查找包根。
    }
    const parent = dirname(current)
    if (parent === current) throw new Error(`无法解析 npm 包 manifest：${packageName}`)
    current = parent
  }
}

async function copyPackageClosure(options) {
  const { outputRoot, packageNames, resolver, skipOptional = true } = options
  const copied = new Set()

  const copyOne = async (packageName, activeResolver) => {
    if (copied.has(packageName)) return
    const manifestPath = await resolvePackageManifestPath(packageName, activeResolver)
    const packageRoot = dirname(manifestPath)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    copied.add(packageName)
    await mkdir(dirname(packageTarget(outputRoot, packageName)), { recursive: true })
    await cp(packageRoot, packageTarget(outputRoot, packageName), {
      recursive: true,
      verbatimSymlinks: true,
    })

    const packageResolver = createRequire(manifestPath)
    const dependencies = Object.keys(manifest.dependencies ?? {}).filter(
      (dependency) => !dependency.startsWith('@types/')
    )
    if (!skipOptional) dependencies.push(...Object.keys(manifest.optionalDependencies ?? {}))
    for (const dependency of dependencies) await copyOne(dependency, packageResolver)
  }

  for (const packageName of packageNames) await copyOne(packageName, resolver)
  return copied
}

export { copyPackageClosure, resolvePackageManifestPath }
