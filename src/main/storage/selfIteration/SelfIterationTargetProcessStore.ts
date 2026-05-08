import { RuntimeTargetProcessStore } from '../runtimeTarget/RuntimeTargetProcessStore'

/** 自迭代运行目标进程存储，给通用 RuntimeTargetProcessStore 注入自迭代环境变量。 */
class SelfIterationTargetProcessStore extends RuntimeTargetProcessStore {
  constructor() {
    super({
      displayName: 'Self-iteration target',
      logFilePrefix: 'self-iteration-target',
      // 目标应用通过这些环境变量识别自己运行在自迭代沙箱里，并暴露调试/聊天 bridge。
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
