// renderer 注册表检查：页面定义单源驱动路由与侧栏，提示特性白名单来自共享清单。
import { existsSync, readFileSync } from 'node:fs'

import { collectFilesIfExists } from './architectureFileUtils.mjs'
import {
  RENDERER_APP_FILE,
  RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE,
  RENDERER_PAGE_DEFINITIONS_FILE,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_CONFIG_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
} from './architecturePaths.mjs'

function checkPromptFeatureWhitelist(report) {
  const eventModelSource = readFileSync(RENDERER_CHAT_STREAMING_EVENT_MODEL_FILE, 'utf-8')

  if (
    !eventModelSource.includes('PluginPromptFeatures') ||
    /new\s+Set<ChatPromptFeatureId>\s*\(\s*\[/.test(eventModelSource)
  ) {
    report
      .section('Prompt feature manifests')
      .add(
        'chatStreamingEventModel must filter enabled prompt features with DesktopPluginPromptFeatures from @shared/capabilities/DesktopPromptFeatures instead of a hand-written set.'
      )
  }
}

function checkRendererPageRegistry(report) {
  const pageSection = report.section('Renderer page registry')
  const pageRegistrySource = readFileSync(RENDERER_PAGE_REGISTRY_FILE, 'utf-8')
  const pageTypesSource = readFileSync(RENDERER_PAGE_TYPES_FILE, 'utf-8')
  const pagesConfigSource = readFileSync(RENDERER_PAGES_CONFIG_FILE, 'utf-8')
  const appSource = readFileSync(RENDERER_APP_FILE, 'utf-8')
  const sidebarSource = readFileSync(RENDERER_SIDEBAR_FILE, 'utf-8')
  const sidebarNavigationSource = readFileSync(RENDERER_SIDEBAR_NAVIGATION_FILE, 'utf-8')
  const pageDefinitionsSource = existsSync(RENDERER_PAGE_DEFINITIONS_FILE)
    ? readFileSync(RENDERER_PAGE_DEFINITIONS_FILE, 'utf-8')
    : ''
  const pageRegistrationFiles = collectFilesIfExists(RENDERER_PAGES_DIR, new Set(['.tsx']))
    .filter((file) => file.endsWith('.page.tsx'))
    .sort()

  if (
    !pageRegistrySource.includes("from './pageDefinitions'") ||
    !pageRegistrySource.includes('PageDefinitionList') ||
    !pageRegistrySource.includes('renderPageRoute') ||
    !pageRegistrySource.includes('getVisibleNavigationPageDefinitions')
  ) {
    pageSection.add(
      'pages/registry/pageRegistry.tsx 必须消费 pages/registry/pageDefinitions.tsx，并暴露路由与侧栏辅助方法。'
    )
  }

  if (
    !pageDefinitionsSource.includes('PageDefinitionList') ||
    !pageDefinitionsSource.includes('definePage') ||
    !pageDefinitionsSource.includes('path:') ||
    !pageDefinitionsSource.includes('labelKey:') ||
    !pageDefinitionsSource.includes('icon:') ||
    !pageDefinitionsSource.includes('render:')
  ) {
    pageSection.add('pages/registry/pageDefinitions.tsx 必须作为页面定义的单一注册表。')
  }

  for (const file of pageRegistrationFiles) {
    pageSection.add(
      `${file}: 页面定义必须放在 pages/registry/pageDefinitions.tsx，不再拆成单独的 *.page.tsx 文件。`
    )
  }

  if (
    !pageTypesSource.includes('labelKey') ||
    !pageTypesSource.includes('icon') ||
    !pageTypesSource.includes('devGate') ||
    !pageTypesSource.includes('sessionKind') ||
    !pageTypesSource.includes('render:')
  ) {
    pageSection.add(
      'pages/registry/pageTypes.ts 的页面定义类型必须包含路径、文案键、图标、调试门禁、会话类型和路由渲染器字段。'
    )
  }

  if (
    !pagesConfigSource.includes('@/pages/registry/pageRegistry') ||
    /export\s+const\s+Pages\s*=\s*\[/.test(pagesConfigSource)
  ) {
    pageSection.add(
      'config/pages.config/index.ts must re-export the page registry instead of declaring a separate Pages array.'
    )
  }

  if (
    !appSource.includes('PageDefinitions.map') ||
    !appSource.includes('renderPageRoute') ||
    /<Route\s+path=\{getPagePath\(/.test(appSource) ||
    /from\s+['"]\.\/pages\/[A-Z]\w*Page['"]/.test(appSource)
  ) {
    pageSection.add(
      'App.tsx must render main page routes from PageDefinitions instead of binding individual page components.'
    )
  }

  if (!sidebarSource.includes('getVisibleNavigationPageDefinitions')) {
    pageSection.add(
      'Sidebar.tsx must derive visible navigation pages from the page registry instead of duplicating dev gates.'
    )
  }

  if (
    !sidebarNavigationSource.includes('pages.map') ||
    sidebarNavigationSource.includes('@phosphor-icons/react') ||
    /\bid:\s*['"]/.test(sidebarNavigationSource)
  ) {
    pageSection.add(
      'SidebarNavigation.tsx must render the provided page definitions instead of hard-coding labels/icons.'
    )
  }
}

function checkRendererRegistries(_context, report) {
  checkPromptFeatureWhitelist(report)
  checkRendererPageRegistry(report)
}

export { checkRendererRegistries }
