import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  collectFilesIfExists,
  extractBusinessCatalogEntries,
  hasNamedExport,
  isInsideDirectory,
  kebabToPascalCase,
} from './architectureFileUtils.mjs'
import {
  AGENT_RUNTIME_PROMPT_FEATURES_FILE,
  RENDERER_ALIAS_DIR,
  RENDERER_APP_FILE,
  RENDERER_BUSINESS_COMPONENT_CATALOG_FILE,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_COMPONENTS_INDEX_FILE,
  RENDERER_CHAT_INPUT_UTILS_FILE,
  RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
  RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE,
  RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE,
  RENDERER_COMPONENT_LIBRARY_REGISTRY_ENTRIES_DIR,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_CONFIG_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_ROOT_RUNTIME_FILE,
  RENDERER_SETTINGS_PAGE_FILE,
  RENDERER_SETTINGS_PAGE_TABS_FILE,
  RENDERER_SETTINGS_ROUTE_GUARDS_FILE,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
  RENDERER_SYSTEM_CONFIG_STATE_FILE,
  RENDERER_TOOL_CALL_BLOCK_FILE,
  RENDERER_TOOL_RENDER_REGISTRATIONS_DIR,
  RENDERER_TOOL_RENDERS_DIR,
  SOURCE_EXTENSIONS,
} from './architecturePaths.mjs'

function checkComponentLibraryRegistry(report) {
  const registrySection = report.section('Component library registry')

  for (const file of collectFilesIfExists(
    RENDERER_COMPONENT_LIBRARY_REGISTRY_ENTRIES_DIR,
    SOURCE_EXTENSIONS
  )) {
    if (!file.endsWith('.entry.tsx')) continue

    const source = readFileSync(file, 'utf-8')
    const exampleImportPattern =
      /import\s*\{([^}]+)\}\s*from\s*['"](@\/features\/componentLibrary\/examples\/[^'"]+)['"]/g

    for (const match of source.matchAll(exampleImportPattern)) {
      const importNames = match[1]
        .split(',')
        .map((name) =>
          name
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)[0]
            ?.trim()
        )
        .filter(Boolean)
      const targetFile = resolve(RENDERER_ALIAS_DIR, `${match[2].slice('@/'.length)}.tsx`)

      if (!existsSync(targetFile)) {
        registrySection.add(
          `${file}: imported component-library example module does not exist: ${match[2]}.`
        )
        continue
      }

      const targetSource = readFileSync(targetFile, 'utf-8')
      for (const importName of importNames) {
        if (!hasNamedExport(targetSource, importName)) {
          registrySection.add(`${file}: ${match[2]} does not export ${importName}.`)
        }
      }
    }
  }
}

