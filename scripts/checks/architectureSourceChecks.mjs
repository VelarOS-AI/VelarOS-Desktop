import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { isInsideDirectory } from './architectureFileUtils.mjs'
import {
  detectLayer,
  extractImports,
  isForbiddenImport,
  resolveImport,
} from './architectureImportUtils.mjs'
import {
  RENDERER_ALIAS_DIR,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS,
  RENDERER_CHAT_COMPONENTS_DIR,
  RENDERER_CHAT_EXECUTION_ACTIONS_FILE,
  RENDERER_CHAT_FEATURE_BARREL_FILE,
  RENDERER_CHAT_INPUT_FILE,
  RENDERER_CHAT_PAGE_FILE,
  RENDERER_CHAT_PAGE_SURFACE_DIR,
  RENDERER_CHAT_PERSISTENCE_FILE,
  RENDERER_CHAT_RUNTIME_ROOT_FILE,
  RENDERER_CHAT_SESSION_ACTIONS_FILE,
  RENDERER_CHAT_STREAMING_FILE,
  RENDERER_COMPONENT_LIBRARY_DIR,
  RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE,
  RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE,
  RENDERER_SETTINGS_COMPONENTS_DIR,
  RENDERER_SETTINGS_HOOKS_DIR,
  RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE,
} from './architecturePaths.mjs'
import {
  CANONICAL_CORE_DIRECT_IMPORTS,
  FORBIDDEN_EXTERNAL_IMPORTS,
  STABLE_MESSAGING_HOOK_PATTERN,
} from './architecturePolicies.mjs'

