export const GeneratedDirectories: Readonly<{
  localData: '.velaros/data'
  workspaceState: '.velaros/workspace'
  electron: 'build/electron'
  buildCache: 'build/cache'
  sidecar: 'build/sidecar-host'
  plugins: 'artifacts/plugins'
  releaseMetadata: 'artifacts/release-metadata'
  skills: 'artifacts/skills'
  desktopRelease: 'artifacts/desktop'
  releaseCandidates: 'artifacts/candidates'
}>

export type GeneratedDirectoryKey = keyof typeof GeneratedDirectories

export function resolveGeneratedPath(
  repositoryRoot: string,
  directory: GeneratedDirectoryKey,
  ...segments: string[]
): string
