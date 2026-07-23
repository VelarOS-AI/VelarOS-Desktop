/**
 * VelarOS 项目特有的路径表。
 *
 * 该模块是"注入到 @velaros/arch-guard 通用规则的项目坐标"。
 * 注意：这里只放相对项目根的路径片段，绝对路径在 plugin 内由 config.rootDir 拼接。
 */
const VelarosPaths = {
  packagesDir: 'packages',
  scriptsDir: 'scripts',
  srcDir: 'apps/desktop/src',
  docsDir: 'docs',
  rendererAliasDir: 'apps/desktop/src/renderer/src',
  rendererComponentLibraryDir: 'apps/desktop/src/renderer/src/features/componentLibrary',
  sharedAliasDir: 'apps/desktop/src/shared',
  coreChatFile: 'packages/core/src/constants/chat.ts',
  coreModelProviderManifestFile: 'packages/core/src/constants/modelProviderManifest.ts',
  mainAppRuntimeConfigFile: 'apps/desktop/src/main/config/AppRuntimeConfig.ts',
  mainModelServiceFile: 'apps/desktop/src/main/model/Service.ts',
  modelAdapterRegistryFile: 'packages/model-runtime/src/ModelAdapterRegistry.ts',
  rendererI18nMessagesDir: 'apps/desktop/src/renderer/src/i18n/messages',
  rendererChatRuntimeReadmeFile: 'apps/desktop/src/renderer/src/hooks/chat/runtime/readme.md',
  mainProcessBootstrapFile: 'apps/desktop/src/main/bootstrap/Bootstrap.ts',
  rendererStylesDir: 'apps/desktop/src/renderer/src/styles',
  rendererIndexCssFile: 'apps/desktop/src/renderer/src/index.css',
  rendererWorkbenchFeatureDir: 'apps/desktop/src/renderer/src/features/workbench',
  rendererWorkbenchStyleFile: 'apps/desktop/src/renderer/src/styles/features/workbench/WorkbenchPage.module.css',
  uiFoundationDesignTokensFile: 'packages/ui/src/styles/tokens/design-tokens.css',
  modulesDocsIndexFile: 'docs/modules/readme.md',
  modulesDocsDir: 'docs/modules',
} as const

export { VelarosPaths }
