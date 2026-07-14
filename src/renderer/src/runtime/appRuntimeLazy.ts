import { type ComponentType } from 'react'

let appRuntimeModulePromise: Nullable<Promise<{ default: ComponentType }>> = null

/** 缓存应用运行时代码分块的动态导入。 */
export function getAppRuntimeModulePromise(): Promise<{ default: ComponentType }> {
  if (!appRuntimeModulePromise) {
    appRuntimeModulePromise = import('./AppRuntime').then((module) => ({
      default: module.AppRuntime,
    }))
  }

  return appRuntimeModulePromise
}
