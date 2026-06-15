export type PackageManagerCommand = 'bun' | 'npm' | 'pnpm' | 'yarn'

export function formatWorkbenchPackageScriptName(scriptName: string): string {
  return /^[\w:-]+$/.test(scriptName) ? scriptName : JSON.stringify(scriptName)
}
