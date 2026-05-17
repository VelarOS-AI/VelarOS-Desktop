type Nullish = undefined | null
type LooseOptional<T> = T | Nullish
declare function isPresent<T>(value: T): value is NonNullable<T>
