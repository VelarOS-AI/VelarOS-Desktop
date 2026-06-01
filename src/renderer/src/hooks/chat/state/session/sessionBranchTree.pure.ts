import type {
  ChatSession,
  ConversationBranch,
  ConversationCheckpointTimeline,
} from '../../runtime/models/chatTypes'

/** 单会话保留的分支总数上限。 */
export const SessionBranchMaxRetained = 24

/** 会话分支树最大层级（含根，根为第 1 层）。 */
export const SessionBranchMaxDepth = 6

export type BranchCreateLimitReason = 'not-found' | 'max-count' | 'max-depth'

export interface SessionBranchTreeNode {
  branch: ConversationBranch
  depth: number
  children: SessionBranchTreeNode[]
}

export function branchDepth(branches: ConversationBranch[], branchId: string): number {
  let depth = 0
  let current = branches.find((branch) => branch.id === branchId)
  while (isPresent(current?.parentBranchId)) {
    depth += 1
    current = branches.find((branch) => branch.id === current!.parentBranchId)
  }
  return depth
}

export function branchHasChildren(branches: ConversationBranch[], branchId: string): boolean {
  return branches.some((branch) => branch.parentBranchId === branchId)
}

export function canCreateBranchFrom(
  session: ChatSession,
  sourceBranchId: string
): { allowed: true } | { allowed: false; reason: BranchCreateLimitReason } {
  const source = session.branches.find((branch) => branch.id === sourceBranchId)
  if (!isPresent(source)) {
    return { allowed: false, reason: 'not-found' }
  }
  if (session.branches.length >= SessionBranchMaxRetained) {
    return { allowed: false, reason: 'max-count' }
  }
  if (branchDepth(session.branches, sourceBranchId) + 1 >= SessionBranchMaxDepth) {
    return { allowed: false, reason: 'max-depth' }
  }
  return { allowed: true }
}

export function buildSessionBranchTree(branches: ConversationBranch[]): SessionBranchTreeNode[] {
  const childMap = new Map<string, ConversationBranch[]>()
  const roots: ConversationBranch[] = []

  for (const branch of branches) {
    if (!isPresent(branch.parentBranchId)) {
      roots.push(branch)
      continue
    }
    const siblings = childMap.get(branch.parentBranchId) ?? []
    siblings.push(branch)
    childMap.set(branch.parentBranchId, siblings)
  }

  const sortByCreated = (left: ConversationBranch, right: ConversationBranch): number =>
    left.createdAt - right.createdAt

  function buildNode(branch: ConversationBranch, depth: number): SessionBranchTreeNode {
    const children = (childMap.get(branch.id) ?? [])
      .sort(sortByCreated)
      .map((child) => buildNode(child, depth + 1))
    return { branch, depth, children }
  }

  return roots.sort(sortByCreated).map((root) => buildNode(root, 0))
}

export function resolveBranchCheckpoints(
  session: ChatSession,
  branchId: string
): ConversationCheckpointTimeline {
  if (branchId === session.activeBranchId) {
    return session.checkpoints
  }
  const branch = session.branches.find((item) => item.id === branchId)
  return branch?.state?.checkpoints ?? { checkpoints: [], activeCheckpointId: null }
}
