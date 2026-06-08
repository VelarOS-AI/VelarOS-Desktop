import { MAIN_PROCESS_BOOTSTRAP_FILE } from './architecturePaths.mjs'

const PACKAGE_README_REQUIRED_SECTIONS = ['## Responsibility', '## Public Imports', '## Boundary']
const NO_TAILWIND_MARKER = '@velaros-no-tailwind'

const ALLOWED_NON_IPC_HANDLER_FILES = new Set([MAIN_PROCESS_BOOTSTRAP_FILE])

const FORBIDDEN_EXTERNAL_IMPORTS = new Map([
  [
    '@radix-ui/react-popover',
    'Use `@velaros/ui` Popover primitives. Radix Popover is intentionally banned.',
  ],
])

const APP_SHARED_IMPORT_ALLOWLIST = new Set([
  '@shared/constants/brandIcon',
  '@shared/constants/defaultEditor',
  '@shared/constants/defaultEditorIcons',
  '@shared/constants/toolRendering',
  '@shared/constants/windows',
  '@shared/constants/workspaceAgentSignals',
  '@shared/extensions',
  '@shared/workbenchLanguageServices',
])

function buildSharedCoreDirectImportMap() {
  const relativePaths = [
    'assert',
    'chat-stream',
    'constants/agentRoles',
    'constants/chat',
    'constants/config',
    'constants/modelCatalog',
    'constants/modelProviderManifest',
    'constants/promptFeatures',
    'constants/runProfiles',
    'constants/skills',
    'constants/steps',
    'constants/storage',
    'constants/team',
    'constants/teamModelScores',
    'constants/toolSurfaceProfiles',
    'constants/typedFieldAsserts',
    'constants/workspaceVisibility',
    'error',
    'logger',
    'memory/memoryMetadataContract',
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
        ? '@velaros/core/logger'
        : modulePath === 'types'
          ? '@velaros/core/types'
          : `@velaros/core/${modulePath}`

    entries.set(sharedSpecifier, coreSpecifier)
  }

  return entries
}

const CANONICAL_CORE_DIRECT_IMPORTS = buildSharedCoreDirectImportMap()

const APP_SHARED_IMPLEMENTATION_ALLOWLIST = new Set([
  'bun-test.d.ts',
  'constants/brandIcon.ts',
  'constants/defaultEditor.ts',
  'constants/defaultEditorIcons.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'constants/windows.ts',
  'extensions.ts',
  'types/globals.d.ts',
  'types/velaros-globals.d.ts',
  'workbenchLanguageServices.ts',
])

const ALLOWED_NON_INDEX_REEXPORT_SHIMS = new Set([
  'packages/memory-knowledge/src/knowledge/domain/Types.ts',
  'packages/memory-knowledge/src/memory/domain/QueryHelper.ts',
  'src/main/Ipc.ts',
  'src/main/bootstrap/Runtime.ts',
  'src/renderer/src/components/debug/builders/ChatDebugBuilders.tsx',
  'src/renderer/src/features/chat/hooks/useChatPagePreflightBridge.ts',
  'src/renderer/src/features/chat/hooks/useChatPageSurface.ts',
  'src/renderer/src/features/workbench/models/editor/workbenchLanguageServiceModel.ts',
  'src/renderer/src/hooks/ahooks.ts',
  'src/renderer/src/hooks/chat/state/session/chatSessionState.ts',
  'src/renderer/src/hooks/chat/state/stream/chatStreamMessageState.ts',
  'src/renderer/src/hooks/chat/state/stream/chatStreamState.ts',
  'src/renderer/src/hooks/settings/memory/useMemoryTableViewportLayout.ts',
  'src/renderer/src/hooks/workspace/sessionWorkspacePersistence.ts',
  'src/shared/extensions.ts',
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
