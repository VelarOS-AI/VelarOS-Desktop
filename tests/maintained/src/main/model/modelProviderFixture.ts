import { ModelProviderCollection, type ProviderScriptManifest } from '@velaros-ai/model-runtime'
import { ProviderScriptRegistry } from '@velaros-ai/model-runtime/node'

export function createTestModelProviderCollection(
  manifests: readonly ProviderScriptManifest[] = []
): ModelProviderCollection {
  const registry = new ProviderScriptRegistry({
    cwd: process.cwd(),
    homeDir: process.cwd(),
    configPaths: [],
  })
  manifests.forEach((manifest, index) => {
    registry.registerSource({
      source: `module.exports = { manifest: ${JSON.stringify(manifest)} }`,
      scriptPath: `/tmp/velaros-model-provider-fixture-${index}.cjs`,
    })
  })
  return new ModelProviderCollection(registry)
}
