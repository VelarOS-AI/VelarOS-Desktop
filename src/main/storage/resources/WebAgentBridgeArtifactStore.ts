import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { appResourceRuntime } from '@velaros/core/appResourceRuntime'

export interface WebAgentBridgeRuntimeSpec {
  packageRoot: string
  extensionRoot: string
  providerScriptPath: string
  version: string
}

/** 资源插件脚本属于受校验的存储读取，统一留在 storage 边界内。 */
export function readWebAgentBridgeProviderScript(
  spec: WebAgentBridgeRuntimeSpec
): Promise<string> {
  return readFile(spec.providerScriptPath, 'utf8')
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
        const providerScriptPath = join(packageRoot, 'provider-script.js')
        if (
          !existsSync(manifestPath) ||
          !existsSync(join(extensionRoot, 'manifest.json')) ||
          !existsSync(providerScriptPath)
        )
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
            providerScriptPath,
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
