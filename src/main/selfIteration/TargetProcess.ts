import { selfIterationEventBus } from './Events'
import { RuntimeProcessStore } from './RuntimeProcess'

/** 自迭代运行目标进程存储，给通用 RuntimeProcessStore 注入自迭代身份标记。 */
class TargetProcessStore extends RuntimeProcessStore {
  constructor() {
    super({
      displayName: 'Self-iteration target',
      logFilePrefix: 'self-iteration-target',
      onStateChange: (target) => {
        selfIterationEventBus.publishTarget({
          schemaVersion: 1,
          kind: 'velaros.selfIterationTargetChanged',
          generatedAt: new Date().toISOString(),
          workspaceRoot: toNullable(target.workspace?.sourceRoot),
          status: target.status,
          target,
        })
      },
      // 只需标记身份；端口、parentPid、sharedConfigDir、lockdown 均由基类统一注入。
      buildExtraEnv: () => ({
        VELAROS_SELF_ITERATION_TARGET: '1',
      }),
    })
  }
}

export { TargetProcessStore }
