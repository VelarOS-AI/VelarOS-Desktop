import {
  type ModelProviderCollectionApi,
  type ProviderScriptManifest,
} from '@velaros-ai/velaros/model'
import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

export function createTestModelProviderCollection(
  manifests: readonly ProviderScriptManifest[] = []
): ModelProviderCollectionApi {
  const runtime = createModelRuntimeComposition({
    providerScripts: {
      cwd: process.cwd(),
      homeDir: process.cwd(),
      configPaths: [],
    },
  })
  manifests.forEach((manifest, index) => {
    runtime.providerScriptRegistry.registerSource({
      source: `module.exports = { manifest: ${JSON.stringify(manifest)} }`,
      scriptPath: `/tmp/velaros-model-provider-fixture-${index}.cjs`,
    })
  })
  return runtime.providerCollection
}
