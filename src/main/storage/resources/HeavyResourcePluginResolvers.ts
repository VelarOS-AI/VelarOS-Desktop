// 用途：从用户插件目录解析重型原生库、外部执行引擎与浏览器扩展资源。
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { Log, toNullable } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { AppResourcePluginId } from '@velaros/ipc'

import { appResourceRuntime } from '../../resources/AppResourceRuntime'

interface ModulePluginRuntimeSpec {
  packageRoot: string
  moduleEntry: string
  version: string
}

interface ChatGptPluginRuntimeSpec {
  packageRoot: string
  extensionRoot: string
  version: string
}

function readElectronResourcesPath(): Nullable<string> {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resourcesPath?.trim() ? resourcesPath : null
}

function defaultResourceRoots(): string[] {
  const roots = new Set<string>(appResourceRuntime.extraResourceRoots())
  const resourcesPath = readElectronResourcesPath()
  if (resourcesPath) {
    roots.add(resourcesPath)
    roots.add(join(resourcesPath, 'app.asar.unpacked'))
  }
  roots.add(resolve(process.cwd(), 'build', 'electron', 'resources'))
  return [...roots]
}

function readVersion(packageRoot: string): string {
  try {
    const manifest = asRecord(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')))
    return readString(manifest, 'version') ?? '0.0.0'
  } catch (error) {
    Log.tag('HeavyResourcePluginResolver').debug('读取重型插件版本失败', {
      packageRoot,
      error,
    })
    return '0.0.0'
  }
}

class ModulePluginResolver {
  private readonly configuredRoots: Nullable<readonly string[]>

  public constructor(
    private readonly id: Extract<AppResourcePluginId, 'lancedb' | 'claude-agent'>,
    private readonly directory: string,
    private readonly moduleRelativePath: string,
    roots?: readonly string[]
  ) {
    this.configuredRoots = toNullable(roots)
  }

  public resolve(): Nullable<ModulePluginRuntimeSpec> {
    if (appResourceRuntime.isDisabled(this.id)) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<ModulePluginRuntimeSpec> {
    for (const root of this.configuredRoots ?? defaultResourceRoots()) {
      const packageRoot = join(root, this.directory)
      const moduleEntry = join(packageRoot, this.moduleRelativePath)
      if (!existsSync(join(packageRoot, 'package.json')) || !existsSync(moduleEntry)) continue
      return { packageRoot, moduleEntry, version: readVersion(packageRoot) }
    }
    return null
  }
}

class ChatGptPluginResolver {
  private readonly configuredRoots: Nullable<readonly string[]>

  public constructor(
    roots?: readonly string[],
    private readonly rootsArePackageRoots = false
  ) {
    this.configuredRoots = toNullable(roots)
  }

  public resolve(): Nullable<ChatGptPluginRuntimeSpec> {
    if (appResourceRuntime.isDisabled('chatgpt')) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<ChatGptPluginRuntimeSpec> {
    for (const root of this.configuredRoots ?? defaultResourceRoots()) {
      const packageRoot = this.rootsArePackageRoots ? root : join(root, 'chatgpt')
      const extensionRoot = join(packageRoot, 'extension')
      try {
        const packageManifest = asRecord(
          JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
        )
        const extensionManifest = asRecord(
          JSON.parse(readFileSync(join(extensionRoot, 'manifest.json'), 'utf8'))
        )
        const version = readString(packageManifest, 'version')
        if (
          readString(packageManifest, 'name') !== '@velaros/plugin-chatgpt' ||
          !version ||
          extensionManifest?.manifest_version !== 3 ||
          readString(extensionManifest, 'version') !== version
        ) {
          continue
        }
        return { packageRoot, extensionRoot, version }
      } catch (error) {
        if (existsSync(packageRoot)) {
          Log.tag('ChatGptPluginResolver').debug('ChatGPT 插件清单不可读', {
            packageRoot,
            error,
          })
        }
        continue
      }
    }
    return null
  }
}

export const lanceDbPluginResolver = new ModulePluginResolver(
  'lancedb',
  'lancedb',
  'node_modules/@lancedb/lancedb/dist/index.js'
)
export const claudeAgentPluginResolver = new ModulePluginResolver(
  'claude-agent',
  'claude-agent',
  'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'
)
export const chatGptPluginResolver = new ChatGptPluginResolver()

export {
  ChatGptPluginResolver,
  ModulePluginResolver,
  type ChatGptPluginRuntimeSpec,
  type ModulePluginRuntimeSpec,
}
