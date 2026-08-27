import { resolve } from 'node:path'

import type { Plugin } from 'vite'

import type { DesktopBuildTimeModCompositionConfig } from '../../../scripts/build/desktopBuildTimeModComposition.mjs'
import {
  DesktopBuildTimeModCompositionEnv,
  resolveDesktopBuildTimeModComposition,
} from '../../../scripts/build/desktopBuildTimeModComposition.mjs'

export {
  type DesktopBuildTimeModCompositionConfig,
  DesktopBuildTimeModCompositionEnv,
  resolveDesktopBuildTimeModComposition,
}

export function createDesktopBuildTimeModCompositionPlugin(input: {
  readonly kind: 'main' | 'renderer'
  readonly defaultModulePath: string
  readonly composition: DesktopBuildTimeModCompositionConfig | null
}): Plugin {
  const defaultModulePath = resolve(input.defaultModulePath)
  const entryPath =
    input.kind === 'main' ? input.composition?.mainEntryPath : input.composition?.rendererEntryPath

  return {
    name: `velaros-desktop-build-time-mod-composition-${input.kind}`,
    enforce: 'pre',
    load(id) {
      if (!entryPath || resolve(id.split('?', 1)[0]) !== defaultModulePath) return null
      this.addWatchFile(input.composition!.configPath)
      this.addWatchFile(entryPath)
      return `export * from ${JSON.stringify(entryPath)}`
    },
  }
}
