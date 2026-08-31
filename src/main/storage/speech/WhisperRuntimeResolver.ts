import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { Log, toNullable } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import { appResourceRuntime } from '../../resources/AppResourceRuntime'

const PluginId = 'whisper'
const ToolDirName = 'whisper'
const ModelFileName = 'ggml-small.bin'

export interface WhisperRuntimeSpec {
  command: string
  modelPath: string
  packageRoot: string
  version: string
}

interface WhisperRuntimeResolverOptions {
  resourceRoots?: string[]
  platform?: NodeJS.Platform
  arch?: string
}

function readElectronResourcesPath(): Nullable<string> {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resourcesPath?.trim() ? resourcesPath : null
}

function buildDefaultResourceRoots(): string[] {
  const roots = new Set<string>(appResourceRuntime.extraResourceRoots())
  const resourcesPath = readElectronResourcesPath()
  if (resourcesPath) {
    roots.add(resourcesPath)
    roots.add(join(resourcesPath, 'app.asar.unpacked'))
  }
  roots.add(resolve(process.cwd(), 'build', 'electron', 'resources'))
  return [...roots]
}

/** 解析按需安装的 whisper.cpp CLI 与默认多语言 small 模型。 */
class WhisperRuntimeResolver {
  private readonly configuredResourceRoots: Nullable<string[]>
  private readonly platform: NodeJS.Platform
  private readonly arch: string

  constructor(options: WhisperRuntimeResolverOptions = {}) {
    this.configuredResourceRoots = toNullable(options.resourceRoots)
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
  }

  public resolve(): Nullable<WhisperRuntimeSpec> {
    if (appResourceRuntime.isDisabled(PluginId)) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<WhisperRuntimeSpec> {
    const packageName = `whisper-${this.platform}-${this.arch}`
    const executableName = this.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

    for (const root of this.effectiveResourceRoots()) {
      const candidates = [join(root, ToolDirName, packageName), join(root, packageName)]
      for (const packageRoot of candidates) {
        const command = join(packageRoot, 'bin', executableName)
        const modelPath = join(packageRoot, 'models', ModelFileName)
        if (!existsSync(command) || !existsSync(modelPath)) continue

        return {
          command,
          modelPath,
          packageRoot,
          version: this.readPackageVersion(packageRoot),
        }
      }
    }

    return null
  }

  private effectiveResourceRoots(): string[] {
    return this.configuredResourceRoots ?? buildDefaultResourceRoots()
  }

  private readPackageVersion(packageRoot: string): string {
    try {
      const manifest = asRecord(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')))
      return readString(manifest, 'version') ?? '0.0.0'
    } catch (error) {
      Log.tag('WhisperRuntimeResolver').debug('读取 Whisper 插件版本失败', {
        packageRoot,
        error,
      })
      return '0.0.0'
    }
  }
}

export { WhisperRuntimeResolver }
export const whisperRuntimeResolver = new WhisperRuntimeResolver()
