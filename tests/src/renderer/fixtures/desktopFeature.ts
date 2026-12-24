import type { DesktopFeature } from '@velaros/ipc'

export function installedFeature(
  id: string,
  overrides: Partial<DesktopFeature> = {}
): DesktopFeature {
  return {
    schemaVersion: 1,
    id,
    name: id,
    description: '',
    version: '1.0.0',
    prompt: '',
    source: 'native',
    diagnostics: [],
    toolDependencies: [],
    generation: '00000000-0000-4000-8000-000000000001',
    installed: true,
    enabled: true,
    builtin: false,
    grants: [],
    ...overrides,
  }
}
