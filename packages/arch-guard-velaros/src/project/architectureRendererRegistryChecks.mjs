// renderer 注册表检查：页面定义单源驱动路由与侧栏，提示特性白名单来自共享清单。
import { existsSync, readFileSync } from 'node:fs'

import ts from 'typescript'

import { collectFilesIfExists } from './architectureFileUtils.mjs'
import {
  RENDERER_APP_FILE,
  RENDERER_PAGE_DEFINITIONS_FILE,
  RENDERER_PAGE_REGISTRY_FILE,
  RENDERER_PAGE_TYPES_FILE,
  RENDERER_PAGES_DIR,
  RENDERER_SIDEBAR_FILE,
  RENDERER_SIDEBAR_NAVIGATION_FILE,
} from './architecturePaths.mjs'

function checkRendererPageRegistry(report) {
  const pageSection = report.section('Renderer page registry')
  const pageRegistrySource = readFileSync(RENDERER_PAGE_REGISTRY_FILE, 'utf-8')
  const pageTypesSource = readFileSync(RENDERER_PAGE_TYPES_FILE, 'utf-8')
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
    !pageRegistrySource.includes('PageDefinitions') ||
    !pageRegistrySource.includes('NavigationPages')
  ) {
    pageSection.add(
      'pages/registry/pageRegistry.tsx 必须消费页面定义单源，并从同一份 PageDefinitions 派生导航。'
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

  const pageTypes = ts.createSourceFile(
    RENDERER_PAGE_TYPES_FILE,
    pageTypesSource,
    ts.ScriptTarget.Latest,
    true
  )
  const definitionType = pageTypes.statements.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'PageDefinition'
  )
  const definitionFields = new Set(
    definitionType?.members.map((member) => member.name?.getText(pageTypes))
  )
  if (
    ['id', 'path', 'labelKey', 'icon', 'showInSidebar', 'render'].some(
      (field) => !definitionFields.has(field)
    )
  ) {
    pageSection.add('页面定义类型必须包含页面身份、路径、文案键、图标、导航可见性与渲染器。')
  }

  if (
    !appSource.includes('PageDefinitions.map') ||
    !appSource.includes('definition.render') ||
    /<Route\s+path=\{getPagePath\(/.test(appSource) ||
    /from\s+['"]\.\/pages\/[A-Z]\w*Page['"]/.test(appSource)
  ) {
    pageSection.add(
      'App.tsx must render main page routes from PageDefinitions instead of binding individual page components.'
    )
  }

  if (!sidebarSource.includes('NavigationPages')) {
    pageSection.add('Sidebar.tsx must consume navigation derived from the page registry.')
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
  checkRendererPageRegistry(report)
}

export { checkRendererRegistries }
