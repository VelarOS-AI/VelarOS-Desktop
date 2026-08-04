import type { CustomSubAgentDescriptor } from '@velaros-ai/agent/protocol'

/**
 * Desktop 自定义子智能体描述符：核心描述符 + **来源标注**。
 *
 * 自定义 agent 只有一张表，来源有两个：`storage/agents/*.md` 的本地文件 agent（用户手写 / 市场装）
 * 与激活 mod 贡献的 `subAgentTypes` 轴条目。`sourceModId` 只在后者出现——设置页据此渲染
 * 「来自 mod「x」」，用户因此看得出停用哪个 mod 会带走哪个 agent。
 */
export interface DesktopCustomAgentDescriptor extends CustomSubAgentDescriptor {
  /** 贡献该 agent 的 mod id；本地文件 agent 不带此字段。 */
  sourceModId?: string
  /**
   * 是否可在 agents 页管理（编辑 / 删除 / 定位文件）。
   *
   * mod 来源恒为 false：生命周期归 mod 那一个开关，agents 页不给第二套入口，
   * 否则会长出「agents 页删掉了但 mod 还装着」的第二份真相。
   */
  manageable: boolean
}
