import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

import { Log } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { AppResourceRuntimeRegistryApi } from './AppResourceRuntimeRegistry'

interface CodeGraphLaunchSpec {
  command: string
  args: string[]
  env: Record<string, string>
  packageRoot: string
  version: string
}

interface CodeGraphBinaryResolverOptions {
  /** 资源目录与启停状态；未提供时只查默认资源根，不看停用开关。 */
  resources?: Pick<AppResourceRuntimeRegistryApi, 'isDisabled' | 'extraResourceRoots'>
  packageResolver?: (specifier: string) => Nullable<string>
  resourceRoots?: string[]
}

const require = createRequire(import.meta.url)
const log = Log.tag('CodeGraphBinaryResolver')

function defaultPackageResolver(specifier: string): Nullable<string> {
  try {
    return require.resolve(specifier)
  } catch {
    // arch-guard:silent-catch-ok require.resolve 未命中即包不存在，null 是探测结果
    return null
  }
}

function readElectronResourcesPath(): Nullable<string> {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resourcesPath?.trim() ? resourcesPath : null
}

function buildDefaultResourceRoots(): string[] {
  const roots = new Set<string>()
  const resourcesPath = readElectronResourcesPath()
  if (resourcesPath) {
    roots.add(resourcesPath)
    roots.add(join(resourcesPath, 'app.asar.unpacked'))
  }
  roots.add(resolve(process.cwd(), 'build', 'electron', 'resources'))
  return [...roots]
}

/**
 * 从本仓库 node_modules 解析 CodeGraph 平台包，不经过顶层 shim 的运行期下载。
 */
class CodeGraphBinaryResolver {
  private readonly packageResolver: (specifier: string) => Nullable<string>
  private readonly configuredResourceRoots: Nullable<string[]>

  constructor(private readonly options: CodeGraphBinaryResolverOptions = {}) {
    this.packageResolver = options.packageResolver ?? defaultPackageResolver
    this.configuredResourceRoots = options.resourceRoots ?? null
  }

  public resolve(): Nullable<CodeGraphLaunchSpec> {
    if (this.options.resources?.isDisabled('codegraph')) return null
    return this.resolveIgnoringDisabled()
  }

  /** 忽略用户停用开关，仅回答「物理上是否已安装」。 */
  public resolveIgnoringDisabled(): Nullable<CodeGraphLaunchSpec> {
    const platform = process.platform
    const arch = process.arch
    const packageName = `@colbymchenry/codegraph-${platform}-${arch}`

    const packageRoot = this.resolvePlatformPackageRoot(packageName)
    if (!packageRoot) return null

    const version = this.readPackageVersion(packageRoot)
    const env = {
      ...process.env,
      CODEGRAPH_NO_DOWNLOAD: '1',
    } as Record<string, string>

    if (platform === 'win32') {
      const nodeExe = join(packageRoot, 'node.exe')
      const entry = join(packageRoot, 'lib', 'dist', 'bin', 'codegraph.js')
      if (!existsSync(nodeExe) || !existsSync(entry)) return null
      return {
        command: nodeExe,
        args: ['--liftoff-only', entry],
        env,
        packageRoot,
        version,
      }
    }

    const launcher = join(packageRoot, 'bin', 'codegraph')
    if (!existsSync(launcher)) return null

    return {
      command: launcher,
      args: [],
      env,
      packageRoot,
      version,
    }
  }

  private resolvePlatformPackageRoot(packageName: string): Nullable<string> {
    // 组织级共享安装优先；node_modules 仅作为源码开发回退，避免产品各自形成运行副本。
    const resourcePackageRoot = this.resolveBundledPackageRoot(packageName)
    if (resourcePackageRoot) return resourcePackageRoot

    const packageJsonPath = this.packageResolver(`${packageName}/package.json`)
    if (packageJsonPath) return join(packageJsonPath, '..')

    const hostPackageJsonPath = this.packageResolver('@colbymchenry/codegraph/package.json')
    if (!hostPackageJsonPath) return null

    const hostRequire = createRequire(hostPackageJsonPath)
    const nestedPackageJsonPath = this.resolvePackageJson(packageName, hostRequire)
    if (nestedPackageJsonPath) return join(nestedPackageJsonPath, '..')

    return null
  }

  private effectiveResourceRoots(): string[] {
    if (this.configuredResourceRoots) return this.configuredResourceRoots
    return [...(this.options.resources?.extraResourceRoots() ?? []), ...buildDefaultResourceRoots()]
  }

  private resolveBundledPackageRoot(packageName: string): Nullable<string> {
    for (const root of this.effectiveResourceRoots()) {
      const candidates = [join(root, 'codegraph', packageName), join(root, packageName)]
      const packageRoot = candidates.find((candidate) =>
        existsSync(join(candidate, 'package.json'))
      )
      if (packageRoot) return packageRoot
    }

    return null
  }

  private resolvePackageJson(
    packageName: string,
    resolver: Pick<NodeRequire, 'resolve'>
  ): Nullable<string> {
    try {
      return resolver.resolve(`${packageName}/package.json`)
    } catch {
      // arch-guard:silent-catch-ok resolver 未命中即包不存在，null 是探测结果
      return null
    }
  }

  private readPackageVersion(packageRoot: string): string {
    try {
      const pkg = require(join(packageRoot, 'package.json')) as Record<string, unknown>
      return readString(asRecord(pkg), 'version') ?? '0.0.0'
    } catch (error) {
      log.debug('读取 CodeGraph package.json 版本失败', { packageRoot, error })
      return '0.0.0'
    }
  }
}

export { CodeGraphBinaryResolver }
