export interface LinkedVelarosPackageRoot {
  readonly name: string
  readonly logicalRoot: string
  readonly realRoot: string
}

export function isPathInside(path: string, root: string): boolean
export function listLinkedVelarosPackageRoots(
  desktopRoot: string
): readonly LinkedVelarosPackageRoot[]
export function linkedPackageExportsReady(entry: LinkedVelarosPackageRoot): boolean
export function linkedPackageDistFingerprint(
  entry: LinkedVelarosPackageRoot
): string | null
export function isLinkedPackageDistPath(
  path: string,
  entries: readonly LinkedVelarosPackageRoot[]
): boolean
