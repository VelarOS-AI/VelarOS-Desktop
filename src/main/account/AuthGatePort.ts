/**
 * 准入断言端口。
 *
 * 语义 = 「当前进程是否处于已授权运行态」的单点断言，把执行域对具体登录判定源
 * （Desktop 的 {@link CloudSessionAccess} 单例）的直接依赖收拢成一个窄接口：执行域
 * 只认端口，装配层注入实现。将来 headless / BYOK host 可注入放行 loopback 的实现，
 * 而不必把 Desktop 账户单例拖进执行链路。
 */
export interface AuthGatePort {
  /** 未处于已验证登录态时抛 `AppError('AUTH')`。 */
  assertAuthenticated(): void
}
