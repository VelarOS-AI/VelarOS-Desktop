import { createRequire } from 'node:module'

/** 从随产品锁定的依赖解析真实 Node，发行版使用 ASAR 外的原生可执行文件。 */
export function resolveStandardNodeExecutable(): string {
  const require = createRequire(import.meta.url)
  const platform = process.platform === 'win32' ? 'win' : process.platform
  const name =
    platform === 'darwin' && process.arch === 'arm64'
      ? 'node-bin-darwin-arm64'
      : `node-${platform}-${process.arch}`
  const executable = process.platform === 'win32' ? 'node.exe' : 'node'
  return require
    .resolve(`${name}/bin/${executable}`)
    .replace(/app\.asar([\\/])/u, 'app.asar.unpacked$1')
}
