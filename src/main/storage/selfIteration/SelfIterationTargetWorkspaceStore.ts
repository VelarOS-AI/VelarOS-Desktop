import { RuntimeTargetWorkspaceStore } from '../runtimeTarget/RuntimeTargetWorkspaceStore'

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
