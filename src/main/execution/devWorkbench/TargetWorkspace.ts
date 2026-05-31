import { RuntimeWorkspaceStore } from './RuntimeWorkspace'

/** 开发工作台会话 worktree 存储。 */
class TargetWorkspaceStore extends RuntimeWorkspaceStore {
  constructor() {
    super({
      displayName: 'dev-workbench session',
      branchPrefix: 'dev-workbench',
      worktreeDirSuffix: '.dev-workbench-worktrees',
    })
  }
}

export { TargetWorkspaceStore }
