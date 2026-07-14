import { TypeGuards, VelarosRuntimeTypeGuardNames, VelarosTypeGuardName, } from '../typeGuards.js';
const OptionalWhenTypeGuardFunctions = new Set([
    TypeGuards.isNull,
    TypeGuards.isNotNull,
    TypeGuards.isUndefined,
    TypeGuards.isNotUndefined,
    TypeGuards.isPresent,
    TypeGuards.isBoolean,
    TypeGuards.isTrue,
    TypeGuards.isFalse,
    TypeGuards.isString,
    TypeGuards.isNonBlankString,
    TypeGuards.isNumber,
    TypeGuards.isPositiveNumber,
    TypeGuards.isFiniteNumber,
    TypeGuards.isFunction,
    TypeGuards.isBigInt,
    TypeGuards.isSymbol,
    TypeGuards.isObject,
    TypeGuards.isRecord,
    TypeGuards.isPlainObject,
    TypeGuards.isArray,
    TypeGuards.isNonEmptyArray,
]);
const OptionalWhenTypeGuardNames = new Set(VelarosRuntimeTypeGuardNames);
function isOptionalWhenTypeGuard(value) {
    if (typeof value !== 'function')
        return false;
    if (OptionalWhenTypeGuardFunctions.has(value))
        return true;
    const typeGuardName = value[VelarosTypeGuardName];
    return (typeof typeGuardName === 'string' &&
        OptionalWhenTypeGuardNames.has(typeGuardName));
}
function describeOptionalWhenFunction(value) {
    return value.name || '<anonymous>';
}
export function optionalWhen(conditionOrGuard, value, fallback) {
    if (typeof conditionOrGuard === 'function') {
        if (!isOptionalWhenTypeGuard(conditionOrGuard)) {
            throw new TypeError(`optionalWhen only accepts TypeGuards predicate functions as guards; received ${describeOptionalWhenFunction(conditionOrGuard)}.`);
        }
        return conditionOrGuard(value) ? value : fallback;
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