import { RuntimeTargetProcessStore } from '../runtimeTarget/RuntimeTargetProcessStore'

class SelfIterationTargetProcessStore extends RuntimeTargetProcessStore {
  constructor() {
    super({
      displayName: 'Self-iteration target',
      logFilePrefix: 'self-iteration-target',
      buildExtraEnv: ({ remoteDebuggingPort, parentPid, sharedConfigDir }) => ({
        VELAROS_SELF_ITERATION_TARGET: '1',
        VELAROS_SELF_ITERATION_TARGET_LOCKDOWN: '1',
        VELAROS_SELF_ITERATION_REMOTE_DEBUGGING_PORT: String(remoteDebuggingPort),
        VELAROS_SELF_ITERATION_PARENT_PID: String(parentPid),
        VELAROS_SELF_ITERATION_SHARED_CONFIG_DIR: sharedConfigDir,
      }),
    })
  }
}

export { SelfIterationTargetProcessStore }
