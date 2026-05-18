/**
 * VelarOS 项目特有的路径表。
 *
 * 该模块是"注入到 @velaros/arch-guard 通用规则的项目坐标"。
 * 注意：这里只放相对项目根的路径片段，绝对路径在 plugin 内由 config.rootDir 拼接。
 */
const VelarosPaths = {
  packagesDir: 'packages',
  scriptsDir: 'scripts',
  srcDir: 'src',
  docsDir: 'docs',
  rendererAliasDir: 'src/renderer/src',
  rendererComponentLibraryDir: 'src/renderer/src/features/componentLibrary',
  sharedAliasDir: 'src/shared',
  coreChatFile: 'packages/core/src/constants/chat.ts',
  coreModelProviderManifestFile: 'packages/core/src/constants/modelProviderManifest.ts',
  mainAppRuntimeConfigFile: 'src/main/config/AppRuntimeConfig.ts',
  mainModelServiceFile: 'src/main/model/Service.ts',
  modelAdapterRegistryFile: 'packages/model-runtime/src/ModelAdapterRegistry.ts',
  rendererI18nMessagesDir: 'src/renderer/src/i18n/messages',
  rendererChatRuntimeReadmeFile: 'src/renderer/src/hooks/chat/runtime/readme.md',
  mainProcessBootstrapFile: 'src/main/bootstrap/Bootstrap.ts',
  rendererStylesDir: 'src/renderer/src/styles',
  rendererIndexCssFile: 'src/renderer/src/index.css',
  rendererWorkbenchFeatureDir: 'src/renderer/src/features/workbench',
  rendererWorkbenchStyleFile: 'src/renderer/src/styles/features/workbench/WorkbenchPage.module.css',
  uiFoundationDesignTokensFile: 'packages/ui-foundation/src/styles/design-tokens.css',
  modulesDocsIndexFile: 'docs/modules/readme.md',
  modulesDocsDir: 'docs/modules',
} as const

export { VelarosPaths }
