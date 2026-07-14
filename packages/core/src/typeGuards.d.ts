export declare const VelarosTypeGuardName: unique symbol;
export declare const VelarosRuntimeTypeGuardNames: readonly ["isNull", "isNotNull", "isUndefined", "isNotUndefined", "isPresent", "isBoolean", "isTrue", "isFalse", "isString", "isNonBlankString", "isNumber", "isPositiveNumber", "isFiniteNumber", "isFunction", "isBigInt", "isSymbol", "isObject", "isRecord", "isPlainObject", "isArray", "isNonEmptyArray"];
export type VelarosRuntimeTypeGuardName = (typeof VelarosRuntimeTypeGuardNames)[number];
export declare const TypeGuards: {
    readonly isNull: (value: unknown) => value is null;
    readonly isNotNull: <T>(value: Nullable<T>) => value is T;
    readonly isUndefined: (value: unknown) => value is undefined;
    readonly isNotUndefined: <T>(value: T | undefined) => value is T;
    /** 同时排除 `null` 与 `undefined`（`value != null`，宽松相等）。 */
    readonly isPresent: <T>(value: T) => value is NonNullable<T>;
    readonly isBoolean: (value: unknown) => value is boolean;
    /** `value === true`。用于三值 boolean 边界里表达“明确为 true”。 */
    readonly isTrue: (value: unknown) => value is true;
    /** `value === false`。用于三值 boolean 边界里表达“明确为 false”。 */
    readonly isFalse: (value: unknown) => value is false;
    readonly isString: (value: unknown) => value is string;
    readonly isNumber: (value: unknown) => value is number;
    /** `typeof value === 'number' && value > 0`。 */
    readonly isPositiveNumber: (value: unknown) => value is number;
    /** `typeof value === 'number'` 时返回自身，否则 `null`（与 `isNumber(value) ? value : null`、`typeof value === 'number' ? value : null` 等价；含 `NaN`）。 */
    readonly numberOrNull: (value: unknown) => Nullable<number>;
    /** `typeof value === 'string'` 且 **trim 后非空**（与 `isString(value) && !!value.trim()`、`typeof value === 'string' && !!value.trim()` 等价）。 */
    readonly isNonBlankString: (value: unknown) => value is string;
    /** 为 string 时 **trim**，否则 **`''`**（与 `isString(value) ? value.trim() : ''`、`typeof value === 'string' ? value.trim() : ''` 等价）。 */
    readonly trimmedStringOrEmpty: (value: unknown) => string;
    /** `typeof value === 'number' && Number.isFinite(value)`（排除 `NaN` / `±Infinity`）。 */
    readonly isFiniteNumber: (value: unknown) => value is number;
    readonly isFunction: (value: unknown) => value is Function;
    readonly isBigInt: (value: unknown) => value is bigint;
    readonly isSymbol: (value: unknown) => value is symbol;
    /** `typeof value === 'object' && value !== null`（含数组、Date 等）。 */
    readonly isObject: (value: unknown) => value is object;
    /** 非 null 的 object 且非数组（字典 / JSON 对象常用）。 */
    readonly isRecord: (value: unknown) => value is Record<string, unknown>;
    /** {@link isRecord} 的历史别名。 */
    readonly isPlainObject: (value: unknown) => value is Record<string, unknown>;
    readonly isArray: (value: unknown) => value is unknown[];
    /** `Array.isArray(value) && !value.isEmpty`。 */
    readonly isNonEmptyArray: (value: unknown) => value is unknown[];
};
export declare const isNull: (value: unknown) => value is null, isNotNull: <T>(value: Nullable<T>) => value is T, isUndefined: (value: unknown) => value is undefined, isNotUndefined: <T>(value: T | undefined) => value is T, isPresent: <T>(value: T) => value is NonNullable<T>, isBoolean: (value: unknown) => value is boolean, isTrue: (value: unknown) => value is true, isFalse: (value: unknown) => value is false, isString: (value: unknown) => value is string, isNonBlankString: (value: unknown) => value is string, trimmedStringOrEmpty: (value: unknown) => string, isNumber: (value: unknown) => value is number, isPositiveNumber: (value: unknown) => value is number, numberOrNull: (value: unknown) => Nullable<number>, isFiniteNumber: (value: unknown) => value is number, isFunction: (value: unknown) => value is Function, isBigInt: (value: unknown) => value is bigint, isSymbol: (value: unknown) => value is symbol, isObject: (value: unknown) => value is object, isRecord: (value: unknown) => value is Record<string, unknown>, isPlainObject: (value: unknown) => value is Record<string, unknown>, isArray: (value: unknown) => value is unknown[], isNonEmptyArray: (value: unknown) => value is unknown[];
export type VelarTypeGuards = typeof TypeGuards;
//# sourceMappingURL=typeGuards.d.ts.map