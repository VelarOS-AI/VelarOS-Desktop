import { MAIN_PROCESS_BOOTSTRAP_FILE } from './architecturePaths.mjs'

const PACKAGE_README_REQUIRED_SECTIONS = ['## Responsibility', '## Public Imports', '## Boundary']
const NO_TAILWIND_MARKER = '@velaros-no-tailwind'

const ALLOWED_NON_IPC_HANDLER_FILES = new Set([MAIN_PROCESS_BOOTSTRAP_FILE])

const FORBIDDEN_EXTERNAL_IMPORTS = new Map([
  [
    '@radix-ui/react-popover',
    'Use `@velaros/ui-foundation` Popover primitives. Radix Popover is intentionally banned.',
  ],
])

const CANONICAL_CORE_DIRECT_IMPORTS = new Map([
  ['@shared/memory/memoryMetadataContract', '@velaros/core/memory/memoryMetadataContract'],
  ['@shared/utils/CommandParsingHelper', '@velaros/core/utils/CommandParsingHelper'],
])

const APP_SHARED_IMPLEMENTATION_ALLOWLIST = new Set([
  'bun-test.d.ts',
  'constants/brandIcon.ts',
  'constants/defaultEditor.ts',
  'constants/defaultEditorIcons.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'constants/windows.ts',
  'types/globals.d.ts',
  'workbenchLanguageServices.ts',
])

const ALLOWED_NON_INDEX_REEXPORT_SHIMS = new Set([
  'packages/agent-runtime/src/shared/shell.ts',
  'packages/agent-runtime/src/tools/command-policy.ts',
  'packages/agent-runtime/src/tools/input-bounds.ts',
  'packages/agent-runtime/src/tools/prompt-features.ts',
  'packages/memory-knowledge/src/knowledge/domain/Types.ts',
  'packages/memory-knowledge/src/memory/domain/Helper.ts',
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
])

const SHARED_CORE_COMPATIBILITY_REEXPORTS = new Map(
  [
    'assert.ts',
    'constants/agentRoles.ts',
    'constants/chat.ts',
    'constants/config.ts',
    'constants/modelCatalog.ts',
    'constants/modelProviderManifest.ts',
    'constants/promptFeatures.ts',
    'constants/runProfiles.ts',
    'constants/skills.ts',
    'constants/steps.ts',
    'constants/storage.ts',
    'constants/team.ts',
    'constants/teamModelScores.ts',
    'constants/toolSurfaceProfiles.ts',
    'constants/workspaceVisibility.ts',
    'error.ts',
    'extensions.ts',
    'logger/Logger.ts',
    'logger/errors.ts',
    'logger/helpers.ts',
    'logger/index.ts',
    'logger/manager.ts',
    'logger/runtime.ts',
    'logger/transports.ts',
    'logger/types.ts',
    'memory/memoryMetadataContract.ts',
    'result.ts',
    'types/agent.ts',
    'types/chatRuntime.ts',
    'types/execution.ts',
    'types/index.ts',
    'types/knowledge.ts',
    'types/selfIteration.ts',
    'types/skill.ts',
    'types/storage.ts',
    'types/system.ts',
    'types/systemTool.ts',
    'types/team.ts',
    'types/tool.ts',
    'types/workbench.ts',
    'types/workspace.ts',
    'utils/CommandParsingHelper.ts',
    'utils/PathContainmentHelper.ts',
    'utils/PlatformCompatibilityHelper.ts',
    'utils/contextUsage.ts',
    'utils/toolResultSerialization.ts',
  ].map((relativePath) => {
    const modulePath = relativePath.replace(/\/index\.tsx?$/, '').replace(/\.tsx?$/, '')
    const specifier =
      modulePath === 'logger'
        ? '@velaros/core/logger'
        : modulePath === 'types'
          ? '@velaros/core/types'
          : `@velaros/core/${modulePath}`

    return [relativePath, specifier]
  })
)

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
  CANONICAL_CORE_DIRECT_IMPORTS,
  FORBIDDEN_EXTERNAL_IMPORTS,
  NO_TAILWIND_MARKER,
  PACKAGE_README_REQUIRED_SECTIONS,
  SHARED_CORE_COMPATIBILITY_REEXPORTS,
  STABLE_MESSAGING_HOOK_PATTERN,
}
