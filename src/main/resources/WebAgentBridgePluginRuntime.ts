import { registerProviderScriptManifests } from '@velaros/core/constants/chat'
import { AppError } from '@velaros/core/error'
import type { ChatProviderId } from '@velaros/core/types'
import { type ProviderScriptRegistry, providerScriptRegistry } from '@velaros/model-runtime'

import type { ConfigService } from '../config/Service'
import {
  readWebAgentBridgeProviderScript,
  webAgentBridgeArtifactStore,
  type WebAgentBridgeRuntimeSpec,
} from '../storage/resources/WebAgentBridgeArtifactStore'

interface WebAgentBridgePluginRuntimeOptions {
  config: Pick<ConfigService, 'refreshProviderScriptAvailability'>
  registry?: ProviderScriptRegistry
  artifactStore?: Pick<typeof webAgentBridgeArtifactStore, 'resolve'>
  onChanged?: () => void
}

export const WebAgentBridgeProviderId = 'web-remote' as ChatProviderId
export const WebAgentBridgeDefaultModel = 'chatgpt-web'

/** Registers the AI SDK webpage provider only while account authorization and plugin availability hold. */
export class WebAgentBridgePluginRuntime {
  readonly #config: Pick<ConfigService, 'refreshProviderScriptAvailability'>
  readonly #registry: ProviderScriptRegistry
  readonly #artifactStore: Pick<typeof webAgentBridgeArtifactStore, 'resolve'>
  readonly #onChanged: () => void
  #accessAllowed = false
  #activeFingerprint: Nullable<string> = null
  #transition: Promise<void> = Promise.resolve()

  constructor(options: WebAgentBridgePluginRuntimeOptions) {
    this.#config = options.config
    this.#registry = options.registry ?? providerScriptRegistry
    this.#artifactStore = options.artifactStore ?? webAgentBridgeArtifactStore
    this.#onChanged = options.onChanged ?? (() => undefined)
  }

  public setAccess(allowed: boolean): Promise<void> {
    this.#accessAllowed = allowed
    return this.synchronize()
  }

  public synchronize(): Promise<void> {
    const operation = this.#transition.then(() => this.#synchronizeNow())
    this.#transition = operation.catch(() => undefined)
    return operation
  }

  async #synchronizeNow(): Promise<void> {
    const spec = this.#artifactStore.resolve()
    if (!this.#accessAllowed || !spec) {
      this.#deactivate()
      return
    }
    const fingerprint = `${spec.version}:${spec.providerScriptPath}`
    if (fingerprint === this.#activeFingerprint) return

    this.#deactivate()
    await this.#activate(spec, fingerprint)
  }

  async #activate(spec: WebAgentBridgeRuntimeSpec, fingerprint: string): Promise<void> {
    const source = await readWebAgentBridgeProviderScript(spec)
    const providerId = this.#registry.registerSource({
      source,
      scriptPath: spec.providerScriptPath,
      configPath: spec.providerScriptPath,
    })
    if (providerId !== WebAgentBridgeProviderId) {
      this.#registry.unregisterProvider(providerId)
      throw new AppError('SECURITY', '网页 Agent 插件注册了意外的 provider。')
    }
    this.#activeFingerprint = fingerprint
    this.#publishRegistryChange()
  }

  #deactivate(): void {
    if (!this.#activeFingerprint && !this.#registry.supportsProvider(WebAgentBridgeProviderId))
      return
    this.#registry.unregisterProvider(WebAgentBridgeProviderId)
    this.#activeFingerprint = null
    this.#publishRegistryChange()
  }

  #publishRegistryChange(): void {
    registerProviderScriptManifests(this.#registry.listProviderManifests())
    this.#config.refreshProviderScriptAvailability()
    this.#onChanged()
  }
}
