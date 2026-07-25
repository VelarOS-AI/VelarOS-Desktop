import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { findProjectRoot } from './architectureFileUtils.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = findProjectRoot(SCRIPT_DIR)
const PACKAGES_DIR = resolve(ROOT_DIR, 'packages')
const IPC_PACKAGE_DIR = resolve(PACKAGES_DIR, 'ipc')
const IPC_SOURCE_DIR = resolve(IPC_PACKAGE_DIR, 'src')
const IPC_CHANNEL_FILE = resolve(IPC_SOURCE_DIR, 'channels.ts')
const IPC_CONTRACTS_FILE = resolve(IPC_SOURCE_DIR, 'contracts.ts')
const RENDERER_IPC_CONTRACT_FILE = resolve(IPC_SOURCE_DIR, 'rendererIpcContract.ts')
const SCRIPTS_DIR = resolve(ROOT_DIR, 'scripts')
const SRC_DIR = resolve(ROOT_DIR, 'apps/desktop/src')
const DOCS_DIR = resolve(ROOT_DIR, 'docs')
const ELECTRON_VITE_CONFIG_FILE = resolve(ROOT_DIR, 'electron.vite.config.ts')

const MAIN_IPC_DIR = resolve(SRC_DIR, 'main/ipc')
const MAIN_IPC_BASE_FILE = resolve(MAIN_IPC_DIR, 'Base.ts')
const MAIN_IPC_REGISTRAR_FILE = resolve(MAIN_IPC_DIR, 'Registrar.ts')
const MAIN_TYPED_IPC_FILE = resolve(MAIN_IPC_DIR, 'TypedIpc.ts')
const MAIN_SOURCE_DIR = resolve(SRC_DIR, 'main')
const MAIN_SERVICES_DIR = resolve(SRC_DIR, 'main/services')
const MAIN_PROCESS_BOOTSTRAP_FILE = resolve(SRC_DIR, 'main/bootstrap/Bootstrap.ts')
const MAIN_APP_RUNTIME_CONFIG_FILE = resolve(SRC_DIR, 'main/config/AppRuntimeConfig.ts')

const PRELOAD_API_FILE = resolve(SRC_DIR, 'preload/index.ts')
const PRELOAD_BRIDGE_FILE = resolve(SRC_DIR, 'preload/IpcBridge.ts')
const PRELOAD_TYPES_FILE = resolve(SRC_DIR, 'preload/index.d.ts')

// kernel 簇拆至 sibling 仓 VelarOS-Kernel（2026-07-24 K2）：agent-runtime 源码哨兵改读 sibling。
const AGENT_RUNTIME_SOURCE_DIR = resolve(ROOT_DIR, '../VelarOS-Kernel/packages/agent-runtime/src')
const AGENT_RUNTIME_PROMPT_FEATURES_FILE = resolve(
  AGENT_RUNTIME_SOURCE_DIR,
  'tools/prompt-feature-policy.ts'
)
const AGENT_RUNTIME_DECOUPLED_PACKAGE_NAMES = new Set([
  '@velaros/browser-tools',
  '@velaros/memory',
  '@velaros/system-tools',
])
const AGENT_RUNTIME_DECOUPLED_PACKAGE_SOURCE_DIRS = [
  'browser-tools',
  'memory',
  'system-tools',
].map((packageName) => resolve(PACKAGES_DIR, packageName, 'src'))

