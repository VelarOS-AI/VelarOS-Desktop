import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'

import { VelarosPaths } from '../../paths'

const modelProviderBindings = defineCheck({
  id: 'velaros/model-provider-bindings',
  title: 'Model Provider Bindings',
  description:
    '模型 provider、adapter 和 validation 规则必须从 core manifest 派生，避免散落 provider 字符串。',
  verifies: [
    'core modelProviderManifest 是否绑定 adapterKind 和 validationKind。',
    'core chat provider presets 是否从 provider manifest 和 model catalog 默认值派生。',
    'model-runtime adapter registry 是否从 getModelProviderIdsByAdapterKind 装配 provider。',
    'main ModelService 是否按 validationKind 分支，而不是 switch raw provider literal。',
  ],
  tags: ['velaros', 'model'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const modelSection = report.section('Model provider manifest bindings')
    const coreModelProviderManifestSource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.coreModelProviderManifestFile)
    )
    const coreChatSource = readSourceIfExists(
      context.cache.readSource.bind(context.cache),
      resolve(context.rootDir, VelarosPaths.coreChatFile)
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
  },
})

function readSourceIfExists(readSource: (filePath: string) => string, filePath: string): string {
  return existsSync(filePath) ? readSource(filePath) : ''
}

export { modelProviderBindings }
