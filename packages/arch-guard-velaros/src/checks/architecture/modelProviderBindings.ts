import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'

import { VelarosPaths } from '../../paths'

const modelProviderBindings = defineCheck({
  id: 'velaros/model-provider-bindings',
  title: 'Model Provider Bindings',
  description:
    '模型 provider、adapter 和 validation 规则必须由独立 Model 包持有，避免散落 provider 字符串。',
  verifies: [
    'model-runtime ProviderManifest 是否绑定 adapterKind 和 validationKind。',
    'model-runtime ModelProviderCollection 是否组合清单、目录与注入的 provider script。',
    'model-runtime adapter registry 是否通过注入的 provider collection 装配 provider。',
    'main ModelService 是否通过注入的 provider collection 按 validationKind 分支。',
  ],
  tags: ['velaros', 'model'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const modelSection = report.section('Model provider manifest bindings')
    const modelProviderManifestSource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.modelProviderManifestFile)
    )
    const modelProviderCollectionSource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.modelProviderCollectionFile)
    )
    const modelAdapterRegistrySource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.modelAdapterRegistryFile)
    )
    const mainModelServiceSource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.mainModelServiceFile)
    )

    if (
      !modelProviderManifestSource.includes('ModelProviderOperationalManifests') ||
      !modelProviderManifestSource.includes('adapterKind') ||
      !modelProviderManifestSource.includes('validationKind')
    ) {
      modelSection.add(
        'model-runtime ProviderManifest must bind provider ids to adapterKind and validationKind.'
      )
    }

    if (
      !modelProviderCollectionSource.includes('ModelProviderOperationalManifests') ||
      !modelProviderCollectionSource.includes('requireCatalog') ||
      !modelProviderCollectionSource.includes('providerScripts')
    ) {
      modelSection.add(
        'ModelProviderCollection must compose built-in manifests, catalogs and injected provider scripts.'
      )
    }

    if (
      !modelAdapterRegistrySource.includes('providers.getProviderIdsByAdapterKind') ||
      modelAdapterRegistrySource.includes('DirectOpenAICompatibleProviderIds') ||
      modelAdapterRegistrySource.includes("['openrouter', 'openai']") ||
      modelAdapterRegistrySource.includes("['custom']")
    ) {
      modelSection.add(
        'ModelAdapterRegistry must assemble adapter provider ids from the injected provider collection.'
      )
    }

    if (
      !mainModelServiceSource.includes('providerCollection') ||
      !mainModelServiceSource.includes('validationKind') ||
      mainModelServiceSource.includes('isOpenRouterCompatibleProvider') ||
      /switch\s*\(\s*request\.provider\s*\)/.test(mainModelServiceSource)
    ) {
      modelSection.add(
        'ModelService provider validation must branch on provider manifest validationKind, not raw provider literals.'
      )
    }
  },
})

function readSourceIfExists(readSource: (filePath: string) => string, filePath: string): string {
  return existsSync(filePath) ? readSource(filePath) : ''
}

export { modelProviderBindings }
