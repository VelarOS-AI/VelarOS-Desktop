import { type ComponentType } from 'react'

let appRuntimeModulePromise: Nullable<Promise<{ default: ComponentType }>> = null

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV) return

  performance.mark(`velaros:${label}`)
}

/** 缓存应用运行时代码分块的动态导入。 */
export function getAppRuntimeModulePromise(): Promise<{ default: ComponentType }> {
  if (!appRuntimeModulePromise) {
    markStartupTiming('app-runtime-import:start')
    appRuntimeModulePromise = import('./AppRuntime').then((module) => {
      markStartupTiming('app-runtime-import:done')
      return {
        default: module.AppRuntime,
      }
    })
  }

  return appRuntimeModulePromise
}
