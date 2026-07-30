import type { Check } from '@velaros-ai/arch-guard'

import { canonicalCoercion } from './canonicalCoercion'
import { canonicalUnknownJsonRecord } from './canonicalUnknownJsonRecord'
import { forbidClassNameJoinArrays } from './forbidClassNameJoinArrays'
import { forbidConsole } from './forbidConsole'
import { forbidDoubleAsAny } from './forbidDoubleAsAny'
import { forbidDoubleCastBridge } from './forbidDoubleCastBridge'
import { forbidExplicitUndefinedUnion } from './forbidExplicitUndefinedUnion'
import { forbidFieldRemap } from './forbidFieldRemap'
import { forbidGlobalThisVelarosGlobals } from './forbidGlobalThisVelarosGlobals'
import { forbidIsZhLocaleCopyTernary } from './forbidIsZhLocaleCopyTernary'
import { forbidManualCoreExtensionsImport } from './forbidManualCoreExtensionsImport'
import { forbidNullishChurn } from './forbidNullishChurn'
import { forbidRawRuntimeTypeGuards } from './forbidRawRuntimeTypeGuards'
import { forbidRawTimers } from './forbidRawTimers'
import { forbidRedundantElse } from './forbidRedundantElse'
import { forbidRedundantIsNullAfterObjectGuard } from './forbidRedundantIsNullAfterObjectGuard'
import { forbidRedundantStrictLiteralComparison } from './forbidRedundantStrictLiteralComparison'
import { forbidSinglePropertyConditionalSpread } from './forbidSinglePropertyConditionalSpread'
import { forbidSwallowedErrors } from './forbidSwallowedErrors'
import { forbidTrivialFunctionWrapper } from './forbidTrivialFunctionWrapper'
import { forbidUndefinedCoalescing } from './forbidUndefinedCoalescing'
import { forbidUselessConditional } from './forbidUselessConditional'
import { preferAppErrorMessage } from './preferAppErrorMessage'
import { preferBooleanDataAttributes } from './preferBooleanDataAttributes'
import { preferBooleanLiteralGuards } from './preferBooleanLiteralGuards'
import { preferConditionalJsxAnd } from './preferConditionalJsxAnd'
import { preferDoubleBangOverNullishFalse } from './preferDoubleBangOverNullishFalse'
import { preferEarlyReturn } from './preferEarlyReturn'
import { preferEmptinessHelpers } from './preferEmptinessHelpers'
import { preferIsFiniteNumberGuard } from './preferIsFiniteNumberGuard'
import { preferIsNonBlankStringGuard } from './preferIsNonBlankStringGuard'
import { preferIsPlainObjectOverGuardedRecordCast } from './preferIsPlainObjectOverGuardedRecordCast'
import { preferIsPlainObjectOverObjectArrayGuard } from './preferIsPlainObjectOverObjectArrayGuard'
import { preferIsPresentLooseNullish } from './preferIsPresentLooseNullish'
import { preferJsonStringifyPretty } from './preferJsonStringifyPretty'
import { preferLooseOptional } from './preferLooseOptional'
import { preferMeaningfulUseMemo } from './preferMeaningfulUseMemo'
import { preferNumberOrNullTernary } from './preferNumberOrNullTernary'
import { preferOptionalWhenOverConditionalUndefined } from './preferOptionalWhenOverConditionalUndefined'
import { preferSemanticGuardHelpers } from './preferSemanticGuardHelpers'
import { preferTableBranching } from './preferTableBranching'
import { preferToolContextNonNullAssertion } from './preferToolContextNonNullAssertion'
import { preferTrimmedStringOrEmptyTernary } from './preferTrimmedStringOrEmptyTernary'
import { requireChineseComments } from './requireChineseComments'
import { requireErrorLogging } from './requireErrorLogging'

