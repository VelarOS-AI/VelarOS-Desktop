import { readFileSync } from 'node:fs'

import {
  CORE_CHAT_FILE,
  CORE_MODEL_PROVIDER_MANIFEST_FILE,
  MAIN_MODEL_SERVICE_FILE,
  MODEL_ADAPTER_REGISTRY_FILE,
} from './architecturePaths.mjs'

function checkModelProviderBindings(_context, report) {
  const modelSection = report.section('Model provider manifest bindings')
  const coreModelProviderManifestSource = readFileSync(CORE_MODEL_PROVIDER_MANIFEST_FILE, 'utf-8')
  const coreChatSource = readFileSync(CORE_CHAT_FILE, 'utf-8')
  const modelAdapterRegistrySource = readFileSync(MODEL_ADAPTER_REGISTRY_FILE, 'utf-8')
  const mainModelServiceSource = readFileSync(MAIN_MODEL_SERVICE_FILE, 'utf-8')

  if (
    !coreModelProviderManifestSource.includes('ModelProviderOperationalManifests') ||
    !coreModelProviderManifestSource.includes('adapterKind') ||
    !coreModelProviderManifestSource.includes('validationKind')
  ) {
    modelSection.add(
      'modelProviderManifest.ts must bind provider ids to adapterKind and validationKind.'
    )
  }

  if (
    !coreChatSource.includes('ModelProviderManifests') ||
    !coreChatSource.includes('getModelProviderManifest') ||
    !coreChatSource.includes('defaultModel')
  ) {
    modelSection.add(
      'constants/chat.ts must derive full provider manifests/presets from modelProviderManifest.ts and modelCatalog defaults.'
    )
  }

  if (
    !modelAdapterRegistrySource.includes('getModelProviderIdsByAdapterKind') ||
    modelAdapterRegistrySource.includes('DirectOpenAICompatibleProviderIds') ||
    modelAdapterRegistrySource.includes("['openrouter', 'openai']") ||
    modelAdapterRegistrySource.includes("['custom']")
  ) {
    modelSection.add(
      'ModelAdapterRegistry must assemble adapter provider ids from getModelProviderIdsByAdapterKind.'
    )
  }

  if (
    !mainModelServiceSource.includes('getModelProviderManifest') ||
    !mainModelServiceSource.includes('validationKind') ||
    mainModelServiceSource.includes('isOpenRouterCompatibleProvider') ||
    /switch\s*\(\s*request\.provider\s*\)/.test(mainModelServiceSource)
  ) {
    modelSection.add(
      'ModelService provider validation must branch on provider manifest validationKind, not raw provider literals.'
    )
  }
}

export { checkModelProviderBindings }
