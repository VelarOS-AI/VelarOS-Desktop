import type { GlobalLog } from './logger/types.js';
declare global {
    var AppError: GlobalAppErrorConstructor;
    var Log: GlobalLog;
    interface ReadonlyArray<T> {
        /** 是否为空数组 */
        readonly isEmpty: boolean;
        /** 第一个元素，不存在返回 undefined */
        readonly first?: T;
        /** 最后一个元素，不存在返回 undefined */
        readonly last?: T;
    }
    interface Array<T> {
        /** 是否为空数组 */
        readonly isEmpty: boolean;
        /** 第一个元素，不存在返回 undefined */
        readonly first?: T;
        /** 最后一个元素，不存在返回 undefined */
        readonly last?: T;
        /** 去重（浅比较） */
        unique(): T[];
        /** 移除所有 falsy 值 */
        compact(): Array<NonNullable<T>>;
        /** 按 key 函数分组，返回 Map */
        groupBy<K extends string | number>(key: (item: T) => K): Map<K, T[]>;
        /** 数值求和，可传取值函数 */
        sum(fn?: (item: T) => number): number;
        /** 按 key 函数稳定排序（返回新数组） */
        sortBy<K>(key: (item: T) => K): T[];
        /** 随机打乱顺序（返回新数组） */
        shuffle(): T[];
        /** 恢复默认值：返回空数组 `[]` */
        reset(): T[];
    }
    interface String {
        /** 是否为空字符串 */
        readonly isEmpty: boolean;
        /** 是否为空或纯空白 */
        readonly isBlank: boolean;
        /** 首字母大写 */
        toCapitalized(): string;
        /** 超出 maxLen 时截断并加省略号 */
        truncate(maxLen: number, ellipsis?: string): string;
        /** 转 camelCase */
        toCamelCase(): string;
        /** 转 kebab-case */
        toKebabCase(): string;
        /** 恢复默认值：返回空字符串 `''` */
        reset(): string;
    }
    interface Number {
        /** 将数值限制在 [min, max] 范围内 */
        clamp(min: number, max: number): number;
        /** 是否在 [min, max) 范围内 */
        inRange(min: number, max: number): boolean;
        /** 恢复默认值：返回 `0` */
        reset(): number;
    }
    interface JSON {
        /** 按默认两空格格式化 JSON。 */
        stringifyPretty(value: any, replacer?: JsonStringifyReplacer, space?: string | number): string;
    }
}
export {};
//# sourceMappingURL=extensions.d.ts.map