// 项目检查共用的路径坐标（绝对路径，根目录由 ARCH_GUARD_ROOT 或向上查找确定）。
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findProjectRoot } from './architectureFileUtils.mjs'

const ROOT_DIR = findProjectRoot(dirname(fileURLToPath(import.meta.url)))
const PACKAGES_DIR = resolve(ROOT_DIR, 'packages')
const PACKAGE_JSON_PATH = resolve(ROOT_DIR, 'package.json')
const ELECTRON_VITE_CONFIG_FILE = resolve(ROOT_DIR, 'electron.vite.config.ts')

const IPC_SOURCE_DIR = resolve(PACKAGES_DIR, 'ipc/src')
const IPC_CHANNEL_FILE = resolve(IPC_SOURCE_DIR, 'channels.ts')
const IPC_CONTRACTS_FILE = resolve(IPC_SOURCE_DIR, 'contracts.ts')
const RENDERER_IPC_CONTRACT_FILE = resolve(IPC_SOURCE_DIR, 'rendererIpcContract.ts')

const MAIN_SOURCE_DIR = resolve(ROOT_DIR, 'src/main')
const MAIN_IPC_DIR = resolve(MAIN_SOURCE_DIR, 'adapters/ipc')
const MAIN_IPC_BASE_FILE = resolve(MAIN_IPC_DIR, 'IpcEndpoint.ts')
const MAIN_TYPED_IPC_FILE = resolve(MAIN_IPC_DIR, 'IpcTransport.ts')

const PRELOAD_API_FILE = resolve(ROOT_DIR, 'src/preload/index.ts')
const PRELOAD_BRIDGE_FILE = resolve(ROOT_DIR, 'src/preload/IpcBridge.ts')
const PRELOAD_TYPES_FILE = resolve(ROOT_DIR, 'src/preload/index.d.ts')

const SHARED_ALIAS_DIR = resolve(ROOT_DIR, 'src/shared')
const RENDERER_ALIAS_DIR = resolve(ROOT_DIR, 'src/renderer/src')
const RENDERER_IPC_DIR = resolve(RENDERER_ALIAS_DIR, 'ipc')
const RENDERER_IPC_FILE = resolve(RENDERER_IPC_DIR, 'index.ts')
const RENDERER_APP_FILE = resolve(RENDERER_ALIAS_DIR, 'App.tsx')
const RENDERER_PAGES_CONFIG_FILE = resolve(RENDERER_ALIAS_DIR, 'config/pages.config/index.ts')
const RENDERER_PAGES_DIR = resolve(RENDERER_ALIAS_DIR, 'pages')
const RENDERER_CHAT_PAGE_FILE = resolve(RENDERER_PAGES_DIR, 'ChatPage.tsx')
const RENDERER_PAGE_DEFINITIONS_FILE = resolve(RENDERER_PAGES_DIR, 'registry/pageDefinitions.tsx')
const RENDERER_PAGE_REGISTRY_FILE = resolve(RENDERER_PAGES_DIR, 'registry/pageRegistry.tsx')
const RENDERER_PAGE_TYPES_FILE = resolve(RENDERER_PAGES_DIR, 'registry/pageTypes.ts')
const RENDERER_SIDEBAR_FILE = resolve(RENDERER_ALIAS_DIR, 'components/shell/Sidebar.tsx')
const RENDERER_SIDEBAR_NAVIGATION_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/shell/sidebar/SidebarNavigation.tsx'
)

const RENDERER_BUSINESS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/business')
const RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS = [
  resolve(RENDERER_ALIAS_DIR, 'components/chat'),
  resolve(RENDERER_ALIAS_DIR, 'components/debug'),
  resolve(RENDERER_ALIAS_DIR, 'components/settings'),
  resolve(RENDERER_ALIAS_DIR, 'components/shell'),
]
const RENDERER_SETTINGS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/settings')
const RENDERER_SETTINGS_HOOKS_DIR = resolve(RENDERER_ALIAS_DIR, 'hooks/settings')
const RENDERER_APP_CONFIG_PROVIDER_MODULE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/app/provider/AppConfigProvider'
)
const RENDERER_CHAT_HOOKS_DIR = resolve(RENDERER_ALIAS_DIR, 'hooks/chat')

const RENDERER_CHAT_PAGE_SURFACE_DIR = resolve(
  RENDERER_ALIAS_DIR,
  'features/chat/hooks/useChatPageSurface'
)
const RENDERER_CHAT_PAGE_COMPOSER_SURFACE_DIR = resolve(
  RENDERER_ALIAS_DIR,
  'features/chat/hooks/useChatPageComposerSurface'
)
const RENDERER_AGENT_SURFACE_WORKSPACE_BROWSER_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser.ts'
)
const RENDERER_CHAT_STREAMING_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatStreaming.ts'
)
const RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/models/chatStreamingEventModel.ts'
)

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])

export {
  ELECTRON_VITE_CONFIG_FILE,
  IPC_CHANNEL_FILE,
  IPC_CONTRACTS_FILE,
  MAIN_IPC_BASE_FILE,
  MAIN_IPC_DIR,
  MAIN_SOURCE_DIR,
  MAIN_TYPED_IPC_FILE,
  PACKAGE_JSON_PATH,
  PACKAGES_DIR,
  PRELOAD_API_FILE,
  PRELOAD_BRIDGE_FILE,
  PRELOAD_TYPES_FILE,
  RENDERER_AGENT_SURFACE_WORKSPACE_BROWSER_FILE,
  RENDERER_ALIAS_DIR,
  RENDERER_APP_CONFIG_PROVIDER_MODULE,
  RENDERER_APP_FILE,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS,
  RENDERER_CHAT_HOOKS_DIR,
  RENDERER_CHAT_PAGE_COMPOSER_SURFACE_DIR,
  RENDERER_CHAT_PAGE_FILE,
  RENDERER_CHAT_PAGE_SURFACE_DIR,
  RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
  RENDERER_CHAT_STREAMING_FILE,
  RENDERER_IPC_CONTRACT_FILE,
  RENDERER_IPC_DIR,
  RENDERER_IPC_FILE,
  RENDERER_PAGE_DEFINITIONS_FILE,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_CONFIG_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_SETTINGS_COMPONENTS_DIR,
  RENDERER_SETTINGS_HOOKS_DIR,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
  ROOT_DIR,
  SHARED_ALIAS_DIR,
  SOURCE_EXTENSIONS,
}
