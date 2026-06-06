export function optionalWhen(conditionOrGuard, value, fallback) {
    if (typeof conditionOrGuard === 'function') {
        const guard = conditionOrGuard;
        return guard(value) ? value : fallback;
    }
    return conditionOrGuard ? value : fallback;
}
/**
 * 条件为真时执行 `value` 并返回结果，否则返回 `undefined`（短路求值）。
 *
 * 替代 `cond ? value() : undefined` 及真分支含调用的 `cond ? expr : undefined`。
 */
export function optionalWhenLazy(condition, value) {
    return condition ? value() : undefined;
}
//# sourceMappingURL=optionalWhen.js.map