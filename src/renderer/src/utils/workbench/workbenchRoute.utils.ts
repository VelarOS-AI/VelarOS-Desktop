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

/** hook 发起的项目窗口：要求把 root 正式注册进项目工作区，而不是 transient 项目。 */
export function getStandaloneWorkbenchRegisterProject(search: string): boolean {
  return new URLSearchParams(search).get('registerProject') === '1'
}
