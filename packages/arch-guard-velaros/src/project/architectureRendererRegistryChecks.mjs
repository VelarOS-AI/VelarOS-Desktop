// VelarOS project architecture checks.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  collectFilesIfExists,
  extractBusinessCatalogEntries,
  isInsideDirectory,
  kebabToPascalCase,
} from './architectureFileUtils.mjs'
import {
  AGENT_RUNTIME_PROMPT_FEATURES_FILE,
  RENDERER_APP_FILE,
  RENDERER_BUSINESS_COMPONENT_CATALOG_FILE,
  RENDERER_BUSINESS_COMPONENTS_DIR,
  RENDERER_BUSINESS_COMPONENTS_INDEX_FILE,
  RENDERER_CHAT_INPUT_UTILS_FILE,
  RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_CONFIG_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_SETTINGS_PAGE_FILE,
  RENDERER_SETTINGS_PAGE_TABS_FILE,
  RENDERER_SETTINGS_ROUTE_GUARDS_FILE,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
  RENDERER_TOOL_CALL_BLOCK_FILE,
  RENDERER_TOOL_RENDER_REGISTRATIONS_DIR,
  RENDERER_TOOL_RENDERS_DIR,
  SRC_DIR,
} from './architecturePaths.mjs'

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
    agentRuntimePromptFeaturesSource.includes('@velaros-ai/agent/protocol') ||
    /const\s+(OfficePromptFeatures|PluginPromptFeatures|ToolPromptFeatureRequirements)\b/.test(
      agentRuntimePromptFeaturesSource
    )
  ) {
    promptSection.add(
      'agent-runtime tools/prompt-feature-policy.ts must expose only injectable prompt feature policy contracts; canonical prompt feature manifests live in @velaros-ai/agent/protocol and are injected by the app layer.'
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
  const rendererModCatalogSource = readFileSync(
    resolve(SRC_DIR, 'mods/rendererCatalog.tsx'),
    'utf-8'
  )
  const scheduledTasksPageContributionSource = readFileSync(
    resolve(SRC_DIR, 'mods/scheduled-tasks/renderer/contribution.tsx'),
    'utf-8'
  )
  const scheduledTasksPageSource = readFileSync(
    resolve(SRC_DIR, 'mods/scheduled-tasks/renderer/features/tasks/TasksPagePresentation.tsx'),
    'utf-8'
  )
  const hostTasksPageSource = readFileSync(resolve(RENDERER_PAGES_DIR, 'TasksPage.tsx'), 'utf-8')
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
    !rendererPageTypesSource.includes('ownerModId') ||
    !rendererPageTypesSource.includes('activeModIds') ||
    !rendererPageTypesSource.includes('modActivationReady') ||
    !rendererPageTypesSource.includes('isPageGatePending') ||
    !rendererModCatalogSource.includes('pages.map((page) => ({ ...page, ownerModId: modId }))')
  ) {
    pageSection.add(
      'Mod 页面必须由 renderer catalog 自动注入 ownerModId，并由统一页面门禁按运行态快照控制；侧边栏与路由不得各自维护 Mod 特判。'
    )
  }

  if (
    !rendererPageDefinitionsSource.includes("id: 'tasks'") ||
    !rendererPageDefinitionsSource.includes("path: '/tasks'") ||
    !hostTasksPageSource.includes('useBackgroundTasksPageModel') ||
    hostTasksPageSource.includes('ScheduledTask')
  ) {
    pageSection.add(
      'Host 必须固定注册只承载后台任务的 /tasks 页面；定时任务实现不得混回系统任务页。'
    )
  }

  if (
    !scheduledTasksPageContributionSource.includes("id: 'scheduled-tasks'") ||
    !scheduledTasksPageContributionSource.includes("path: '/scheduled-tasks'") ||
    scheduledTasksPageContributionSource.includes("id: 'tasks'") ||
    /SystemBackgroundTaskRecord|BackgroundTaskList|useBackgroundTasks/u.test(
      scheduledTasksPageSource
    )
  ) {
    pageSection.add(
      'scheduled-tasks Mod 必须通过标准 pages 轴独立注册 /scheduled-tasks，不得占用 Host 的 /tasks。'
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
    /from\s+['"]\.\/pages\/(?:ChatPage|SettingsPage|DevWorkbenchPage)['"]/.test(rendererAppSource)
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

  // 蓝图 §3.5(2026-07-29 实施细则修订第 3 条)：tab 内容从「一 tab 一渲染器」改为
  // **分区注册表收集**——builtin 与 mod 贡献同一机制，一个 tab 渲染 N 条分区。
  // 因此这里要的不再是 `definition.render`，而是「按注册表逐条分区渲染」。
  if (
    !rendererSettingsPageSource.includes('getVisibleSettingsTabDefinitions') ||
    !rendererSettingsPageSource.includes('definition.contributions') ||
    !rendererSettingsPageSource.includes('contribution.render')
  ) {
    settingsSection.add(
      'SettingsPage 必须根据 pages/registry/settingsPageTabs.tsx 的定义逐条渲染注册表分区。'
    )
  }

  // 逐分区错误边界（§3.4 / §十 10.1 铁律 3）：一个 mod 的坏设置区不许把整页设置炸成白屏。
  if (!rendererSettingsPageSource.includes('RenderErrorBoundary')) {
    settingsSection.add('SettingsPage 必须给每条设置分区包错误边界，防止单个 mod 贡献拖垮整页。')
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

  if (
    /value\s*===\s*['"]/.test(rendererSettingsRouteGuardsSource) ||
    !settingsRouteGuardsUseRouteRegistry
  ) {
    settingsSection.add(
      'settingsRouteGuards 必须从 pages/registry/settingsPageTabs.tsx 或纯 settingsRouteContract 转出守卫，不得重复 tab/focus 字面量。'
    )
  }
}

function checkBusinessComponentCatalog(report) {
  const businessSection = report.section('Business component catalog')
  const businessCatalogSource = readFileSync(RENDERER_BUSINESS_COMPONENT_CATALOG_FILE, 'utf-8')
  const businessCatalogEntries = extractBusinessCatalogEntries(businessCatalogSource)
  const businessRootIndexSource = readFileSync(RENDERER_BUSINESS_COMPONENTS_INDEX_FILE, 'utf-8')

  for (const entry of businessCatalogEntries) {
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
  checkToolRenderRegistry(context, report)
  checkPromptFeatureManifests(report)
  checkRendererPageRegistry(report)
  checkSettingsPageRegistry(report)
  checkBusinessComponentCatalog(report)
}

export { checkRendererRegistries }
