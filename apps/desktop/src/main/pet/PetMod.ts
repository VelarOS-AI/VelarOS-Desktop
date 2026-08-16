import { PetModId, PetModVersion } from '@shared/pet/PetMod'

const PetAgentModManifest = Object.freeze({
  id: PetModId,
  version: PetModVersion,
  publisher: 'VelarOS',
  displayName: '桌面宠物',
  description: '可选的桌面陪伴、实时语音与 VelarOS 操作入口。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  requiredAxes: [],
  contributes: {},
})

interface PetBundledModDefinition {
  readonly id: typeof PetModId
  readonly specifier: string
  readonly defaultEnabled: false
  readonly manifest: typeof PetAgentModManifest
  readonly bindings: Readonly<Record<string, never>>
}

/**
 * 桌宠只借 Mod Loader 持有身份、启停和生命周期；Electron 窗口与音频实现仍由 Desktop 壳持有，
 * 不作为可执行绑定塞进社区可安装 pack。
 */
export function createPetBundledModDefinition(): PetBundledModDefinition {
  return Object.freeze({
    id: PetModId,
    specifier: `bundled:${PetModId}`,
    defaultEnabled: false,
    manifest: PetAgentModManifest,
    bindings: Object.freeze({}),
  })
}
