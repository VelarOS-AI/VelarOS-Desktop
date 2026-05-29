import type { Check } from '@velaros/arch-guard'

import { canonicalCoercion } from './canonicalCoercion'
import { canonicalUnknownJsonRecord } from './canonicalUnknownJsonRecord'
import { forbidClassNameJoinArrays } from './forbidClassNameJoinArrays'
import { forbidConsole } from './forbidConsole'
import { forbidDoubleAsAny } from './forbidDoubleAsAny'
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
import { forbidTrivialFunctionWrapper } from './forbidTrivialFunctionWrapper'
import { forbidUselessConditional } from './forbidUselessConditional'
import { preferAppErrorMessage } from './preferAppErrorMessage'
import { preferBooleanLiteralGuards } from './preferBooleanLiteralGuards'
import { preferDoubleBangOverNullishFalse } from './preferDoubleBangOverNullishFalse'
import { preferEarlyReturn } from './preferEarlyReturn'
import { preferIsFiniteNumberGuard } from './preferIsFiniteNumberGuard'
import { preferIsNonBlankStringGuard } from './preferIsNonBlankStringGuard'
import { preferIsPlainObjectOverObjectArrayGuard } from './preferIsPlainObjectOverObjectArrayGuard'
import { preferIsPresentLooseNullish } from './preferIsPresentLooseNullish'
import { preferJsonStringifyPretty } from './preferJsonStringifyPretty'
import { preferLooseOptional } from './preferLooseOptional'
import { preferMeaningfulUseMemo } from './preferMeaningfulUseMemo'
import { preferNumberOrNullTernary } from './preferNumberOrNullTernary'
import { preferOptionalWhenOverConditionalUndefined } from './preferOptionalWhenOverConditionalUndefined'
import { preferPrototypeExtensions } from './preferPrototypeExtensions'
import { preferSemanticGuardHelpers } from './preferSemanticGuardHelpers'
import { preferTableBranching } from './preferTableBranching'
import { preferTrimmedStringOrEmptyTernary } from './preferTrimmedStringOrEmptyTernary'
import { preferToolContextNonNullAssertion } from './preferToolContextNonNullAssertion'
import { requireChineseComments } from './requireChineseComments'
import { requireClassComment } from './requireClassComment'
import { requireErrorLogging } from './requireErrorLogging'
import { requirePublicMethodComment } from './requirePublicMethodComment'

/**
 * 全部 VelarOS code-style check（替代旧的 `velaros/code-style-guardrails` 单体）。
 *
 * 这里把"一打 mostly-unrelated 子规则"拆开成各自的 defineCheck，目的是：
 *   - 每条规则在 list / explain CLI 里可单独出现
 *   - 团队按需 disable / suppress / 调整 severity
 *   - 单条规则的 baseline 项独立维护，互相不影响
 *
 * 共享代价（AST 解析）由 _shared.getCachedSourceFile 通过 context.cache 跨 check 复用。
 */
const velarosCodeStyleChecks: readonly Check[] = [
  forbidConsole,
  forbidRawTimers,
  forbidNullishChurn,
  preferOptionalWhenOverConditionalUndefined,
  preferDoubleBangOverNullishFalse,
  forbidRawRuntimeTypeGuards,
  forbidGlobalThisVelarosGlobals,
  preferIsPresentLooseNullish,
  forbidRedundantIsNullAfterObjectGuard,
  preferAppErrorMessage,
  preferJsonStringifyPretty,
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
  preferPrototypeExtensions,
  preferSemanticGuardHelpers,
  preferBooleanLiteralGuards,
  requireErrorLogging,
  forbidFieldRemap,
  forbidTrivialFunctionWrapper,
  forbidSinglePropertyConditionalSpread,
  preferToolContextNonNullAssertion,
  preferMeaningfulUseMemo,
  requireChineseComments,
  requireClassComment,
  requirePublicMethodComment,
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
  forbidTrivialFunctionWrapper,
  forbidUselessConditional,
  preferAppErrorMessage,
  preferBooleanLiteralGuards,
  preferDoubleBangOverNullishFalse,
  preferEarlyReturn,
  preferIsFiniteNumberGuard,
  preferIsNonBlankStringGuard,
  preferIsPlainObjectOverObjectArrayGuard,
  preferIsPresentLooseNullish,
  preferJsonStringifyPretty,
  preferLooseOptional,
  preferMeaningfulUseMemo,
  preferNumberOrNullTernary,
  preferOptionalWhenOverConditionalUndefined,
  preferPrototypeExtensions,
  preferSemanticGuardHelpers,
  preferTableBranching,
  preferTrimmedStringOrEmptyTernary,
  preferToolContextNonNullAssertion,
  requireChineseComments,
  requireClassComment,
  requireErrorLogging,
  requirePublicMethodComment,
  velarosCodeStyleChecks,
}
