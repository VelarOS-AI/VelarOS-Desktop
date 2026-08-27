export const DesktopBuildTimeModCompositionEnv: 'VELAROS_DESKTOP_MOD_COMPOSITION'

export interface DesktopBuildTimeModCompositionConfig {
  readonly configPath: string
  readonly mainEntryPath: string
  readonly rendererEntryPath: string
  readonly sourceRoots: readonly string[]
}

export function resolveDesktopBuildTimeModComposition(
  configPathValue: string | undefined,
  cwd?: string
): DesktopBuildTimeModCompositionConfig | null
