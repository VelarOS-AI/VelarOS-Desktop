import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { isArray, isNonBlankString, Log } from '@velaros-ai/core'
import { appResourceRuntime } from '@velaros-ai/core/appResourceRuntime'

export interface WebAgentBridgeRuntimeSpec {
  packageRoot: string
  extensionRoot: string
  version: string
}

class WebAgentBridgeArtifactStore {
  public resolve(): Nullable<WebAgentBridgeRuntimeSpec> {
    if (appResourceRuntime.isDisabled('web-agent-bridge')) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<WebAgentBridgeRuntimeSpec> {
    const roots = [
      ...appResourceRuntime.extraResourceRoots(),
      resolve(process.cwd(), 'out', 'resources'),
    ]
    for (const root of roots) {
      const toolRoot = join(root, 'web-agent-bridge')
      const candidates = [
        join(toolRoot, '@velaros-internal', 'web-agent-bridge-runtime'),
        join(toolRoot, 'runtime'),
        toolRoot,
      ]
      for (const packageRoot of candidates) {
        const manifestPath = join(packageRoot, 'package.json')
        const extensionRoot = join(packageRoot, 'extension')
        if (!existsSync(manifestPath) || !existsSync(join(extensionRoot, 'manifest.json')))
          continue
        try {
          const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
            version?: unknown
            velaros?: {
              pluginId?: unknown
              audience?: unknown
              extensionManifest?: unknown
              protocolVersion?: unknown
              providers?: unknown
              requiredAccountFeature?: unknown
            }
          }
          const extensionManifest = JSON.parse(
            readFileSync(join(extensionRoot, 'manifest.json'), 'utf8')
          ) as { manifest_version?: unknown; version?: unknown }
          if (
            !isNonBlankString(manifest.version) ||
            manifest.velaros?.pluginId !== 'web-agent-bridge' ||
            manifest.velaros?.audience !== 'authorized' ||
            manifest.velaros?.extensionManifest !== 'extension/manifest.json' ||
            manifest.velaros?.protocolVersion !== 1 ||
            !isArray(manifest.velaros?.providers) ||
            !manifest.velaros.providers.includes('chatgpt') ||
            manifest.velaros?.requiredAccountFeature !== 'webAgentBridge' ||
            extensionManifest.manifest_version !== 3 ||
            extensionManifest.version !== manifest.version
          )
            continue
          return {
            packageRoot,
            extensionRoot,
            version: manifest.version.trim(),
          }
        } catch (error) {
          Log.tag('WebAgentBridgeArtifactStore').debug('网页 Agent 插件清单不可读', {
            manifestPath,
            error,
          })
        }
      }
    }
    return null
  }
}

export const webAgentBridgeArtifactStore = new WebAgentBridgeArtifactStore()
