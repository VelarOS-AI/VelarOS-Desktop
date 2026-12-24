import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { isPlainObject, isString, Log } from '@velaros-ai/velaros/core'

import { userFacingError } from '../../shared/UserFacingError'

import {
  hasRuntimeSeed,
  readPackagedElectronNode,
  prepareRuntimeSeed,
  readRuntimeSeed,
  retireLegacyRuntimeExecutable,
  standardNodePackageName,
  type RuntimeSeed,
} from './storage/RuntimeSeed'

export interface StandardNodeRuntime {
  readonly executable: string
  readonly version: string
  readonly packagesDirectory?: string
  readonly npmCli: string
  readonly ready: boolean
  readonly usesEmbeddedNode?: boolean
  canReuse(id: string): Promise<boolean>
}

function installedNode(directory: string, seed: RuntimeSeed): StandardNodeRuntime {
  return {
    executable: join(directory, seed.node.path),
    version: seed.node.version,
    npmCli: join(directory, seed.npm.path),
    packagesDirectory: join(directory, seed.packages.path),
    ready: true,
    canReuse: (id) => (id === seed.id ? hasRuntimeSeed(directory, seed) : Promise.resolve(false)),
  }
}

/** 从随产品锁定的依赖解析真实 Node，发行版使用 ASAR 外的原生可执行文件。 */
export function resolveStandardNodeExecutable(): string {
  const require = createRequire(import.meta.url)
  const name = standardNodePackageName()
  const executable = process.platform === 'win32' ? 'node.exe' : 'node'
  return require
    .resolve(`${name}/bin/${executable}`)
    .replace(/app\.asar([\\/])/u, 'app.asar.unpacked$1')
}

/** 从实际分发包读取版本，避免使用 Electron 自带 Node 的版本。 */
function resolveStandardNodeVersion(): string {
  const require = createRequire(import.meta.url)
  const manifest: unknown = require(`${standardNodePackageName()}/package.json`)
  if (!isPlainObject(manifest) || !isString(manifest.version))
    throw userFacingError('UNAVAILABLE', '标准 Node 包缺少版本信息', {
      key: 'errors.skills.runtimeIncomplete',
    })
  return manifest.version
}

/** npm 来自经过核验的运行资源，复用产品自带 Node。 */
function resolveStandardNpmCli(directory?: string): string {
  if (directory) return join(directory, 'node_modules/npm/bin/npm-cli.js')
  const require = createRequire(import.meta.url)
  return join(dirname(require.resolve('npm/package.json')), 'bin', 'npm-cli.js').replace(
    /app\.asar([\\/])/u,
    'app.asar.unpacked$1'
  )
}

/** 取数目录锁后准备一次；完整介质可修复同代次，核心包缺失组件时保留更新服务。 */
export async function openStandardNodeRuntime(
  resources: LooseOptional<string>,
  dataRoot: string
): Promise<StandardNodeRuntime> {
  if (!resources)
    return {
      executable: resolveStandardNodeExecutable(),
      version: resolveStandardNodeVersion(),
      npmCli: resolveStandardNpmCli(),
      ready: true,
      canReuse: async () => false,
    }
  const log = Log.tag('StandardNodeRuntime')
  try {
    const seed = await readRuntimeSeed(resources)
    const legacy = join(dataRoot, 'runtime-seeds', seed.id)
    const embedded = await readPackagedElectronNode(resources)
    if (embedded) {
      const directory = join(dataRoot, 'electron-runtime-seeds', seed.id)
      if (await prepareRuntimeSeed(resources, directory, seed, true, legacy)) {
        await retireLegacyRuntimeExecutable(legacy, seed).catch((error: unknown) => {
          log.caught('Cannot retire the previous standalone Node', error)
        })
        return {
          ...embedded,
          npmCli: join(directory, seed.npm.path),
          packagesDirectory: join(directory, seed.packages.path),
          ready: true,
          usesEmbeddedNode: true,
          canReuse: (id) =>
            id === seed.id ? hasRuntimeSeed(directory, seed, true) : Promise.resolve(false),
        }
      }
    } else if (await prepareRuntimeSeed(resources, legacy, seed)) return installedNode(legacy, seed)
    log.warn('Persistent runtime seed missing; a complete update is required', { seed: seed.id })
  } catch (error) {
    log.caught('Cannot prepare standard Node; keep full update recovery available', error)
  }
  // 损坏的用户目录绝不能传给会话执行。此保留路径位于应用介质内，正常运行时不含可执行文件。
  const unavailable = join(resources, 'runtime-unavailable')
  return {
    executable: join(unavailable, 'node'),
    version: '0.0.0',
    npmCli: resolveStandardNpmCli(unavailable),
    packagesDirectory: unavailable,
    ready: false,
    canReuse: async () => false,
  }
}
