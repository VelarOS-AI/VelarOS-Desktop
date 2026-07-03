import { getPagePath } from '@utils/app/layout.utils'

export function isStandaloneWorkbenchRoute(pathname: string, search: string): boolean {
  return (
    pathname === getPagePath('workbench') &&
    new URLSearchParams(search).get('standalone') === '1'
  )
}

export function getStandaloneWorkbenchProjectId(search: string): Nullable<string> {
  return new URLSearchParams(search).get('projectId')
}

export function getStandaloneWorkbenchProjectRootPath(search: string): Nullable<string> {
  return new URLSearchParams(search).get('projectRootPath')
}
