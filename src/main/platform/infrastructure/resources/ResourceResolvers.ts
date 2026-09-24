import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { ModulePluginRuntimeSpec } from '../../domain/types/ResourcesTypes'

/** 资源包版本读取由设施层负责；格式不符时使用资源默认版本。 */
function readResourcePackageVersion(packageRoot: string, owner: string, failure: string): string {
  try {
    const manifest = asRecord(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')))
    return readString(manifest, 'version') ?? '0.0.0'
  } catch (error) {
    Log.tag(owner).debug(failure, { packageRoot, error })
    return '0.0.0'
  }
}

/** 由启动层指定平台布局、当前资源目录和启停状态。 */
export interface ModulePluginResolverOptions {
  readonly directory: string
  readonly moduleRelativePath: string
  readonly commandRelativePath?: string
  readonly resourceRoots: () => readonly string[]
  readonly isDisabled: () => boolean
}

/** SDK 或原生库资源定位，查询不加载模块、不启动进程。 */
export interface ModulePluginResolverApi {
  resolve(): Nullable<ModulePluginRuntimeSpec>
  resolveIgnoringDisabled(): Nullable<ModulePluginRuntimeSpec>
}

export class ModulePluginResolver implements ModulePluginResolverApi {
  constructor(private readonly options: ModulePluginResolverOptions) {}

  public resolve(): Nullable<ModulePluginRuntimeSpec> {
    return this.options.isDisabled() ? null : this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<ModulePluginRuntimeSpec> {
    for (const root of this.options.resourceRoots()) {
      const packageRoot = join(root, this.options.directory)
      const moduleEntry = join(packageRoot, this.options.moduleRelativePath)
      const command = this.options.commandRelativePath
        ? join(packageRoot, this.options.commandRelativePath)
        : undefined
      try {
        if (
          !statSync(join(packageRoot, 'package.json'), { throwIfNoEntry: false })?.isFile() ||
          !statSync(moduleEntry, { throwIfNoEntry: false })?.isFile() ||
          (command && !statSync(command, { throwIfNoEntry: false })?.isFile())
        )
          continue
        return {
          packageRoot,
          moduleEntry,
          command,
          version: readResourcePackageVersion(
            packageRoot,
            'ModulePluginResolver',
            '读取资源版本失败'
          ),
        }
      } catch (error) {
        Log.tag('ModulePluginResolver').debug('读取资源入口失败', { packageRoot, error })
      }
    }
    return null
  }
}
