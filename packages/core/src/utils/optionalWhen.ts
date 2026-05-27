/**
 * 条件为真时返回 `value`，否则返回 `undefined`。
 *
 * 替代业务里的 `cond ? value : undefined` / `cond ? undefined : value`。
 * 真分支有副作用或需短路求值时用 **`optionalWhenLazy`**。
 *
 * 类型守卫与同参 identity 请写 **`optionalWhen(isString, value)`**（勿写 **`optionalWhen(isString(value), value)`**）。
 *
 * 宿主进程在入口加载 `@velaros/core/extensions` 时，会把同一函数挂到 **`globalThis.optionalWhen`**。
 */
export function optionalWhen<T>(
  guard: (value: unknown) => value is T,
  value: unknown,
): T | undefined
export function optionalWhen<T>(condition: unknown, value: T): T | undefined
export function optionalWhen<T>(
  conditionOrGuard: unknown | ((value: unknown) => value is T),
  value: unknown,
): T | undefined {
  if (typeof conditionOrGuard === 'function') {
    const guard = conditionOrGuard as (value: unknown) => value is T
    return guard(value) ? (value as T) : undefined
  }
  return conditionOrGuard ? (value as T) : undefined
}

/**
 * 条件为真时执行 `value` 并返回结果，否则返回 `undefined`（短路求值）。
 *
 * 替代 `cond ? value() : undefined` 及真分支含调用的 `cond ? expr : undefined`。
 */
export function optionalWhenLazy<T>(condition: unknown, value: () => T): T | undefined {
  return condition ? value() : undefined
}
