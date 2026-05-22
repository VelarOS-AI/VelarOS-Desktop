import { RuntimeWorkspaceStore } from './RuntimeWorkspace'

/** 自迭代会话 worktree 存储。 */
class TargetWorkspaceStore extends RuntimeWorkspaceStore {
  constructor() {
    super({
      displayName: 'self-iteration session',
      branchPrefix: 'self-iteration',
      worktreeDirSuffix: '.self-iteration-worktrees',
    })
  }
}

export { TargetWorkspaceStore }
