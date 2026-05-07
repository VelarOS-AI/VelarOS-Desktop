interface PageDefinition {
  id: string
  path: `/${string}`
}

export const Pages = [
  {
    id: 'chat',
    path: '/chat',
  },
  {
    id: 'workbench',
    path: '/workbench',
  },
  {
    id: 'devConsole',
    path: '/dev-console',
  },
  {
    id: 'componentLibrary',
    path: '/component-library',
  },
  {
    id: 'settings',
    path: '/settings',
  },
] as const satisfies readonly PageDefinition[]

export type PageId = (typeof Pages)[number]['id']
export type PagePath = (typeof Pages)[number]['path']

export const DefaultPageId: PageId = Pages[0].id

export const PagePathById = Pages.reduce<Record<PageId, PagePath>>(
  (paths, page) => {
    paths[page.id] = page.path
    return paths
  },
  {} as Record<PageId, PagePath>
)

export const DefaultPagePath = PagePathById[DefaultPageId]
