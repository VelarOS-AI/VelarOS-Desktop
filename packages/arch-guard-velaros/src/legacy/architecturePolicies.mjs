import { MAIN_PROCESS_BOOTSTRAP_FILE } from './architecturePaths.mjs'

const PACKAGE_README_REQUIRED_SECTIONS = ['## Responsibility', '## Public Imports', '## Boundary']
const NO_TAILWIND_MARKER = '@velaros-no-tailwind'

const ALLOWED_NON_IPC_HANDLER_FILES = new Set([MAIN_PROCESS_BOOTSTRAP_FILE])

const FORBIDDEN_EXTERNAL_IMPORTS = new Map([
  [
    '@radix-ui/react-popover',
    'Use `@velaros-ai/ui` Popover primitives. Radix Popover is intentionally banned.',
  ],
])

const APP_SHARED_IMPORT_ALLOWLIST = new Set([
  '@shared/constants/appResourcePlugins',
  '@shared/constants/brandIcon',
  '@shared/constants/config',
  '@shared/constants/defaultEditor',
  '@shared/constants/defaultEditorIcons',
  '@shared/constants/storage',
  '@shared/constants/team',
  '@shared/constants/toolRendering',
  '@shared/constants/windows',
  '@shared/constants/workspaceAgentSignals',
  '@shared/extensions',
])

function buildSharedCoreDirectImportMap() {
  const relativePaths = [
    'assert',
    'chat-stream',
    'constants/agentRoles',
    'constants/chat',
    'constants/modelCatalog',
    'constants/modelProviderManifest',
    'constants/promptFeatures',
    'constants/runProfiles',
    'constants/skills',
    'constants/steps',
    'constants/teamModelScores',
    'constants/toolSurfaceProfiles',
    'constants/typedFieldAsserts',
    'constants/workspaceVisibility',
    'error',
    'logger',
    'result',
    'types',
    'types/agent',
    'types/chatRuntime',
    'types/devWorkbench',
    'types/execution',
    'types/knowledge',
    'types/skill',
    'types/storage',
    'types/system',
    'types/systemTool',
    'types/team',
    'types/tool',
    'types/workbench',
    'types/workspace',
    'utils/CommandParsingHelper',
    'utils/PathContainmentHelper',
    'utils/PlatformCompatibilityHelper',
    'utils/contextUsage',
    'utils/sessionSearchText',
    'utils/toolResultSerialization',
  ]

  const entries = new Map()
  for (const relativePath of relativePaths) {
    const sharedSpecifier = `@shared/${relativePath}`
    if (APP_SHARED_IMPORT_ALLOWLIST.has(sharedSpecifier)) continue

    const modulePath = relativePath.replace(/\/index$/, '')
    const coreSpecifier =
      modulePath === 'logger'
        ? '@velaros-ai/core/logger'
        : modulePath === 'types'
          ? '@velaros-ai/core/types'
          : `@velaros-ai/core/${modulePath}`

    entries.set(sharedSpecifier, coreSpecifier)
  }

  return entries
}

const CANONICAL_CORE_DIRECT_IMPORTS = buildSharedCoreDirectImportMap()

const APP_SHARED_IMPLEMENTATION_ALLOWLIST = new Set([
  'bun-test.d.ts',
  'capabilities/DesktopCapabilityScopeDescriptors.ts',
  'capabilities/DesktopCapabilityScopes.ts',
  'capabilities/DesktopResidentTools.ts',
  'capabilities/DesktopToolCategoryOverrides.ts',
  'capabilities/DesktopToolSpacePolicy.ts',
  'capabilities/DesktopTurnContextPolicy.ts',
  'constants/appResourcePlugins.ts',
  'constants/brandIcon.ts',
  'constants/config.ts',
  'constants/defaultEditor.ts',
  'constants/defaultEditorIcons.ts',
  'constants/storage.ts',
  'constants/team.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'constants/windows.ts',
  'extensions.ts',
  'model/DesktopModelCatalog.ts',
  'types/globals.d.ts',
  'types/velaros-globals.d.ts',
])

const ALLOWED_NON_INDEX_REEXPORT_SHIMS = new Set([
  'apps/desktop/src/main/Ipc.ts',
  // SubAgentDispatcher 域已迁入 @velaros-ai/agent-runtime/kernel/dispatch；本文件是绞杀者兼容 shim，
  // 消费者与 execution/Runtime.ts 接线不动，待指挥官合流时统一 rewire 后即可移除。
  'apps/desktop/src/main/agent/SubAgentDispatcher.ts',
  // 工作区沙箱契约（WorkspaceSandbox/Writeback*）已迁入 @velaros-ai/workspace；本文件是宿主侧稳定
  // re-export 缝（Service/Git/WritebackCoordinator 接线不动，结构化满足契约），合流后可整体 rewire。
  'apps/desktop/src/main/workspace/sandbox/Types.ts',
  // Crew 工具上下文契约已迁入 @velaros-ai/agent-runtime 的 workspace-crew 域；本文件是宿主侧兼容 shim。
  'apps/desktop/src/main/workspace/crew/WorkspaceCrewToolContext.ts',
  'apps/desktop/src/main/bootstrap/Runtime.ts',
  'apps/desktop/src/renderer/src/features/chat/hooks/useChatPageSurface.ts',
  'apps/desktop/src/renderer/src/hooks/ahooks.ts',
  'apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionState.ts',
  'apps/desktop/src/renderer/src/hooks/chat/state/stream/chatStreamMessageState.ts',
  'apps/desktop/src/renderer/src/hooks/chat/state/stream/chatStreamState.ts',
  'apps/desktop/src/renderer/src/hooks/settings/memory/useMemoryTableViewportLayout.ts',
  'apps/desktop/src/renderer/src/hooks/workspace/sessionWorkspacePersistence.ts',
  'apps/desktop/src/shared/extensions.ts',
])

const STABLE_MESSAGING_HOOK_NAMES = [
  'useStableTranslate',
  'useStableGlobalMessageTranslate',
  'useStableGlobalMessageWithProvidedT',
]
const STABLE_MESSAGING_HOOK_PATTERN = STABLE_MESSAGING_HOOK_NAMES.join('|')

export {
  ALLOWED_NON_INDEX_REEXPORT_SHIMS,
  ALLOWED_NON_IPC_HANDLER_FILES,
  APP_SHARED_IMPLEMENTATION_ALLOWLIST,
  APP_SHARED_IMPORT_ALLOWLIST,
  CANONICAL_CORE_DIRECT_IMPORTS,
  FORBIDDEN_EXTERNAL_IMPORTS,
  NO_TAILWIND_MARKER,
  PACKAGE_README_REQUIRED_SECTIONS,
  STABLE_MESSAGING_HOOK_PATTERN,
}
