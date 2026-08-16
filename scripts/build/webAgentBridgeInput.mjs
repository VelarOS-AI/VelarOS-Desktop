// 用途：统一解析网页 Agent 扩展的显式源码或正式制品输入，禁止隐式读取相邻仓库。
import { isAbsolute, resolve } from 'node:path'

const ArtifactEnvironmentName = 'VELAROS_WEB_AGENT_BRIDGE_ARTIFACT'
const HotReloadEnvironmentName = 'VELAROS_WEB_AGENT_BRIDGE_HOT_RELOAD'
const SourceEnvironmentName = 'VELAROS_WEB_AGENT_BRIDGE_SOURCE'
const EnabledValues = new Set(['1', 'true'])
const DisabledValues = new Set(['0', 'false'])

export class WebAgentBridgeInput {
  constructor({ repositoryRoot, environment = process.env }) {
    this.repositoryRoot = repositoryRoot
    this.artifact = this.resolveConfiguredPath(
      environment[ArtifactEnvironmentName]
    )
    this.source = this.resolveConfiguredPath(environment[SourceEnvironmentName])
    this.hotReloadSetting = environment[HotReloadEnvironmentName]
      ?.trim()
      .toLowerCase()
  }

  requireResourceInput() {
    const configured = this.configuredResourceInput()
    if (configured) return configured

    throw new Error(
      `Configure ${ArtifactEnvironmentName} with a released VelarOS-Extension zip. ` +
        `For explicit local integration only, configure ${SourceEnvironmentName} with an Extension checkout.`
    )
  }

  configuredResourceInput() {
    if (this.artifact && this.source) {
      throw new Error(
        `${ArtifactEnvironmentName} and ${SourceEnvironmentName} cannot be configured together.`
      )
    }
    if (this.artifact) return { kind: 'artifact', path: this.artifact }
    if (this.source) return { kind: 'source', path: this.source }
    return null
  }

  hotReloadRequested() {
    if (DisabledValues.has(this.hotReloadSetting)) return false
    if (EnabledValues.has(this.hotReloadSetting)) return true
    if (this.hotReloadSetting) {
      throw new Error(
        `${HotReloadEnvironmentName} must be one of: true, false, 1, 0.`
      )
    }
    return Boolean(this.source)
  }

  requireHotReloadSource() {
    if (!this.source) {
      throw new Error(
        `${SourceEnvironmentName} must point to an Extension checkout when hot reload is enabled.`
      )
    }
    return this.source
  }

  resolveConfiguredPath(value) {
    const configuredPath = value?.trim()
    if (!configuredPath) return null
    return isAbsolute(configuredPath)
      ? resolve(configuredPath)
      : resolve(this.repositoryRoot, configuredPath)
  }
}
