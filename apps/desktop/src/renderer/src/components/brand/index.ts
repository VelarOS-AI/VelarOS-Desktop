export * from './ChromeBrowserIcon'
export * from './GoogleBrandIcon'
// VelarSailMark 随 pass-3b1 收入 @velaros-ai/ui/conversation；宿主 brand 门面转为再导出，
// 壳消费点（StartupIntro / 侧边栏 / 登录页等）零改动。
// 它现在**只做品牌标识**：会话里「思考中」那一行的运行图标已改回旋转指示器——帆标表达的是
// 「Velar 在跑」，而外部引擎会话不是 Velar 在跑（判据见 InlineRuntimeNotice 的判决注释）。
export {
  VelarSailMark,
  type VelarSailMarkMotion,
  type VelarSailMarkSize,
  type VelarSailMarkWindLineMotion,
} from '@velaros-ai/ui/conversation'