const RENDERER_ALIAS_DIR = resolve(ROOT_DIR, 'apps/desktop/src/renderer/src')
const RENDERER_IPC_DIR = resolve(RENDERER_ALIAS_DIR, 'ipc')
const RENDERER_IPC_FILE = resolve(RENDERER_IPC_DIR, 'index.ts')
const RENDERER_I18N_MESSAGES_DIR = resolve(RENDERER_ALIAS_DIR, 'i18n/messages')
const RENDERER_BUSINESS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/business')
const RENDERER_SETTINGS_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/settings')
const RENDERER_SETTINGS_HOOKS_DIR = resolve(RENDERER_ALIAS_DIR, 'hooks/settings')
const RENDERER_SETTINGS_PAGE_FILE = resolve(RENDERER_ALIAS_DIR, 'pages/SettingsPage.tsx')
const RENDERER_SETTINGS_PAGE_TABS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'pages/registry/settingsPageTabs.tsx'
)
const RENDERER_SETTINGS_ROUTE_GUARDS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'utils/settings/settingsRouteGuards/index.ts'
)
const RENDERER_APP_FILE = resolve(RENDERER_ALIAS_DIR, 'App.tsx')
const RENDERER_PAGES_CONFIG_FILE = resolve(RENDERER_ALIAS_DIR, 'config/pages.config/index.ts')
const RENDERER_PAGE_REGISTRY_FILE = resolve(RENDERER_ALIAS_DIR, 'pages/registry/pageRegistry.tsx')
const RENDERER_PAGE_TYPES_FILE = resolve(RENDERER_ALIAS_DIR, 'pages/registry/pageTypes.ts')
const RENDERER_PAGES_DIR = resolve(RENDERER_ALIAS_DIR, 'pages')
const RENDERER_SIDEBAR_FILE = resolve(RENDERER_ALIAS_DIR, 'components/shell/Sidebar.tsx')
const RENDERER_SIDEBAR_NAVIGATION_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/shell/sidebar/SidebarNavigation.tsx'
)
const RENDERER_CHAT_COMPONENTS_DIR = resolve(RENDERER_ALIAS_DIR, 'components/chat')
const RENDERER_CHAT_FEATURE_BARREL_FILE = resolve(RENDERER_ALIAS_DIR, 'features/chat/index.ts')
const RENDERER_CHAT_PAGE_SURFACE_DIR = resolve(
  RENDERER_ALIAS_DIR,
  'features/chat/hooks/useChatPageSurface'
)
const RENDERER_BUSINESS_COMPONENTS_INDEX_FILE = resolve(
  RENDERER_BUSINESS_COMPONENTS_DIR,
  'index.ts'
)
const RENDERER_BUSINESS_COMPONENT_CATALOG_FILE = resolve(
  RENDERER_BUSINESS_COMPONENTS_DIR,
  'businessComponentCatalog.ts'
)
const RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS = [
  resolve(RENDERER_ALIAS_DIR, 'components/chat'),
  resolve(RENDERER_ALIAS_DIR, 'components/debug'),
  resolve(RENDERER_ALIAS_DIR, 'components/settings'),
  resolve(RENDERER_ALIAS_DIR, 'components/shell'),
]
const RENDERER_COMPONENT_LIBRARY_DIR = resolve(RENDERER_ALIAS_DIR, 'features/componentLibrary')
const RENDERER_COMPONENT_LIBRARY_REGISTRY_ENTRIES_DIR = resolve(
  RENDERER_COMPONENT_LIBRARY_DIR,
  'registry/entries'
)
const RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE = resolve(
  RENDERER_COMPONENT_LIBRARY_DIR,
  'examples/BusinessExamples.tsx'
)
const RENDERER_ROOT_RUNTIME_FILE = resolve(RENDERER_ALIAS_DIR, 'runtime/RootRuntime.tsx')
const RENDERER_COMPONENT_LIBRARY_MAIN_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'main.component-library.tsx'
)
const RENDERER_COMPONENT_LIBRARY_HTML_FILE = resolve(
  ROOT_DIR,
  'apps/desktop/src/renderer/index.component-library.html'
)
const RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'runtime/componentLibraryPreviewRuntime.tsx'
)
const RENDERER_SYSTEM_CONFIG_STATE_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/app/provider/useSystemConfigState.ts'
)
const RENDERER_WORKBENCH_FEATURE_DIR = resolve(RENDERER_ALIAS_DIR, 'features/workbench')
const RENDERER_CHAT_PAGE_FILE = resolve(RENDERER_ALIAS_DIR, 'pages/ChatPage.tsx')
const RENDERER_CHAT_INPUT_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/composer/ChatInput.tsx'
)
// pass-5：chatInputUtils 随 composer 组件树入包 @velaros/conversation-ui/composer；提示特性菜单选项
// 必须走 core 单源清单的不变式仍在，只是文件搬了家。ui 簇拆至 sibling 仓 VelarOS-UI
// （2026-07-24 U2）后哨兵改读 sibling 源码（同 kernel 判例，监督权先留本仓）。
const RENDERER_CHAT_INPUT_UTILS_FILE = resolve(
  ROOT_DIR,
  '../VelarOS-UI/packages/conversation-ui/src/composer/chatInputUtils.tsx'
)
const RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/models/chatStreamingEventModel.ts'
)
const RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/actions/MessageBubbleActions.tsx'
)
const RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/tools/SystemToolInstallSuggestionCard.tsx'
)
const RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'components/chat/conversation/files/MessageFileChangeSummary.tsx'
)
// tool-render 原子已迁入 @velaros/conversation-ui：ToolCallBlock + 内建 registrations + renderer 住包内。
// ui 簇拆至 sibling 仓 VelarOS-UI（2026-07-24 U2）后哨兵改读 sibling 源码。
const RENDERER_TOOL_RENDERS_DIR = resolve(
  ROOT_DIR,
  '../VelarOS-UI/packages/conversation-ui/src/tool-render'
)
const RENDERER_TOOL_RENDER_REGISTRATIONS_DIR = resolve(RENDERER_TOOL_RENDERS_DIR, 'registrations')
const RENDERER_TOOL_CALL_BLOCK_FILE = resolve(RENDERER_TOOL_RENDERS_DIR, 'ToolCallBlock.tsx')
const RENDERER_CHAT_STREAMING_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatStreaming.ts'
)
const RENDERER_CHAT_EXECUTION_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatExecutionActions/index.ts'
)
const RENDERER_CHAT_RUNTIME_ROOT_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChat/index.tsx'
)
const RENDERER_CHAT_RUNTIME_README_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/readme.md'
)
const RENDERER_CHAT_PERSISTENCE_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatPersistence.ts'
)
const RENDERER_CHAT_SESSION_ACTIONS_FILE = resolve(
  RENDERER_ALIAS_DIR,
  'hooks/chat/runtime/hooks/useChatSessionActions.ts'
)