function checkToolRenderRegistry(context, report) {
  const toolRenderSection = report.section('Tool render registry')
  const rendererToolCallBlockSource = readFileSync(RENDERER_TOOL_CALL_BLOCK_FILE, 'utf-8')

  for (const file of context.sourceFiles) {
    if (
      isInsideDirectory(file, RENDERER_TOOL_RENDERS_DIR) &&
      file !== RENDERER_TOOL_CALL_BLOCK_FILE &&
      /\bToolRenderRegistry\.register\s*\(/.test(readFileSync(file, 'utf-8'))
    ) {
      toolRenderSection.add(
        `${file}: tool renders must declare registrations in components/debug/toolRenders/registrations/*.tool-render.tsx.`
      )
    }
  }

  if (
    !rendererToolCallBlockSource.includes('import.meta.glob') ||
    !rendererToolCallBlockSource.includes('*.tool-render.tsx') ||
    !rendererToolCallBlockSource.includes('registerRegistration')
  ) {
    toolRenderSection.add(
      'ToolCallBlock must auto-discover components/debug/toolRenders/registrations/*.tool-render.tsx registrations.'
    )
  }

  const rendererToolRenderRegistrationFiles = collectFilesIfExists(
    RENDERER_TOOL_RENDER_REGISTRATIONS_DIR,
    new Set(['.tsx'])
  )

  for (const file of rendererToolRenderRegistrationFiles) {
    const source = readFileSync(file, 'utf-8')
    if (!source.includes('@shared/constants/toolRendering')) {
      toolRenderSection.add(
        `${file}: tool render registrations must import tool name lists from @shared/constants/toolRendering.`
      )
    }

    if (/toolNames\s*:\s*\[/.test(source)) {
      toolRenderSection.add(
        `${file}: tool render registrations must not hard-code toolNames arrays; add the group to src/shared/constants/toolRendering.ts.`
      )
    }
  }
}

function checkPromptFeatureManifests(report) {
  const promptSection = report.section('Prompt feature manifests')
  const agentRuntimePromptFeaturesSource = readFileSync(AGENT_RUNTIME_PROMPT_FEATURES_FILE, 'utf-8')
  const rendererChatInputUtilsSource = readFileSync(RENDERER_CHAT_INPUT_UTILS_FILE, 'utf-8')
  const rendererChatStreamingEventModelSource = readFileSync(
    RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
    'utf-8'
  )

  if (
    !agentRuntimePromptFeaturesSource.includes('./prompt-feature-policy') ||
    agentRuntimePromptFeaturesSource.includes('@velaros/core/constants/promptFeatures') ||
    /const\s+(OfficePromptFeatures|PluginPromptFeatures|ToolPromptFeatureRequirements)\b/.test(
      agentRuntimePromptFeaturesSource
    )
  ) {
    promptSection.add(
      'agent-runtime tools/prompt-features.ts must expose only injectable prompt feature policy contracts; app feature manifests live in src/shared/constants/promptFeatures.ts.'
    )
  }

  if (
    !rendererChatInputUtilsSource.includes('PromptFeatureManifests') ||
    !rendererChatInputUtilsSource.includes('PromptFeatureGroupManifests') ||
    /export\s+const\s+ChatPromptFeatureOptions\s*:\s*[^=]+=\s*\[/.test(
      rendererChatInputUtilsSource
    ) ||
    /export\s+const\s+OfficePromptFeatureOptions\s*:\s*[^=]+=\s*\[/.test(
      rendererChatInputUtilsSource
    )
  ) {
    promptSection.add(
      'chatInputUtils.tsx must derive prompt feature menu options from @shared/constants/promptFeatures.'
    )
  }

  if (
    !rendererChatStreamingEventModelSource.includes('PluginPromptFeatures') ||
    /new\s+Set<ChatPromptFeatureId>\s*\(\s*\[/.test(rendererChatStreamingEventModelSource)
  ) {
    promptSection.add(
      'chatStreamingEventModel must filter enabled prompt features with PluginPromptFeatures from the shared manifest.'
    )
  }
}

function checkRendererPageRegistry(report) {
  const pageSection = report.section('Renderer page registry')
  const rendererPageRegistrySource = readFileSync(RENDERER_PAGE_REGISTRY_FILE, 'utf-8')
  const rendererPageTypesSource = readFileSync(RENDERER_PAGE_TYPES_FILE, 'utf-8')
  const rendererPagesConfigSource = readFileSync(RENDERER_PAGES_CONFIG_FILE, 'utf-8')
  const rendererAppSource = readFileSync(RENDERER_APP_FILE, 'utf-8')
  const rendererSidebarSource = readFileSync(RENDERER_SIDEBAR_FILE, 'utf-8')
  const rendererSidebarNavigationSource = readFileSync(RENDERER_SIDEBAR_NAVIGATION_FILE, 'utf-8')
  const rendererPageRegistrationFiles = collectFilesIfExists(RENDERER_PAGES_DIR, new Set(['.tsx']))
    .filter((file) => file.endsWith('.page.tsx'))
    .sort()

  if (
    !rendererPageRegistrySource.includes('import.meta.glob') ||
    !rendererPageRegistrySource.includes('*.page.tsx') ||
    !rendererPageRegistrySource.includes('renderPageRoute') ||
    !rendererPageRegistrySource.includes('getVisibleNavigationPageDefinitions')
  ) {
    pageSection.add(
      'pages/pageRegistry.tsx must auto-discover pages/*.page.tsx and expose route/sidebar helpers.'
    )
  }

  if (
    !rendererPageTypesSource.includes('labelKey') ||
    !rendererPageTypesSource.includes('icon') ||
    !rendererPageTypesSource.includes('devGate') ||
    !rendererPageTypesSource.includes('sessionKind') ||
    !rendererPageTypesSource.includes('render:')
  ) {
    pageSection.add(
      'pages/pageTypes.ts must bind path, labelKey, icon, dev gate, session kind, and route renderer in PageDefinition.'
    )
  }

  if (
    !rendererPagesConfigSource.includes('@/pages/pageRegistry') ||
    /export\s+const\s+Pages\s*=\s*\[/.test(rendererPagesConfigSource)
  ) {
    pageSection.add(
      'config/pages.config.ts must re-export the page registry instead of declaring a separate Pages array.'
    )
  }

  if (
    !rendererAppSource.includes('PageDefinitions.map') ||
    !rendererAppSource.includes('renderPageRoute') ||
    /<Route\s+path=\{getPagePath\(['"](chat|memory|settings|componentLibrary|devConsole)['"]\)\}/.test(
      rendererAppSource
    ) ||
    /from\s+['"]\.\/pages\/(?:ChatPage|MemoryPage|SettingsPage|ComponentLibraryPage|DevConsolePage)['"]/.test(
      rendererAppSource
    )
  ) {
    pageSection.add(
      'App.tsx must render main page routes from PageDefinitions instead of binding individual page components.'
    )
  }

  if (
    !rendererSidebarSource.includes('getVisibleNavigationPageDefinitions') ||
    /\bshow(?:DevConsole|ComponentLibrary)\b/.test(rendererSidebarSource)
  ) {
    pageSection.add(
      'Sidebar.tsx must derive visible navigation pages from the page registry instead of duplicating dev gates.'
    )
  }

  if (
    !rendererSidebarNavigationSource.includes('pages.map') ||
    rendererSidebarNavigationSource.includes('@phosphor-icons/react') ||
    /id:\s*['"](chat|workbench|memory|devConsole|componentLibrary|settings)['"]/.test(
      rendererSidebarNavigationSource
    )
  ) {
    pageSection.add(
      'SidebarNavigation.tsx must render the provided page definitions instead of hard-coding labels/icons.'
    )
  }

  for (const file of rendererPageRegistrationFiles) {
    const source = readFileSync(file, 'utf-8')
    if (
      !source.includes('definePage') ||
      !source.includes('path:') ||
      !source.includes('labelKey:') ||
      !source.includes('icon:') ||
      !source.includes('render:')
    ) {
      pageSection.add(
        `${file}: page registrations must use definePage with path, labelKey, icon, and render.`
      )
    }
  }
}

function checkSettingsPageRegistry(report) {
  const settingsSection = report.section('Settings page registry')
  const rendererSettingsPageSource = readFileSync(RENDERER_SETTINGS_PAGE_FILE, 'utf-8')
  const rendererSettingsPageTabsSource = readFileSync(RENDERER_SETTINGS_PAGE_TABS_FILE, 'utf-8')
  const rendererSettingsRouteGuardsSource = readFileSync(
    RENDERER_SETTINGS_ROUTE_GUARDS_FILE,
    'utf-8'
  )

  if (
    !rendererSettingsPageTabsSource.includes('SettingsTabDefinitions') ||
    !rendererSettingsPageTabsSource.includes('SettingsFocusTargetDefinitions') ||
    !rendererSettingsPageTabsSource.includes('getSettingsFocusElement')
  ) {
    settingsSection.add(
      'settingsPageTabs.tsx must be the single registry for settings tabs, focus targets, labels, visibility, and renderers.'
    )
  }

  if (
    !rendererSettingsPageSource.includes('getVisibleSettingsTabDefinitions') ||
    !rendererSettingsPageSource.includes('definition.render')
  ) {
    settingsSection.add(
      'SettingsPage must render tabs from pages/settingsPageTabs.tsx definitions.'
    )
  }

  if (
    /export\s+type\s+SettingsTab\s*=/.test(rendererSettingsPageSource) ||
    /\bconst\s+tabs\s*=\s*\[/.test(rendererSettingsPageSource)
  ) {
    settingsSection.add(
      'SettingsPage must not redeclare SettingsTab or a hard-coded tabs array; update settingsPageTabs.tsx instead.'
    )
  }

  if (
    /value\s*===\s*['"]/.test(rendererSettingsRouteGuardsSource) ||
    !rendererSettingsRouteGuardsSource.includes("from '@/pages/settingsPageTabs'")
  ) {
    settingsSection.add(
      'settingsRouteGuards must re-export guards from pages/settingsPageTabs.tsx instead of duplicating tab/focus literals.'
    )
  }
}

function checkComponentLibraryPreviewRuntime(report) {
  const previewSection = report.section('Component library preview runtime')
  const rendererRootRuntimeSource = readFileSync(RENDERER_ROOT_RUNTIME_FILE, 'utf-8')
  const rendererComponentLibraryPreviewRuntimeSource = existsSync(
    RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE
  )
    ? readFileSync(RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE, 'utf-8')
    : ''
  const rendererComponentLibraryPreviewGateSource = [
    rendererRootRuntimeSource,
    rendererComponentLibraryPreviewRuntimeSource,
  ].join('\n')
  const rendererSystemConfigStateSource = readFileSync(RENDERER_SYSTEM_CONFIG_STATE_FILE, 'utf-8')

  if (
    !rendererComponentLibraryPreviewGateSource.includes('isComponentLibraryPreviewRuntime') ||
    !rendererComponentLibraryPreviewGateSource.includes('window.location.hash.startsWith') ||
    !rendererComponentLibraryPreviewGateSource.includes('window.location.pathname') ||
    !rendererComponentLibraryPreviewGateSource.includes(
      "import('../pages/ComponentLibraryPage')"
    ) ||
    !rendererComponentLibraryPreviewGateSource.includes('<LazyComponentLibraryPage />') ||
    !rendererComponentLibraryPreviewGateSource.includes('<GlobalMessageProvider>')
  ) {
    previewSection.add(
      'RootRuntime must keep a dev-only, no-preload component-library browser preview runtime.'
    )
  }

  if (
    /import\s+{[^}]*\bComponentLibraryPage\b[^}]*}\s+from\s+['"]\.\.\/pages\/ComponentLibraryPage['"]/.test(
      rendererComponentLibraryPreviewRuntimeSource
    )
  ) {
    previewSection.add(
      'componentLibraryPreviewRuntime must lazy-load ComponentLibraryPage so the normal route and preview runtime stay chunk-compatible.'
    )
  }

  if (
    !rendererSystemConfigStateSource.includes('getSystemConfigApi') ||
    /\bwindow\.api\.(?:getSystemConfig|setSystemConfig)\s*\(/.test(rendererSystemConfigStateSource)
  ) {
    previewSection.add(
      'useSystemConfigState must guard system config IPC so no-preload component-library preview can render.'
    )
  }
}

function checkBusinessComponentCatalog(report) {
  const businessSection = report.section('Business component catalog')
  const businessCatalogSource = readFileSync(RENDERER_BUSINESS_COMPONENT_CATALOG_FILE, 'utf-8')
  const businessCatalogEntries = extractBusinessCatalogEntries(businessCatalogSource)
  const businessExamplesSource = readFileSync(
    RENDERER_COMPONENT_LIBRARY_BUSINESS_EXAMPLES_FILE,
    'utf-8'
  )
  const businessRootIndexSource = readFileSync(RENDERER_BUSINESS_COMPONENTS_INDEX_FILE, 'utf-8')

  for (const entry of businessCatalogEntries) {
    if (!new RegExp(`['"]${entry.id}['"]\\s*:\\s*\\[`).test(businessExamplesSource)) {
      businessSection.add(
        `${entry.id}: business component catalog entries must have component library examples.`
      )
    }

    if (entry.status !== 'active') {
      continue
    }

    if (!entry.source.startsWith('components/business/')) {
      businessSection.add(
        `${entry.id}: active business components must live under components/business/**.`
      )
      continue
    }

    const businessImportOk =
      entry.publicImport.startsWith('@/components/business') ||
      entry.publicImport.startsWith('@components/business')

    if (!businessImportOk) {
      businessSection.add(
        `${entry.id}: active business components must expose a @components/business public import.`
      )
    }

    const relativeBusinessSource = entry.source.slice('components/business/'.length)
    const domainName = relativeBusinessSource.split('/')[0]
    const sourceDir = resolve(RENDERER_BUSINESS_COMPONENTS_DIR, relativeBusinessSource)
    const domainIndexPath = resolve(sourceDir, 'index.ts')
    const domainReadmePath = resolve(sourceDir, 'readme.md')
    const componentName = kebabToPascalCase(entry.id)
    const componentPath = resolve(sourceDir, `${componentName}.tsx`)

    if (!existsSync(sourceDir)) {
      businessSection.add(`${entry.id}: source directory does not exist: ${entry.source}.`)
      continue
    }

    if (!existsSync(domainIndexPath)) {
      businessSection.add(`${entry.id}: active business domain must provide index.ts.`)
    } else {
      const domainIndexSource = readFileSync(domainIndexPath, 'utf-8')
      if (!domainIndexSource.includes(`'./${componentName}'`)) {
        businessSection.add(
          `${entry.id}: active business domain index.ts must export ./${componentName}.`
        )
      }
    }

    if (!existsSync(domainReadmePath)) {
      businessSection.add(`${entry.id}: active business domain must provide readme.md.`)
    }

    if (!existsSync(componentPath)) {
      businessSection.add(
        `${entry.id}: active business component file does not exist: ${componentName}.tsx.`
      )
    }

    if (!businessRootIndexSource.includes(`'./${domainName}'`)) {
      businessSection.add(`${entry.id}: components/business/index.ts must export ./${domainName}.`)
    }
  }
}

function checkRendererRegistries(context, report) {
  checkComponentLibraryRegistry(report)
  checkToolRenderRegistry(context, report)
  checkPromptFeatureManifests(report)
  checkRendererPageRegistry(report)
  checkSettingsPageRegistry(report)
  checkComponentLibraryPreviewRuntime(report)
  checkBusinessComponentCatalog(report)
}

export { checkRendererRegistries }
