/**
 * VelarOS 项目特有的路径表。
 *
 * 该模块是"注入到 @velaros-ai/arch-guard 通用规则的项目坐标"。
 * 注意：这里只放相对项目根的路径片段，绝对路径在 plugin 内由 config.rootDir 拼接。
 */
const VelarosPaths = {
  packagesDir: 'packages',
  scriptsDir: 'scripts',
  srcDir: 'src',
  docsDir: 'docs',
  rendererAliasDir: 'src/renderer/src',
  sharedAliasDir: 'src/shared',
  // 独立包内部质量门归各自仓；Desktop 只核对实际安装并参与构建的发布产物。
  modelProviderCollectionFile:
    'node_modules/@velaros-ai/model/dist/impl/providers/ModelProviderCollection.js',
  modelProviderManifestFile: 'node_modules/@velaros-ai/model/dist/contract/constants.js',
  mainModelServiceFile: 'src/main/platform/application/services/ModelService.ts',
  modelAdapterRegistryFile: 'node_modules/@velaros-ai/model/dist/impl/composition/ModelAdapterRegistry.js',
  rendererI18nMessagesDir: 'src/renderer/src/i18n/messages',
  rendererChatRuntimeReadmeFile: 'src/renderer/src/hooks/chat/runtime/readme.md',
  mainProcessBootstrapFile: 'src/main/platform/bootstrap/runtime/application.ts',
  rendererStylesDir: 'src/renderer/src/styles',
  rendererIndexCssFile: 'src/renderer/src/index.css',
  uiFoundationDesignTokensFile: 'node_modules/@velaros-ai/ui/dist/styles/tokens/design-tokens.css',
  modulesDocsIndexFile: 'docs/modules/readme.md',
  modulesDocsDir: 'docs/modules',
} as const

export { VelarosPaths }
