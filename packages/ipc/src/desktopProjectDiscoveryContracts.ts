export interface DesktopProjectDiscoveryOptions {
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}

export interface DesktopProjectRescanResult {
  refreshedAt: number
  projectCount: number
  roots: string[]
  maxDepth: number
}

export interface DesktopDiscoveredProject {
  path: string
  name: string
  projectKinds: string[]
  markers: never[]
  packageManager: Nullable<string>
  packageName?: string
  scripts: string[]
  hasGit: boolean
  repoRoot: Nullable<string>
  lastModifiedAt: Nullable<number>
  confidence: number
}
