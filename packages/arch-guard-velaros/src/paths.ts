/**
 * VelarOS 项目特有的路径表。
 *
 * 该模块是"注入到 @velaros-ai/arch-guard 通用规则的项目坐标"。
 * 注意：这里只放相对项目根的路径片段，绝对路径在 plugin 内由 config.rootDir 拼接。
 */
const VelarosPaths = {
  packagesDir: 'packages',
  docsDir: 'docs',
  rendererAliasDir: 'src/renderer/src',
  sharedAliasDir: 'src/shared',
  rendererI18nMessagesDir: 'src/renderer/src/i18n/messages',
  rendererStylesDir: 'src/renderer/src/styles',
  rendererIndexCssFile: 'src/renderer/src/index.css',
  uiFoundationDesignTokensFile: 'node_modules/@velaros-ai/ui/dist/styles/tokens/design-tokens.css',
} as const

export { VelarosPaths }
