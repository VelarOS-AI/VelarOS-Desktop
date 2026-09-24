import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import type { ChatGptPluginRuntimeSpec } from '../../domain/types/ResourcesTypes'

/** 插件根和启停来源由宿主提供，每次查询都读取当前值。 */
export interface ChatGptPluginResolverOptions {
  readonly resourceRoots: () => readonly string[]
  readonly isDisabled: () => boolean
}

/** 定位版本匹配的 ChatGPT MV3 扩展。 */
export interface ChatGptPluginResolverApi {
  resolve(): Nullable<ChatGptPluginRuntimeSpec>
  resolveIgnoringDisabled(): Nullable<ChatGptPluginRuntimeSpec>
}

export class ChatGptPluginResolver implements ChatGptPluginResolverApi {
  constructor(private readonly options: ChatGptPluginResolverOptions) {}

  public resolve(): Nullable<ChatGptPluginRuntimeSpec> {
    if (this.options.isDisabled()) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<ChatGptPluginRuntimeSpec> {
    for (const root of this.options.resourceRoots()) {
      const packageRoot = join(root, 'chatgpt')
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