const SHARED_ALIAS_DIR = resolve(ROOT_DIR, 'apps/desktop/src/shared')

// kernel 簇拆至 sibling 仓 VelarOS-Kernel（2026-07-24 K2）后，core 纯度/绑定哨兵改读 sibling 源码
// （kernel 仓暂无 arch-guard，监督权先留本仓；arch-guard 分发到 kernel 仓后这些哨兵随之迁移）。
const CORE_CHAT_FILE = resolve(ROOT_DIR, '../VelarOS-Kernel/packages/core/src/constants/chat.ts')
const CORE_PACKAGE_JSON_FILE = resolve(ROOT_DIR, '../VelarOS-Kernel/packages/core/package.json')
const CORE_INDEX_FILE = resolve(ROOT_DIR, '../VelarOS-Kernel/packages/core/src/index.ts')
const CORE_MODEL_PROVIDER_MANIFEST_FILE = resolve(
  ROOT_DIR,
  '../VelarOS-Kernel/packages/core/src/constants/modelProviderManifest.ts'
)
const MODEL_ADAPTER_REGISTRY_FILE = resolve(
  ROOT_DIR,
  'packages/model-runtime/src/ModelAdapterRegistry.ts'
)
const MAIN_MODEL_SERVICE_FILE = resolve(SRC_DIR, 'main/model/Service.ts')

const RENDERER_STYLES_DIR = resolve(ROOT_DIR, 'apps/desktop/src/renderer/src/styles')
const RENDERER_INDEX_CSS_FILE = resolve(RENDERER_ALIAS_DIR, 'index.css')
// ui 簇拆至 sibling 仓 VelarOS-UI（2026-07-24 U2）：设计令牌哨兵改读 sibling 源码。
const UI_FOUNDATION_DESIGN_TOKENS_FILE = resolve(
  ROOT_DIR,
  '../VelarOS-UI/packages/ui/src/styles/tokens/design-tokens.css'
)
const RENDERER_WORKBENCH_STYLE_FILE = resolve(
  RENDERER_STYLES_DIR,
  'features/workbench/WorkbenchPage.module.css'
)
const PACKAGE_JSON_PATH = resolve(ROOT_DIR, 'package.json')

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const STYLE_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less'])
const MARKDOWN_EXTENSIONS = new Set(['.md'])

