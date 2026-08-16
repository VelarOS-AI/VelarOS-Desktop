import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { isArray, isNonBlankString, Log } from '@velaros-ai/core'

import {
  WebAgentBridgeModId,
  WebAgentBridgeModVersion,
} from '../../external-agent/WebAgentBridgeMod'

interface WebAgentBridgeModRuntimeSpec {
  packageRoot: string
  extensionRoot: string
  version: string
}

function defaultRoots(): string[] {
  const packagedResourcesPath = process.resourcesPath?.trim()
  return [
    ...(packagedResourcesPath
      ? [join(packagedResourcesPath, 'mods', WebAgentBridgeModId)]
      : []),
    resolve(process.cwd(), 'out', 'mods', WebAgentBridgeModId),
  ]
}

/** 只解析随包 Mod 产物；不再扫描 plugin-resources 或接受 Cloud 下载的旧插件目录。 */
export class WebAgentBridgeModArtifactStore {
  public constructor(private readonly roots: () => readonly string[] = defaultRoots) {}

  public resolve(): Nullable<WebAgentBridgeModRuntimeSpec> {
    for (const packageRoot of this.roots()) {
      const manifestPath = join(packageRoot, 'velaros.mod.json')
      const extensionRoot = join(packageRoot, 'extension')
      const extensionManifestPath = join(extensionRoot, 'manifest.json')
      if (!existsSync(manifestPath) || !existsSync(extensionManifestPath)) continue
      try {
        const envelope = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
          module?: { id?: unknown; version?: unknown; provides?: unknown }
          agent?: { id?: unknown; version?: unknown; trust?: unknown }
        }
        const extensionManifest = JSON.parse(readFileSync(extensionManifestPath, 'utf8')) as {
          manifest_version?: unknown
          version?: unknown
        }
        if (
          envelope.module?.id !== WebAgentBridgeModId ||
          envelope.module.version !== WebAgentBridgeModVersion ||
          !isArray(envelope.module.provides) ||
          !envelope.module.provides.includes(WebAgentBridgeModId) ||
          envelope.agent?.id !== WebAgentBridgeModId ||
          envelope.agent.version !== WebAgentBridgeModVersion ||
          envelope.agent.trust !== 'bundled-official' ||
          extensionManifest.manifest_version !== 3 ||
          extensionManifest.version !== WebAgentBridgeModVersion ||
          !isNonBlankString(extensionManifest.version)
        )
          continue
        return { packageRoot, extensionRoot, version: WebAgentBridgeModVersion }
      } catch (error) {
        Log.tag('WebAgentBridgeModArtifactStore').debug('网页 Agent 桥 Mod 清单不可读', {
          manifestPath,
          error,
        })
      }
    }
    return null
  }
}

export const webAgentBridgeModArtifactStore = new WebAgentBridgeModArtifactStore()
