// 用途：为真实 Agent 评测携带调用方显式指定的厂商与模型，不继承聊天默认值。
export interface DesktopAgentLabModelSelection {
  readonly provider: string
  readonly model: string
}