function checkRendererCanonicalImports(file, source, imports, sourceLayer, report) {
  if (sourceLayer !== 'renderer') {
    return
  }

  const canonicalSection = report.section('Renderer canonical imports')

  if (
    new RegExp(
      `import\\s*(?:type\\s*)?\\{[^}]*\\b(?:${STABLE_MESSAGING_HOOK_PATTERN})\\b[^}]*\\}\\s*from\\s*['"](?:@hooks/generic|@/hooks/generic)['"]`
    ).test(source)
  ) {
    canonicalSection.add(
      `${file}: stable i18n/toast hooks must be imported from @hooks/useStableMessaging, not @hooks/generic.`
    )
  }

  if (
    new RegExp(
      `import\\(['"](?:@hooks/generic|@/hooks/generic)['"]\\)\\.(?:${STABLE_MESSAGING_HOOK_PATTERN})`
    ).test(source)
  ) {
    canonicalSection.add(
      `${file}: stable i18n/toast dynamic imports must target @hooks/useStableMessaging, not @hooks/generic.`
    )
  }

  for (const specifier of imports) {
    if (specifier === '@/i18n') {
      canonicalSection.add(
        `${file} -> ${specifier}: import i18n provider/hooks from @/i18n/core/I18nProvider, helpers from @/i18n/core/i18n.shared, and MessageKey from @/i18n/messages.`
      )
    }

    if (
      file !== RENDERER_CHAT_FEATURE_BARREL_FILE &&
      specifier === '@/features/chat' &&
      /import\s*{[^}]*\buseChatPageSurface\b[^}]*}\s*from\s*['"]@\/features\/chat['"]/.test(source)
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: import useChatPageSurface from @/features/chat/hooks/useChatPageSurface to avoid barrel chunk cycles.`
      )
    }

    if (
      isInsideDirectory(file, RENDERER_CHAT_PAGE_SURFACE_DIR) &&
      specifier === '@/features/chat'
    ) {
      canonicalSection.add(
        `${file} -> ${specifier}: useChatPageSurface internals must import sibling feature modules directly, not through the chat barrel.`
      )
    }

    if (CANONICAL_CORE_DIRECT_IMPORTS.has(specifier)) {
      canonicalSection.add(
        `${file} -> ${specifier}: import this canonical contract from ${CANONICAL_CORE_DIRECT_IMPORTS.get(specifier)}.`
      )
    }

    const resolved = resolveImport(file, specifier)
    if (specifier === './i18n' && resolved === resolve(RENDERER_ALIAS_DIR, 'i18n')) {
      canonicalSection.add(
        `${file} -> ${specifier}: import i18n provider/hooks from @/i18n/core/I18nProvider, helpers from @/i18n/core/i18n.shared, and MessageKey from @/i18n/messages.`
      )
    }
  }
}

function checkSourceLayerImports(file, imports, sourceLayer, report) {
  const layerSection = report.section('Source layer import boundaries')

  for (const specifier of imports) {
    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

    const targetLayer = detectLayer(resolved)
    if (targetLayer === 'unknown') continue

    if (isForbiddenImport(sourceLayer, targetLayer)) {
      layerSection.add(`${file} -> ${specifier} (${sourceLayer} -> ${targetLayer})`)
    }
  }
}

function checkForbiddenExternalImports(file, imports, report) {
  const externalSection = report.section('Forbidden external imports')

  for (const specifier of imports) {
    for (const [forbiddenImport, reason] of FORBIDDEN_EXTERNAL_IMPORTS) {
      if (specifier === forbiddenImport || specifier.startsWith(`${forbiddenImport}/`)) {
        externalSection.add(`${file} -> ${specifier}: ${reason}`)
      }
    }
  }
}

function checkRendererComponentBoundaries(file, source, imports, report) {
  const componentLibrarySection = report.section('Component library sandbox')
  const businessSection = report.section('Renderer business components')
  const settingsSection = report.section('Renderer settings components')

  const isRendererBusinessComponent = isInsideDirectory(file, RENDERER_BUSINESS_COMPONENTS_DIR)
  const isRendererSettingsComponent = isInsideDirectory(file, RENDERER_SETTINGS_COMPONENTS_DIR)
  const isRendererSettingsHook = isInsideDirectory(file, RENDERER_SETTINGS_HOOKS_DIR)
  const isRendererComponentLibraryFile = isInsideDirectory(file, RENDERER_COMPONENT_LIBRARY_DIR)

  if (isRendererComponentLibraryFile && /\bwindow\.api\b/.test(source)) {
    componentLibrarySection.add(
      `${file}: component-library fixtures must not call window.api directly. Use static fixtures.`
    )
  }

  if (isRendererComponentLibraryFile && /\bwindow\.open\s*\(/.test(source)) {
    componentLibrarySection.add(
      `${file}: component-library fixtures must not open external windows. Keep examples in-process.`
    )
  }

  if (isRendererBusinessComponent && /\bwindow\.api\b/.test(source)) {
    businessSection.add(
      `${file}: components/business must not call window.api directly. Use a hook or feature adapter.`
    )
  }

  if (isRendererSettingsComponent && /\bwindow\.api\b/.test(source)) {
    settingsSection.add(
      `${file}: components/settings must not call window.api directly. Move side effects to hooks/settings.`
    )
  }

  if (
    isRendererSettingsComponent &&
    /import\s+{[^}]*\b(useState|useEffect|useMemo|useCallback)\b[^}]*}\s+from\s+['"]react['"]/.test(
      source
    )
  ) {
    settingsSection.add(
      `${file}: components/settings must stay render-only. Move state/effects/memoized view models to hooks/settings.`
    )
  }

  for (const specifier of imports) {
    const resolved = resolveImport(file, specifier)
    if (!resolved) continue

    if (
      isRendererSettingsComponent &&
      (specifier === '@/hooks/app/AppConfigProvider' ||
        specifier.startsWith('@/hooks/app/AppConfigProvider') ||
        specifier === '@hooks/app/AppConfigProvider' ||
        specifier.startsWith('@hooks/app/AppConfigProvider') ||
        specifier === '@/hooks/chat' ||
        specifier.startsWith('@/hooks/chat/') ||
        specifier === '@hooks/chat' ||
        specifier.startsWith('@hooks/chat/'))
    ) {
      settingsSection.add(
        `${file} -> ${specifier}: components/settings must read app/chat state through hooks/settings facades.`
      )
    }

    if (isRendererSettingsHook && isInsideDirectory(resolved, RENDERER_SETTINGS_COMPONENTS_DIR)) {
      settingsSection.add(
        `${file} -> ${specifier}: hooks/settings must not import components/settings. Share view models through business domains or hook-local helpers.`
      )
    }

    if (
      isRendererBusinessComponent &&
      (isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'features')) ||
        isInsideDirectory(resolved, resolve(RENDERER_ALIAS_DIR, 'pages')))
    ) {
      businessSection.add(
        `${file} -> ${specifier}: components/business must not import renderer features or pages.`
      )
    }

    if (
      isRendererBusinessComponent &&
      RENDERER_BUSINESS_FORBIDDEN_COMPONENT_IMPORT_DIRS.some((directoryPath) =>
        isInsideDirectory(resolved, directoryPath)
      )
    ) {
      businessSection.add(
        `${file} -> ${specifier}: components/business must not import chat/debug/settings/shell components.`
      )
    }
  }
}

function checkRendererChatBoundaries(file, source, imports, report) {
  const pageSection = report.section('Renderer chat page surface')
  const componentSection = report.section('Renderer chat components')
  const composerSection = report.section('Renderer chat composer')
  const conversationSection = report.section('Renderer chat conversation')
  const runtimeSection = report.section('Renderer chat runtime')

  const isRendererChatComponent = isInsideDirectory(file, RENDERER_CHAT_COMPONENTS_DIR)
  const isSpecificChatSideEffectComponent =
    file === RENDERER_CHAT_INPUT_FILE ||
    file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE ||
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE ||
    file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE

  for (const specifier of imports) {
    if (file !== RENDERER_CHAT_PAGE_FILE) {
      continue
    }

    if (
      specifier === 'react-dom' ||
      specifier === '@/components/chat' ||
      specifier === '@components/chat' ||
      specifier.startsWith('@/components/chat/') ||
      specifier.startsWith('@components/chat/') ||
      (specifier.startsWith('@/styles/') && specifier.endsWith('/ChatWindow.module.css')) ||
      (specifier.startsWith('@styles/') && specifier.endsWith('/ChatWindow.module.css'))
    ) {
      pageSection.add(
        `${file} -> ${specifier}: ChatPage must keep chat rendering behind features/chat surfaces.`
      )
    }
  }

  if (file === RENDERER_CHAT_INPUT_FILE && /\bwindow\.api\b/.test(source)) {
    composerSection.add(
      `${file}: ChatInput must stay render-focused. Move composer side effects to hooks/chat.`
    )
  }

  if (
    isRendererChatComponent &&
    !isSpecificChatSideEffectComponent &&
    /\bwindow\.api\b/.test(source)
  ) {
    componentSection.add(
      `${file}: components/chat must not call window.api directly. Move chat side effects to hooks/chat or features/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_BUBBLE_ACTIONS_FILE && /\bwindow\.api\b/.test(source)) {
    conversationSection.add(
      `${file}: MessageBubbleActions must stay render-only. Move chat message action side effects to hooks/chat.`
    )
  }

  if (
    file === RENDERER_SYSTEM_TOOL_INSTALL_SUGGESTION_CARD_FILE &&
    /\bwindow\.api\b/.test(source)
  ) {
    conversationSection.add(
      `${file}: SystemToolInstallSuggestionCard must stay render-only. Move install side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_MESSAGE_FILE_CHANGE_SUMMARY_FILE && /\bwindow\.api\b/.test(source)) {
    conversationSection.add(
      `${file}: MessageFileChangeSummary must stay render-only. Move file change side effects to hooks/chat.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bgetChatStreamSnapshots\b/.test(source)) {
    runtimeSection.add(
      `${file}: stream snapshot recovery must stay in useChatStreamSnapshotRecovery.`
    )
  }

  if (file === RENDERER_CHAT_STREAMING_FILE && /\bwindow\.api\.abortChat\b/.test(source)) {
    runtimeSection.add(`${file}: stream abort IPC must stay in chatStreamingIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_STREAMING_FILE &&
    /\b(?:applyDebugPayloadToSession|applyReasoningDeltaToSession|applyStreamErrorToSession|applyToolCallToSession|applyToolResultToSession|readEnabledPromptFeatures|shouldSyncRuntimeModelToSession)\b/.test(
      source
    )
  ) {
    runtimeSection.add(
      `${file}: stream event reducer bridge must stay in chatStreamingEventEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.(?:rollbackFileChange|deleteMemoriesAfterCheckpoint)\b/.test(source)
  ) {
    runtimeSection.add(
      `${file}: rewind file-change and memory cleanup side effects must stay in chatExecutionRewindEffects.`
    )
  }

  if (
    file === RENDERER_CHAT_EXECUTION_ACTIONS_FILE &&
    /\bwindow\.api\.(?:provideExecutionInput|sendChat|resolveExecutionConfirmation)\b/.test(source)
  ) {
    runtimeSection.add(`${file}: execution IPC calls must stay in chatExecutionIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_RUNTIME_ROOT_FILE &&
    /\bwindow\.api\.(?:loadChatSessionWorkspacePayloads|rescanProjectDiscovery)\b/.test(source)
  ) {
    runtimeSection.add(`${file}: workspace IPC calls must stay in chatWorkspaceIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_PERSISTENCE_FILE &&
    /\bwindow\.api\.persistChatSessionWorkspacePayloads\b/.test(source)
  ) {
    runtimeSection.add(`${file}: persistence IPC calls must stay in chatPersistenceIpcEffects.`)
  }

  if (
    file === RENDERER_CHAT_SESSION_ACTIONS_FILE &&
    /\bwindow\.api\.deleteSession\b/.test(source)
  ) {
    runtimeSection.add(`${file}: session delete IPC calls must stay in chatSessionIpcEffects.`)
  }
}

function checkSourceBoundaries(context, report) {
  for (const file of context.sourceFiles) {
    const sourceLayer = detectLayer(file)
    const source = readFileSync(file, 'utf-8')
    const imports = extractImports(source)

    checkForbiddenExternalImports(file, imports, report)
    checkRendererCanonicalImports(file, source, imports, sourceLayer, report)
    checkRendererComponentBoundaries(file, source, imports, report)
    checkRendererChatBoundaries(file, source, imports, report)
    checkSourceLayerImports(file, imports, sourceLayer, report)
  }
}

export { checkSourceBoundaries }
