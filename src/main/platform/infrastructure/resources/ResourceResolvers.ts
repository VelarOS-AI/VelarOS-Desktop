import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { ModulePluginRuntimeSpec, WhisperRuntimeSpec } from '../../domain/types/ResourcesTypes'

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

/** 资源位置、目标平台和实时启停由宿主提供。 */
export interface WhisperRuntimeResolverOptions {
  readonly resourceRoots: () => readonly string[]
  readonly isDisabled: () => boolean
  readonly platform: string
  readonly arch: string
}

/** 本机转录资源定位，仅在 CLI 和默认模型同时存在时可用。 */
export interface WhisperRuntimeResolverApi {
  resolve(): Nullable<WhisperRuntimeSpec>
  resolveIgnoringDisabled(): Nullable<WhisperRuntimeSpec>
}

/** 解析按需安装的 whisper.cpp CLI 与默认多语言 small 模型。 */
export class WhisperRuntimeResolver implements WhisperRuntimeResolverApi {
  constructor(private readonly options: WhisperRuntimeResolverOptions) {}

  public resolve(): Nullable<WhisperRuntimeSpec> {
    if (this.options.isDisabled()) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<WhisperRuntimeSpec> {
    const packageName = `whisper-${this.options.platform}-${this.options.arch}`
    const executableName = this.options.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

    for (const root of this.options.resourceRoots()) {
      const candidates = [join(root, 'whisper', packageName), join(root, packageName)]
      for (const packageRoot of candidates) {
        const command = join(packageRoot, 'bin', executableName)
        const modelPath = join(packageRoot, 'models', 'ggml-small.bin')
        try {
          if (
            !statSync(command, { throwIfNoEntry: false })?.isFile() ||
            !statSync(modelPath, { throwIfNoEntry: false })?.isFile()
          )
            continue
          return {
            command,
            modelPath,
            packageRoot,
            version: readResourcePackageVersion(
              packageRoot,
              'WhisperRuntimeResolver',
              '读取 Whisper 插件版本失败'
            ),
          }
        } catch (error) {
          Log.tag('WhisperRuntimeResolver').debug('读取转录资源失败', { packageRoot, error })
        }
      }
    }

    return null
  }
}
