/**
 * 工具描述的「概念单一事实来源」（L1）。
 *
 * 这里集中保存会被多个工具 / 参数反复引用的语义短语：targetId、revision、有界读取、
 * 路径发现、事务生命周期等。各工具描述只引用这里的常量，不再各自手写同义文案。
 * 好处：改一处即可全局生效（维护）、措辞一致（降低模型困惑）、避免重复抄写（省 token）。
 */
export const WorkspaceConcepts = {
  /** targetId 优先于裸路径 / 行号。 */
  preferTargetId: '优先使用已解析 targetId；无法提前解析目标时再退回 path 定位。',
  /** targetId 与 revision 绑定。 */
  targetIdBindsRevision: 'targetId 绑定 revision，文件变更后需重新解析。',
  /** 编辑前的 revision 防护。 */
  revisionGuard: '编辑前应取得最新 snapshot.revision 并作为 baseRevision 防护乐观锁。',
  /** 有界读取规则。 */
  boundedRead: '读取必须有界：range、maxBytes、maxChars 三选一，或显式传 allowUnbounded:true。',
  /** 无 targetId 时路径写在 operation 内。 */
  pathInOperation: '没有 targetId 时，path 必须写在 operation 内。',
  /** 路径发现优先用 list_files 而非正文搜索。 */
  pathDiscovery: '按文件名、目录名或 glob 发现路径时使用路径发现工具，而不是正文搜索。',
  /** 事务生命周期与 commit_edit 捷径。 */
  editLifecycle:
    '简单改动优先用 commit_edit（prepare+validate+apply 合一）；需人工审阅大 diff 时再拆成 prepare→apply。',
  /** 默认实际执行的后置条件类型。 */
  postconditionDefault:
    '默认 core 只直接执行 must_contain、must_not_contain、changed_files_allowlist、max_changed_lines；其余类型需注册对应 validator 才生效。',
  /** 可用校验器来源。 */
  validatorsFromStatus: '可用校验器 id 见 status().validators。',
} as const

export type WorkspaceConceptId = keyof typeof WorkspaceConcepts

/** 取概念文案；用于在工具/参数描述里引用单一事实来源。 */
export function concept(id: WorkspaceConceptId): string {
  return WorkspaceConcepts[id]
}
