/** 两端与 IPC 共用的类型别名；运行时能力使用显式导入。 */
type Nullish = undefined | null
type Nullable<T> = T | null
type LooseOptional<T> = T | Nullish
