/**
 * {@link ViolationInput.fixPhase} 约定：与引擎 `applyFixes` 排序一致，**数值越小越先**在同一轮、同一文件内应用；
 * 同阶段内仍按源码偏移从大到小，避免错位。
 *
 * 依赖关系靠后的阶段应更大，减少「一轮修完才发现还能再简一步」的抖动（runner 仍会多轮复跑直至稳定）。
 */
const VelarosCodeStyleFixPhase = {
  /** `typeof` / `Array.isArray` → `isObject` / `isArray` 等基底改写 */
  rawRuntimeTypeGuards: 0,
  /** **`globalThis.Log`** / **`globalThis.isString`** 等 → 直写 **`Log`** / **`isString`**（extensions 已注入） */
  preferBareVelarosGlobals: 5,
  /** **`expr != null`** / **`expr == null`**（宽松）→ **`isPresent`** / **`!isPresent`** */
  preferIsPresentLooseNullish: 6,
  /** **`isPresent(x) ? x : null`** / IIFE → **`toNullable(x)`** */
  preferToNullableOverIsPresentNullTernary: 7,
  /** `||` 链上已排除 null 后的冗余 `!isNull` 合取 */
  redundantIsNullAfterObjectGuard: 10,
  /** `T | null` / `T | undefined` / … → `Nullable` / `LooseOptional` / `?:` */
  preferLooseOptional: 15,
  /** `isObject(x) && !isArray(x)`（及可吸收的前置 truthy 守卫）→ `isPlainObject(x)` */
  preferIsPlainObject: 20,
  /** `isNumber && Number.isFinite` / `!isNumber || !Number.isFinite`（及等价 `typeof` 手写）→ `isFiniteNumber` / `!isFiniteNumber` */
  preferIsFiniteNumber: 21,
  /** isString(x) / typeof===string + trim 真值 → isNonBlankString(x) */
  preferIsNonBlankString: 22,
  /** isString / typeof===string 三元 `? …trim() : ''` → trimmedStringOrEmpty(x) */
  preferTrimmedStringOrEmpty: 23,
  /** isNumber / typeof===number 三元 `? x : null` → numberOrNull(x) */
  preferNumberOrNull: 24,
  /** `expr ?? false` → `!!expr` */
  preferDoubleBangOverNullishFalse: 30,
  /** `.length` 与 `0`/`1` 比较 / `!`length → **`.isEmpty`** / **`!.isEmpty`** */
  preferPrototypeIsEmpty: 35,
} as const

export { VelarosCodeStyleFixPhase }
