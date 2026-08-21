export { requireMemoryBackendVerb } from './BackendVerbs'
export { MemoryModMainContribution } from './contribution'
export { resolveDesktopMemoryHostScope, resolveDesktopMemoryScope } from './DesktopMemoryScope'
export { embeddingChatProviderContext } from './EmbeddingChatProviderContext'
export { createDesktopMemoryFilesScopeRoots } from './FilesScopeRoots'
export { createDesktopMemoryHostIdleSignal } from './HostIdleSignal'
export { hasLegacyMemoryTreeData } from './LegacyTreeDataProbe'
export { createMemoryRuntime } from './Runtime'
export { SessionMemoryCaptureStore } from './storage/SessionMemoryCaptureStore'
export {
  createDesktopMemoryStoreRegistry,
  createResolvedMemoryStorePort,
} from './StoreRegistry'
export { createDesktopMemoryVectorBackend } from './VectorIndexBackend'
