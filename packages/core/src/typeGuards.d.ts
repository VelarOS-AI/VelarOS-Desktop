export declare const VelarosTypeGuardName: symbol;
export declare const VelarosRuntimeTypeGuardNames: readonly [
    "isNull",
    "isNotNull",
    "isUndefined",
    "isNotUndefined",
    "isPresent",
    "isBoolean",
    "isTrue",
    "isFalse",
    "isString",
    "isNonBlankString",
    "isNumber",
    "isPositiveNumber",
    "isFiniteNumber",
    "isFunction",
    "isBigInt",
    "isSymbol",
    "isObject",
    "isRecord",
    "isPlainObject",
    "isArray",
    "isNonEmptyArray"
];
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
export declare const isNull: (value: unknown) => value is null;
export declare const isNotNull: <T>(value: Nullable<T>) => value is T;
export declare const isUndefined: (value: unknown) => value is undefined;
export declare const isNotUndefined: <T>(value: T | undefined) => value is T;
export declare const isPresent: <T>(value: T) => value is NonNullable<T>;
export declare const isBoolean: (value: unknown) => value is boolean;
export declare const isTrue: (value: unknown) => value is true;
export declare const isFalse: (value: unknown) => value is false;
export declare const isString: (value: unknown) => value is string;
export declare const isNonBlankString: (value: unknown) => value is string;
export declare const trimmedStringOrEmpty: (value: unknown) => string;
export declare const isNumber: (value: unknown) => value is number;
export declare const isPositiveNumber: (value: unknown) => value is number;
export declare const numberOrNull: (value: unknown) => Nullable<number>;
export declare const isFiniteNumber: (value: unknown) => value is number;
export declare const isFunction: (value: unknown) => value is Function;
export declare const isBigInt: (value: unknown) => value is bigint;
export declare const isSymbol: (value: unknown) => value is symbol;
export declare const isObject: (value: unknown) => value is object;
export declare const isRecord: (value: unknown) => value is Record<string, unknown>;
export declare const isPlainObject: (value: unknown) => value is Record<string, unknown>;
export declare const isArray: (value: unknown) => value is unknown[];
export declare const isNonEmptyArray: (value: unknown) => value is unknown[];
export type VelarTypeGuards = typeof TypeGuards;
//# sourceMappingURL=typeGuards.d.ts.map
