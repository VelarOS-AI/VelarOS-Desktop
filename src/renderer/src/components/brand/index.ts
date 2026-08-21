/** 壳级品牌端口：只转发 Mod 贡献，不在 renderer host 保存能力实现。 */
export * from './GoogleBrandIcon'
export * from '@mods/agent-engines/renderer/brand/AgentEngineBrandIcon'
export * from '@mods/agent-engines/renderer/brand/agentEngineDisplayName'
export * from '@mods/browser/renderer/brand/ChromeBrowserIcon'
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
