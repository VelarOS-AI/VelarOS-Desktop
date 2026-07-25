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
  RENDERER_COMPONENT_LIBRARY_HTML_FILE,
  RENDERER_COMPONENT_LIBRARY_MAIN_FILE,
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
  ROOT_DIR,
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
      toolRenderSection.add(`${file}: 工具渲染必须在注册目录声明，不得在渲染实现里直接注册。`)
    }
  }

  // tool-render 入包后由 tsc 构建，Vite `import.meta.glob` 不可用：改显式静态注册表
  // （静态 import ./registrations/*.tool-render + registerRegistration 循环 + setFallback）。
  if (
    !rendererToolCallBlockSource.includes('./registrations/') ||
    !rendererToolCallBlockSource.includes('registerRegistration') ||
    !rendererToolCallBlockSource.includes('setFallback')
  ) {
    toolRenderSection.add(
      'ToolCallBlock must register ./registrations/*.tool-render via a static registration table (registerRegistration + setFallback).'
    )
  }

  const rendererToolRenderRegistrationFiles = collectFilesIfExists(
    RENDERER_TOOL_RENDER_REGISTRATIONS_DIR,
    new Set(['.tsx'])
  )

  for (const file of rendererToolRenderRegistrationFiles) {
    const source = readFileSync(file, 'utf-8')
    if (!source.includes('toolRenderToolNames')) {
      toolRenderSection.add(
        `${file}: tool render registrations must import tool name lists from ../toolRenderToolNames (derived from @velaros-ai/core tool metadata catalog).`
      )
    }

    if (/toolNames\s*:\s*\[/.test(source)) {
      toolRenderSection.add(
        `${file}: tool render registrations must not hard-code toolNames arrays; derive the group in tool-render/toolRenderToolNames.ts from the core catalog.`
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
    agentRuntimePromptFeaturesSource.includes('@velaros-ai/core/constants/promptFeatures') ||
    /const\s+(OfficePromptFeatures|PluginPromptFeatures|ToolPromptFeatureRequirements)\b/.test(
      agentRuntimePromptFeaturesSource
    )
  ) {
    promptSection.add(
      'agent-runtime tools/prompt-feature-policy.ts must expose only injectable prompt feature policy contracts; canonical prompt feature manifests live in @velaros-ai/core/constants/promptFeatures and are injected by the app layer.'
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
      'chatInputUtils.tsx must derive prompt feature menu options from the core-backed prompt feature manifest.'
    )
  }

  if (
    !rendererChatStreamingEventModelSource.includes('PluginPromptFeatures') ||
    /new\s+Set<ChatPromptFeatureId>\s*\(\s*\[/.test(rendererChatStreamingEventModelSource)
  ) {
    promptSection.add(
      'chatStreamingEventModel must filter enabled prompt features with PluginPromptFeatures from the core-backed prompt feature manifest.'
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
  const rendererPageDefinitionsFile = resolve(RENDERER_PAGES_DIR, 'registry/pageDefinitions.tsx')
  const rendererPageDefinitionsSource = existsSync(rendererPageDefinitionsFile)
    ? readFileSync(rendererPageDefinitionsFile, 'utf-8')
    : ''
  const rendererPageRegistrationFiles = collectFilesIfExists(RENDERER_PAGES_DIR, new Set(['.tsx']))
    .filter((file) => file.endsWith('.page.tsx'))
    .sort()

  if (
    !rendererPageRegistrySource.includes("from './pageDefinitions'") ||
    !rendererPageRegistrySource.includes('PageDefinitionList') ||
    !rendererPageRegistrySource.includes('renderPageRoute') ||
    !rendererPageRegistrySource.includes('getVisibleNavigationPageDefinitions')
  ) {
    pageSection.add(
      'pages/registry/pageRegistry.tsx 必须消费 pages/registry/pageDefinitions.tsx，并暴露路由与侧栏辅助方法。'
    )
  }

  if (
    !rendererPageDefinitionsSource.includes('PageDefinitionList') ||
    !rendererPageDefinitionsSource.includes('definePage') ||
    !rendererPageDefinitionsSource.includes('path:') ||
    !rendererPageDefinitionsSource.includes('labelKey:') ||
    !rendererPageDefinitionsSource.includes('icon:') ||
    !rendererPageDefinitionsSource.includes('render:')
  ) {
    pageSection.add('pages/registry/pageDefinitions.tsx 必须作为页面定义的单一注册表。')
  }

  for (const file of rendererPageRegistrationFiles) {
    pageSection.add(
      `${file}: 页面定义必须放在 pages/registry/pageDefinitions.tsx，不再拆成单独的 *.page.tsx 文件。`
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
      'pages/registry/pageTypes.ts 的页面定义类型必须包含路径、文案键、图标、调试门禁、会话类型和路由渲染器字段。'
    )
  }

  if (
    !rendererPagesConfigSource.includes('@/pages/registry/pageRegistry') ||
    /export\s+const\s+Pages\s*=\s*\[/.test(rendererPagesConfigSource)
  ) {
    pageSection.add(
      'config/pages.config/index.ts must re-export the page registry instead of declaring a separate Pages array.'
    )
  }

  if (
    !rendererAppSource.includes('PageDefinitions.map') ||
    !rendererAppSource.includes('renderPageRoute') ||
    /<Route\s+path=\{getPagePath\(['"](chat|memory|settings|devWorkbench)['"]\)\}/.test(
      rendererAppSource
    ) ||
    /from\s+['"]\.\/pages\/(?:ChatPage|SettingsPage|DevWorkbenchPage)['"]/.test(
      rendererAppSource
    )
  ) {
    pageSection.add(
      'App.tsx must render main page routes from PageDefinitions instead of binding individual page components.'
    )
  }

  if (
    !rendererSidebarSource.includes('getVisibleNavigationPageDefinitions') ||
    /\bshow(?:DevWorkbench|ComponentLibrary)\b/.test(rendererSidebarSource)
  ) {
    pageSection.add(
      'Sidebar.tsx must derive visible navigation pages from the page registry instead of duplicating dev gates.'
    )
  }

  if (
    !rendererSidebarNavigationSource.includes('pages.map') ||
    rendererSidebarNavigationSource.includes('@phosphor-icons/react') ||
    /id:\s*['"](chat|workbench|memory|devWorkbench|settings)['"]/.test(
      rendererSidebarNavigationSource
    )
  ) {
    pageSection.add(
      'SidebarNavigation.tsx must render the provided page definitions instead of hard-coding labels/icons.'
    )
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
      'pages/registry/settingsPageTabs.tsx 必须作为设置页 tab、focus、label、可见性和渲染器的单一注册表。'
    )
  }

  if (
    !rendererSettingsPageSource.includes('getVisibleSettingsTabDefinitions') ||
    !rendererSettingsPageSource.includes('definition.render')
  ) {
    settingsSection.add(
      'SettingsPage 必须根据 pages/registry/settingsPageTabs.tsx 的定义渲染 tab。'
    )
  }

  if (
    /export\s+type\s+SettingsTab\s*=/.test(rendererSettingsPageSource) ||
    /\bconst\s+tabs\s*=\s*\[/.test(rendererSettingsPageSource)
  ) {
    settingsSection.add(
      'SettingsPage 不得重新声明 SettingsTab 或硬编码 tabs 数组；请改 pages/registry/settingsPageTabs.tsx。'
    )
  }

  const settingsRouteGuardsUseRouteRegistry =
    rendererSettingsRouteGuardsSource.includes("from '@/pages/registry/settingsPageTabs'") ||
    rendererSettingsRouteGuardsSource.includes("from '@/pages/registry/settingsRouteContract'")

  if (/value\s*===\s*['"]/.test(rendererSettingsRouteGuardsSource) || !settingsRouteGuardsUseRouteRegistry) {
    settingsSection.add(
      'settingsRouteGuards 必须从 pages/registry/settingsPageTabs.tsx 或纯 settingsRouteContract 转出守卫，不得重复 tab/focus 字面量。'
    )
  }
}

function checkComponentLibraryPreviewRuntime(report) {
  const previewSection = report.section('Component library preview runtime')
  const rendererComponentLibraryMainSource = existsSync(RENDERER_COMPONENT_LIBRARY_MAIN_FILE)
    ? readFileSync(RENDERER_COMPONENT_LIBRARY_MAIN_FILE, 'utf-8')
    : ''
  const rendererComponentLibraryPreviewRuntimeSource = existsSync(
    RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE
  )
    ? readFileSync(RENDERER_COMPONENT_LIBRARY_PREVIEW_RUNTIME_FILE, 'utf-8')
    : ''
  const devComponentLibraryBrowserSource = existsSync(
    resolve(ROOT_DIR, 'scripts/dev/devComponentLibraryBrowser.mjs')
  )
    ? readFileSync(resolve(ROOT_DIR, 'scripts/dev/devComponentLibraryBrowser.mjs'), 'utf-8')
    : ''
  const rendererRootRuntimeSource = readFileSync(RENDERER_ROOT_RUNTIME_FILE, 'utf-8')
  const rendererSystemConfigStateSource = readFileSync(RENDERER_SYSTEM_CONFIG_STATE_FILE, 'utf-8')

  if (
    !existsSync(RENDERER_COMPONENT_LIBRARY_HTML_FILE) ||
    !devComponentLibraryBrowserSource.includes('index.component-library.html')
  ) {
    previewSection.add(
      'Component library must use apps/desktop/src/renderer/index.component-library.html as the standalone browser entry.'
    )
  }

  if (
    !rendererComponentLibraryMainSource.includes('ComponentLibraryPreviewRuntime')
  ) {
    previewSection.add(
      'main.component-library.tsx must mount ComponentLibraryPreviewRuntime as the standalone browser entry.'
    )
  }

  if (
    rendererRootRuntimeSource.includes('ComponentLibraryPreviewRuntime') ||
    rendererRootRuntimeSource.includes('isComponentLibraryPreviewRuntime') ||
    rendererRootRuntimeSource.includes('/component-library')
  ) {
    previewSection.add(
      'RootRuntime must not embed component-library preview routing; use main.component-library.tsx instead.'
    )
  }

  if (
    !rendererComponentLibraryPreviewRuntimeSource.includes(
      "import('../pages/ComponentLibraryPage')"
    ) ||
    !rendererComponentLibraryPreviewRuntimeSource.includes('<LazyComponentLibraryPage />') ||
    !rendererComponentLibraryPreviewRuntimeSource.includes('<GlobalMessageProvider>')
  ) {
    previewSection.add(
      'componentLibraryPreviewRuntime must lazy-load ComponentLibraryPage with GlobalMessageProvider.'
    )
  }

  if (
    /import\s+{[^}]*\bComponentLibraryPage\b[^}]*}\s+from\s+['"]\.\.\/pages\/ComponentLibraryPage['"]/.test(
      rendererComponentLibraryPreviewRuntimeSource
    )
  ) {
    previewSection.add(
      'componentLibraryPreviewRuntime must lazy-load ComponentLibraryPage instead of importing it eagerly.'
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
      businessSection.add(`${entry.id}: business 组件目录项必须提供组件库示例。`)
    }

    if (entry.status !== 'active') {
      continue
    }

    if (!entry.source.startsWith('components/business/')) {
      businessSection.add(`${entry.id}: active business 组件必须位于 components/business 目录。`)
      continue
    }

    const businessImportOk =
      entry.publicImport === '@business' ||
      entry.publicImport.startsWith('@business/') ||
      entry.publicImport.startsWith('@/components/business') ||
      entry.publicImport.startsWith('@components/business')

    if (!businessImportOk) {
      businessSection.add(`${entry.id}: active business 组件必须暴露 @business 公共导入。`)
    }

    const relativeBusinessSource = entry.source.slice('components/business/'.length)
    const domainName = relativeBusinessSource.split('/')[0]
    const sourceDir = resolve(RENDERER_BUSINESS_COMPONENTS_DIR, relativeBusinessSource)
    const domainIndexPath = resolve(sourceDir, 'index.ts')
    const domainReadmePath = resolve(sourceDir, 'readme.md')
    const componentName = kebabToPascalCase(entry.id)
    const componentPath = resolve(sourceDir, `${componentName}.tsx`)

    if (!existsSync(sourceDir)) {
      businessSection.add(`${entry.id}: source 目录不存在：${entry.source}。`)
      continue
    }

    if (!existsSync(domainIndexPath)) {
      businessSection.add(`${entry.id}: active business 域必须提供 index.ts。`)
    } else {
      const domainIndexSource = readFileSync(domainIndexPath, 'utf-8')
      if (!domainIndexSource.includes(`'./${componentName}'`)) {
        businessSection.add(
          `${entry.id}: active business 域 index.ts 必须导出 ./${componentName}。`
        )
      }
    }

    if (!existsSync(domainReadmePath)) {
      businessSection.add(`${entry.id}: active business 域必须提供 readme.md。`)
    }

    if (!existsSync(componentPath)) {
      businessSection.add(`${entry.id}: active business 组件文件不存在：${componentName}.tsx。`)
    }

    if (!businessRootIndexSource.includes(`'./${domainName}'`)) {
      businessSection.add(`${entry.id}: components/business/index.ts 必须导出 ./${domainName}。`)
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
