/**
 * eval harness 专用错误。
 *
 * 严格区分两类：
 * - `EvalInfraError`：provisioning / 网关 / 预算闸门 / 配置等基础设施问题。
 * - `EvalBudgetError`：预算护栏触发的硬刹车（也是 infra 类，但单独成型便于上报）。
 *
 * 质量回退不是异常，而是报告里的 `regressed` 状态。绝不让 infra 错误冒充质量回退。
 */

export class EvalInfraError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EvalInfraError'
  }
}

export class EvalBudgetError extends EvalInfraError {
  constructor(message: string) {
    super(message)
    this.name = 'EvalBudgetError'
  }
}
