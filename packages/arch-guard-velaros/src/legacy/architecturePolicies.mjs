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
  'constants/ipc.ts',
  'constants/promptFeatures.ts',
  'constants/toolRendering.ts',
  'constants/workspaceAgentSignals.ts',
  'ipc-contracts.ts',
  'constants/windows.ts',
  'types/globals.d.ts',
  'workbenchLanguageServices.ts',
])

const SHARED_CORE_COMPATIBILITY_REEXPORTS = new Map(
  [
    'constants/agentRoles/index.ts',
    'constants/chat/index.ts',
    'constants/config/index.ts',
    'constants/features/index.ts',
    'constants/modelCatalog/index.ts',
    'constants/modelProviderManifest/index.ts',
    'constants/skills/index.ts',
    'constants/steps/index.ts',
    'constants/storage/index.ts',
    'constants/team/index.ts',
    'constants/teamModelScores/index.ts',
    'constants/workspaceVisibility/index.ts',
    'error/index.ts',
    'extensions/index.ts',
    'logger/Logger/index.ts',
    'logger/errors/index.ts',
    'logger/helpers/index.ts',
    'logger/index.ts',
    'logger/manager/index.ts',
    'logger/runtime/index.ts',
    'logger/transports/index.ts',
    'logger/types/index.ts',
    'memory/memoryMetadataContract/index.ts',
    'result/index.ts',
    'types/agent/index.ts',
    'types/chatRuntime/index.ts',
    'types/execution/index.ts',
    'types/index.ts',
    'types/knowledge/index.ts',
    'types/runtimeTarget/index.ts',
    'types/selfIteration/index.ts',
    'types/skill/index.ts',
    'types/storage/index.ts',
    'types/system/index.ts',
    'types/systemTool/index.ts',
    'types/team/index.ts',
    'types/tool/index.ts',
    'types/workbench/index.ts',
    'types/workspace/index.ts',
    'utils/CommandParsingHelper/index.ts',
    'utils/PathContainmentHelper/index.ts',
    'utils/PlatformCompatibilityHelper/index.ts',
    'utils/contextUsage/index.ts',
    'utils/toolResultSerialization/index.ts',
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
  ALLOWED_NON_IPC_HANDLER_FILES,
  APP_SHARED_IMPLEMENTATION_ALLOWLIST,
  CANONICAL_CORE_DIRECT_IMPORTS,
  FORBIDDEN_EXTERNAL_IMPORTS,
  NO_TAILWIND_MARKER,
  PACKAGE_README_REQUIRED_SECTIONS,
  SHARED_CORE_COMPATIBILITY_REEXPORTS,
  STABLE_MESSAGING_HOOK_PATTERN,
}