export {
  AGENT_RUNTIME_DECOUPLED_PACKAGE_NAMES,
  AGENT_RUNTIME_DECOUPLED_PACKAGE_SOURCE_DIRS,
  AGENT_RUNTIME_PROMPT_FEATURES_FILE,
  AGENT_RUNTIME_SOURCE_DIR,
  CORE_CHAT_FILE,
  CORE_INDEX_FILE,
  CORE_MODEL_PROVIDER_MANIFEST_FILE,
  CORE_PACKAGE_JSON_FILE,
  DOCS_DIR,
  ELECTRON_VITE_CONFIG_FILE,
  IPC_CHANNEL_FILE,
  IPC_CONTRACTS_FILE,
  IPC_PACKAGE_DIR,
  IPC_SOURCE_DIR,
  MAIN_APP_RUNTIME_CONFIG_FILE,
  MAIN_IPC_BASE_FILE,
  MAIN_IPC_DIR,
  MAIN_IPC_REGISTRAR_FILE,
  MAIN_MODEL_SERVICE_FILE,
  MAIN_PROCESS_BOOTSTRAP_FILE,
  MAIN_SERVICES_DIR,
  MAIN_SOURCE_DIR,
  MAIN_TYPED_IPC_FILE,
  MARKDOWN_EXTENSIONS,
  MODEL_ADAPTER_REGISTRY_FILE,
  PACKAGE_JSON_PATH,
  PACKAGES_DIR,
  PRELOAD_API_FILE,
  PRELOAD_BRIDGE_FILE,
  PRELOAD_TYPES_FILE,
  RENDERER_ALIAS_DIR,
  RENDERER_APP_FILE,
  RENDERER_BUSINESS_COMPONENT_CATALOG_FILE,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_COMPONENTS_INDEX_FILE,
  RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS,
  RENDERER_CHAT_COMPONENTS_DIR,
  RENDERER_CHAT_EXECUTION_ACTIONS_FILE,
  RENDERER_CHAT_FEATURE_BARREL_FILE,
  RENDERER_CHAT_INPUT_FILE,
  RENDERER_CHAT_INPUT_UTILS_FILE,
  RENDERER_CHAT_PAGE_FILE,
  RENDERER_CHAT_PAGE_SURFACE_DIR,
  RENDERER_CHAT_PERSISTENCE_FILE,
  RENDERER_CHAT_RUNTIME_README_FILE,
  RENDERER_CHAT_RUNTIME_ROOT_FILE,
  RENDERER_CHAT_SESSION_ACTIONS_FILE,
  RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
  RENDERER_CHAT_STREAMING_FILE,
  RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE,
  RENDERER_COMPONENT_LIBRARY_DIR,
  RENDERER_COMPONENT_LIBRARY_HTML_FILE,
  RENDERER_COMPONENT_LIBRARY_MAIN_FILE,
  RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE,
  RENDERER_COMPONENT_LIBRARY_REGISTRY_ENTRIES_DIR,
  RENDERER_I18N_MESSAGES_DIR,
  RENDERER_INDEX_CSS_FILE,
  RENDERER_IPC_CONTRACT_FILE,
  RENDERER_IPC_DIR,
  RENDERER_IPC_FILE,
  RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE,
  RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_CONFIG_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_ROOT_RUNTIME_FILE,
  RENDERER_SETTINGS_COMPONENTS_DIR,
  RENDERER_SETTINGS_HOOKS_DIR,
  RENDERER_SETTINGS_PAGE_FILE,
  RENDERER_SETTINGS_PAGE_TABS_FILE,
  RENDERER_SETTINGS_ROUTE_GUARDS_FILE,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
  RENDERER_STYLES_DIR,
  RENDERER_SYSTEM_CONFIG_STATE_FILE,
  RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE,
  RENDERER_TOOL_CALL_BLOCK_FILE,
  RENDERER_TOOL_RENDER_REGISTRATIONS_DIR,
  RENDERER_TOOL_RENDERS_DIR,
  RENDERER_WORKBENCH_FEATURE_DIR,
  RENDERER_WORKBENCH_STYLE_FILE,
  ROOT_DIR,
  SCRIPTS_DIR,
  SHARED_ALIAS_DIR,
  SOURCE_EXTENSIONS,
  SRC_DIR,
  STYLE_EXTENSIONS,
  UI_FOUNDATION_DESIGN_TOKENS_FILE,
}