/**
 * 全部 VelarOS 代码风格检查（替代旧的 `velaros/code-style-guardrails` 单体）。
 *
 * 这里把彼此关联较弱的一组子规则拆开成独立检查，目的是：
 *   - 每条规则在列表和解释命令里可单独出现
 *   - 团队可按需关闭、屏蔽或调整严重级别
 *   - 单条规则的基线项独立维护，互相不影响
 *
 * 共享代价由 `_shared.getCachedSourceFile` 通过上下文缓存跨检查复用。
 */
const velarosCodeStyleChecks: readonly Check[] = [
  forbidConsole,
  forbidRawTimers,
  forbidNullishChurn,
  // —— 存量债务棘轮门（详见 docs/debt-census-2026-07.md §6 数字看板）——
  forbidDoubleCastBridge,
  forbidUndefinedCoalescing,
  forbidExplicitUndefinedUnion,
  forbidSwallowedErrors,
  preferOptionalWhenOverConditionalUndefined,
  preferDoubleBangOverNullishFalse,
  forbidRawRuntimeTypeGuards,
  forbidGlobalThisVelarosGlobals,
  preferIsPresentLooseNullish,
  forbidRedundantIsNullAfterObjectGuard,
  preferAppErrorMessage,
  preferJsonStringifyPretty,
  preferIsPlainObjectOverGuardedRecordCast,
  preferIsPlainObjectOverObjectArrayGuard,
  preferIsFiniteNumberGuard,
  preferIsNonBlankStringGuard,
  preferTrimmedStringOrEmptyTernary,
  preferNumberOrNullTernary,
  forbidRedundantStrictLiteralComparison,
  preferLooseOptional,
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidClassNameJoinArrays,
  forbidManualCoreExtensionsImport,
  forbidIsZhLocaleCopyTernary,
  preferTableBranching,
  preferEmptinessHelpers,
  preferSemanticGuardHelpers,
  preferBooleanLiteralGuards,
  preferBooleanDataAttributes,
  preferConditionalJsxAnd,
  requireErrorLogging,
  forbidFieldRemap,
  forbidTrivialFunctionWrapper,
  forbidSinglePropertyConditionalSpread,
  preferToolContextNonNullAssertion,
  preferMeaningfulUseMemo,
  requireChineseComments,
  // —— 新增"优雅性"规则 ——
  forbidRedundantElse,
  forbidUselessConditional,
  preferEarlyReturn,
]

export {
  canonicalCoercion,
  canonicalUnknownJsonRecord,
  forbidClassNameJoinArrays,
  forbidConsole,
  forbidDoubleAsAny,
  forbidDoubleCastBridge,
  forbidExplicitUndefinedUnion,
  forbidFieldRemap,
  forbidGlobalThisVelarosGlobals,
  forbidIsZhLocaleCopyTernary,
  forbidManualCoreExtensionsImport,
  forbidNullishChurn,
  forbidRawRuntimeTypeGuards,
  forbidRawTimers,
  forbidRedundantElse,
  forbidRedundantIsNullAfterObjectGuard,
  forbidRedundantStrictLiteralComparison,
  forbidSinglePropertyConditionalSpread,
  forbidSwallowedErrors,
  forbidTrivialFunctionWrapper,
  forbidUndefinedCoalescing,
  forbidUselessConditional,
  preferAppErrorMessage,
  preferBooleanDataAttributes,
  preferBooleanLiteralGuards,
  preferConditionalJsxAnd,
  preferDoubleBangOverNullishFalse,
  preferEarlyReturn,
  preferEmptinessHelpers,
  preferIsFiniteNumberGuard,
  preferIsNonBlankStringGuard,
  preferIsPlainObjectOverGuardedRecordCast,
  preferIsPlainObjectOverObjectArrayGuard,
  preferIsPresentLooseNullish,
  preferJsonStringifyPretty,
  preferLooseOptional,
  preferMeaningfulUseMemo,
  preferNumberOrNullTernary,
  preferOptionalWhenOverConditionalUndefined,
  preferSemanticGuardHelpers,
  preferTableBranching,
  preferToolContextNonNullAssertion,
  preferTrimmedStringOrEmptyTernary,
  requireChineseComments,
  requireErrorLogging,
  velarosCodeStyleChecks,
}
