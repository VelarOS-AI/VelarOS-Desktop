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
  // kernel 簇拆至 sibling 仓 velaros-kernel（2026-07-24 K2）：core/model-runtime 哨兵文件改读
  // sibling 源码（kernel 仓暂无 arch-guard，监督权先留本仓）。
  coreChatFile: '../velaros-kernel/packages/core/src/constants/chat.ts',
  coreModelProviderManifestFile: '../velaros-kernel/packages/core/src/constants/modelProviderManifest.ts',
  mainAppRuntimeConfigFile: 'apps/desktop/src/main/config/AppRuntimeConfig.ts',
  mainModelServiceFile: 'apps/desktop/src/main/model/Service.ts',
  modelAdapterRegistryFile: '../velaros-kernel/packages/model-runtime/src/ModelAdapterRegistry.ts',
  rendererI18nMessagesDir: 'apps/desktop/src/renderer/src/i18n/messages',
  rendererChatRuntimeReadmeFile: 'apps/desktop/src/renderer/src/hooks/chat/runtime/readme.md',
  mainProcessBootstrapFile: 'apps/desktop/src/main/bootstrap/Bootstrap.ts',
  rendererStylesDir: 'apps/desktop/src/renderer/src/styles',
  rendererIndexCssFile: 'apps/desktop/src/renderer/src/index.css',
  rendererWorkbenchFeatureDir: 'apps/desktop/src/renderer/src/features/workbench',
  rendererWorkbenchStyleFile: 'apps/desktop/src/renderer/src/styles/features/workbench/WorkbenchPage.module.css',
  // ui 簇拆至 sibling 仓 velaros-ui（2026-07-24 U2）：设计令牌哨兵改读 sibling 源码（同 kernel 判例）。
  uiFoundationDesignTokensFile: '../velaros-ui/packages/ui/src/styles/tokens/design-tokens.css',
  modulesDocsIndexFile: 'docs/modules/readme.md',
  modulesDocsDir: 'docs/modules',
} as const

export { VelarosPaths }
