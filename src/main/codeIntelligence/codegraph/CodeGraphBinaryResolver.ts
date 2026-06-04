import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { asRecord, readString } from '@velaros/core/utils/unknownJsonRecord'

export interface CodeGraphLaunchSpec {
  command: string
  args: string[]
  env: Record<string, string>
  packageRoot: string
  version: string
}

const require = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)
const log = Log.tag('CodeGraphBinaryResolver')

/**
 * 从本仓库 node_modules 解析 CodeGraph 平台包，不经过顶层 shim 的运行期下载。
 */
class CodeGraphBinaryResolver {
  public resolve(): Nullable<CodeGraphLaunchSpec> {
    const platform = process.platform
    const arch = process.arch
    const packageName = `@colbymchenry/codegraph-${platform}-${arch}`

    let packageRoot: string
    try {
      packageRoot = join(require.resolve(`${packageName}/package.json`), '..')
    } catch (error) {
      log.debug('CodeGraph 平台包未解析', { packageName, error })
      return null
    }

    const version = this.readPackageVersion(packageRoot)
    const env = {
      ...process.env,
      CODEGRAPH_NO_DOWNLOAD: '1',
    } as Record<string, string>

    if (platform === 'win32') {
      const nodeExe = join(packageRoot, 'node.exe')
      const entry = join(packageRoot, 'lib', 'dist', 'bin', 'codegraph.js')
      if (!existsSync(nodeExe) || !existsSync(entry)) {
        return null
      }
      return {
        command: nodeExe,
        args: ['--liftoff-only', entry],
        env,
        packageRoot,
        version,
      }
    }

    const launcher = join(packageRoot, 'bin', 'codegraph')
    if (!existsSync(launcher)) {
      return null
    }

    return {
      command: launcher,
      args: [],
      env,
      packageRoot,
      version,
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

export const codeGraphBinaryResolver = new CodeGraphBinaryResolver()
