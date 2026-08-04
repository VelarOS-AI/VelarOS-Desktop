import type { SubAgentTypeDescriptor, SubAgentTypeProvider } from '@velaros-ai/agent'
import type { SubAgentTypeId } from '@velaros-ai/agent/protocol'

/**
 * 子 agent 类型表的组合器：一张表两个来源（内置类型 + 激活 mod 的 `subAgentTypes` 轴贡献）。
 *
 * 形态照抄技能库的多 provider 装配（`AgentSkillRepository`），只是类型表这一侧上游没给组合器，
 * 因此由 Desktop 自持——**装配序即裁决**：
 *
 * - **内置排在前面且优先解析**：`edit` / `verify` 这些 id 背后是宿主的安全边界文案与写租约语义，
 *   mod 顶不掉（mod 供应方装载期就把内置重名那条丢了并留诊断，这里是同一条裁决的第二道锁）。
 * - **本地文件自定义 agent 更靠后**：它不在本组合器里，而由派发器在类型表**查不到**时回落到
 *   自定义 agent 仓库。mod 供应方因此把与本地文件同名的类型摘出可见集，让派发穿过来落到
 *   用户手写那份上——同 id 时用户手写的赢，与技能轴一字不差。
 */
class CompositeSubAgentTypeProvider implements SubAgentTypeProvider {
  public constructor(
    private readonly builtinTypes: SubAgentTypeProvider,
    private readonly modTypes: SubAgentTypeProvider
  ) {}

  /** 默认类型跟内置表走：没指定类型时派谁，不受 mod 影响。 */
  public get defaultTypeId(): SubAgentTypeId {
    return this.builtinTypes.defaultTypeId
  }

  public listDescriptors(): readonly SubAgentTypeDescriptor[] {
    return [...this.builtinTypes.listDescriptors(), ...this.modTypes.listDescriptors()]
  }

  public getDescriptor(id: SubAgentTypeId): Nullable<SubAgentTypeDescriptor> {
    return this.builtinTypes.getDescriptor(id) ?? this.modTypes.getDescriptor(id)
  }
}

export { CompositeSubAgentTypeProvider }
