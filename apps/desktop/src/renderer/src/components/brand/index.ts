export * from './AgentEngineBrandIcon'
export * from './agentEngineDisplayName'
export * from './ChromeBrowserIcon'
export * from './GoogleBrandIcon'
// VelarSailMark 随 pass-3b1 收入 @velaros-ai/ui/conversation；宿主 brand 门面转为再导出，
// 壳消费点（StartupIntro / 侧边栏 / 登录页等）零改动。
// 它同时是会话里「思考中」那一行的**Velar 执行体标记**（外部引擎会话画那家自己的品牌标）——
// 挂载点是 `ChatRunningRuntimeMark`，经组件库 `runningRuntimeMark` 槽注入。
export {
  VelarSailMark,
  type VelarSailMarkMotion,
  type VelarSailMarkSize,
  type VelarSailMarkWindLineMotion,
} from '@velaros-ai/ui/conversation'
