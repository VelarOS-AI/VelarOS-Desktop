import { type ComponentType } from 'react'

let appRuntimeModulePromise: Nullable<Promise<{ default: ComponentType }>> = null

/** Cached dynamic import for the AppRuntime code-split chunk. */
export function getAppRuntimeModulePromise(): Promise<{ default: ComponentType }> {
  appRuntimeModulePromise ??= import('../AppRuntime').then((module) => ({
    default: module.AppRuntime,
  }))

  return appRuntimeModulePromise
}
