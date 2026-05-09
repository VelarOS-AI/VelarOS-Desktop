import { RuntimeTargetProcessStore } from '../runtimeTarget/RuntimeTargetProcessStore'

/** 自迭代运行目标进程存储，给通用 RuntimeTargetProcessStore 注入自迭代身份标记。 */
class SelfIterationTargetProcessStore extends RuntimeTargetProcessStore {
  constructor() {
    super({
      displayName: 'Self-iteration target',
      logFilePrefix: 'self-iteration-target',
      // 只需标记身份；端口、parentPid、sharedConfigDir、lockdown 均由基类统一注入。
      buildExtraEnv: () => ({
        VELAROS_SELF_ITERATION_TARGET: '1',
      }),
    })
  }
}

export { SelfIterationTargetProcessStore }
