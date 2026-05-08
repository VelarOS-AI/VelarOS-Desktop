import { RuntimeTargetWorkspaceStore } from '../runtimeTarget/RuntimeTargetWorkspaceStore'

/** 自迭代运行目标工作区存储，配置分支前缀、worktree 目录和自动提交身份。 */
class SelfIterationTargetWorkspaceStore extends RuntimeTargetWorkspaceStore {
  constructor() {
    super({
      displayName: 'self-iteration target',
      branchPrefix: 'self-iteration',
      defaultObjectiveSlug: 'self-iteration',
      worktreeDirSuffix: '.self-iteration-worktrees',
      commitUserName: 'VelarOS Self Iteration',
      commitUserEmail: 'self-iteration@velaros.local',
      commitMessagePrefix: 'Self-iteration',
    })
  }
}

export { SelfIterationTargetWorkspaceStore }
