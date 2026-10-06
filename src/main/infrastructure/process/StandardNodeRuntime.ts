import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { isPlainObject, isString } from '@velaros-ai/core'

import { userFacingError } from '../../../shared/errors/UserFacingError'

/** 标准 Node 二进制包由实际平台和架构确定。 */
function standardNodePackageName(): string {
  const platform = process.platform === 'win32' ? 'win' : process.platform
  return platform === 'darwin' && process.arch === 'arm64'
    ? 'node-bin-darwin-arm64'
    : `node-${platform}-${process.arch}`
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
export function resolveStandardNodeVersion(): string {
  const require = createRequire(import.meta.url)
  const manifest: unknown = require(`${standardNodePackageName()}/package.json`)
  if (!isPlainObject(manifest) || !isString(manifest.version))
    throw userFacingError('UNAVAILABLE', '标准 Node 包缺少版本信息', {
      key: 'errors.skills.runtimeIncomplete',
    })
  return manifest.version
}

/** npm 来自经过核验的运行资源，复用产品自带 Node。 */
export function resolveStandardNpmCli(directory?: string): string {
  if (directory) return join(directory, 'node_modules/npm/bin/npm-cli.js')
  const require = createRequire(import.meta.url)
  return join(dirname(require.resolve('npm/package.json')), 'bin', 'npm-cli.js').replace(
    /app\.asar([\\/])/u,
    'app.asar.unpacked$1'
  )
}
