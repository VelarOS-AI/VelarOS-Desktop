/**
 * commit_edit 门控与编排：从 Kernel.tool 抽离，统一 needs_model_review 语义。
 */
import { optionalWhen } from '@velaros/core/utils/optionalWhen'
import type {
  ApplyResult,
  FixResult,
  PreparedTransaction,
  ValidationResult,
  WorkspaceKernel,
} from '@velaros/workspace'
import { toErrorObject, WorkspaceError } from '@velaros/workspace'
import { withApprovalContext } from '@velaros/workspace/velaros'

import type { CommitEditPreparedGroup, WorkspaceCommitEditInput } from './KernelToolShared'
import {
  augmentPrepareEditSnapshotHints,
  augmentRevisionMismatchMessage,
  buildModelReviewResult,
  flattenApplyResult,
  modelVisibleErrorDiagnostic,
  modelVisibleErrorMessage,
  resolveCommitValidationChecks,
  splitCommitOperations,
  summarizeCommitGroup,
  summarizePreparedTransaction,
  transactionPreflightAdvisories,
  transactionRequiresModelReview,
  uniqueValues,
  wsTool,
} from './KernelToolShared'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { WorkspaceToolContext } from './Types'

export interface ExecuteCommitEditOptions {
  kernel: WorkspaceKernel
  ctx: WorkspaceToolContext
  input: WorkspaceCommitEditInput
  shouldAutoApply: boolean
  shouldAutoFix: boolean
  splitMode: NonNullable<WorkspaceCommitEditInput['split']>
}

/** 一步提交编辑：准备 → 校验（可选 autoFix）→ 门控审核 → 应用（失败时多事务回滚）。 */
export async function executeCommitEditWithGating(options: ExecuteCommitEditOptions) {
  const { kernel, ctx, input, shouldAutoApply, shouldAutoFix, splitMode } = options
  const { checks, postconditions, ...prepareInput } = input

  const { checks: validationChecks, deferredFinalizerChecks } =
    await resolveCommitValidationChecks(kernel, checks)
  const pendingGroups = splitCommitOperations(prepareInput.operations, splitMode)
  const preparedGroups: CommitEditPreparedGroup[] = []

  for (let index = 0; index < pendingGroups.length; index += 1) {
    const group = pendingGroups[index]
    let tx: PreparedTransaction
    try {
      tx = await kernel.prepareEdit({
        ...prepareInput,
        operations: group.operations,
      })
    } catch (error) {
      if (
        splitMode === 'auto' &&
        group.operations.length > 1 &&
        error instanceof WorkspaceError &&
        error.reason === 'SCOPE_VIOLATION'
      ) {
        pendingGroups.splice(
          index,
          1,
          ...group.operations.map((operation, operationIndex) => ({
            groupId: `${group.groupId}:operation:${operationIndex}`,
            operations: [operation],
          }))
        )
        index -= 1
        continue
      }
      if (error instanceof WorkspaceError && error.reason === 'SCOPE_VIOLATION') {
        return buildModelReviewResult(wsTool.commitEdit, [error.message], {
          failedGroupId: group.groupId,
          error: { reason: error.reason, message: error.message, details: error.details },
        })
      }
      augmentRevisionMismatchMessage(error)
      augmentPrepareEditSnapshotHints(error)
      return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
        failedGroupId: group.groupId,
        error: toErrorObject(error),
        diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.prepare`, error)],
      })
    }

    let validation: ValidationResult
    let fix: FixResult | undefined
    try {
      validation = await attachSystemToolSuggestion(
        await kernel.validate({
          transactionId: tx.transactionId,
          checks: validationChecks,
          postconditions,
        }),
        ctx
      )
      if (!validation.ok && shouldAutoFix) {
        fix = await attachSystemToolSuggestion(
          await kernel.fixTransaction({
            transactionId: tx.transactionId,
            checks: validationChecks,
            maxPasses: 2,
          }),
          ctx
        )
        if (fix.changed) {
          validation = await attachSystemToolSuggestion(
            await kernel.validate({
              transactionId: tx.transactionId,
              checks: validationChecks,
              postconditions,
            }),
            ctx
          )
        }
      }
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
        failedGroupId: group.groupId,
        transactionId: tx.transactionId,
        prepared: summarizePreparedTransaction(tx),
        error: toErrorObject(error),
        diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.validate`, error)],
      })
    }
    preparedGroups.push({
      groupId: group.groupId,
      operations: group.operations,
      tx,
      validation,
      fix,
    })
  }

  const transactionSummaries = preparedGroups.map(summarizeCommitGroup)
  const changedFiles = uniqueValues(preparedGroups.flatMap((group) => group.tx.changedFiles))
  const changedLines = preparedGroups.reduce((sum, group) => sum + group.tx.changedLines, 0)
  const risk = preparedGroups.some((group) => group.tx.risk === 'high')
    ? 'high'
    : preparedGroups.some((group) => group.tx.risk === 'medium')
      ? 'medium'
      : 'low'
  const baseResult = {
    transactionId: optionalWhen(preparedGroups.length === 1, preparedGroups[0]?.tx.transactionId),
    transactionIds: preparedGroups.map((group) => group.tx.transactionId),
    changedFiles,
    changedLines,
    risk,
    transactions: transactionSummaries,
    prepared: optionalWhen(preparedGroups.length === 1, transactionSummaries[0]?.prepared),
    validation: optionalWhen(preparedGroups.length === 1, transactionSummaries[0]?.validation),
    ...(deferredFinalizerChecks.length > 0
      ? {
          deferredFinalizerChecks,
          finalizerNote:
            'commit_edit 默认跳过 Prettier/ESLint；这些检查应在最终整理阶段运行，或显式通过 checks 请求。',
        }
      : {}),
  }

  const failedGroups = preparedGroups.filter((group) => !group.validation.ok)
  if (!failedGroups.isEmpty) {
    return buildModelReviewResult(
      wsTool.commitEdit,
      failedGroups.map((group) => `子事务 ${group.tx.transactionId} 校验失败`),
      {
        ...baseResult,
        failedTransactions: failedGroups.map(summarizeCommitGroup),
      }
    )
  }

  if (!shouldAutoApply) {
    return {
      ...baseResult,
      status: 'validated' as const,
      changed: false,
      applied: false,
    }
  }

  const reviewReasons = preparedGroups.flatMap((group) => [
    ...transactionRequiresModelReview(group.tx, group.operations),
    ...transactionPreflightAdvisories(group.tx).map((advisory) => advisory.message),
  ])
  if (!reviewReasons.isEmpty && !input.confirmRisk) {
    return buildModelReviewResult(wsTool.commitEdit, uniqueValues(reviewReasons), baseResult)
  }

  const applyResults: ApplyResult[] = []
  try {
    for (const group of preparedGroups) {
      const applyResult = await withApprovalContext(
        {
          execution: ctx.execution!,
          abortSignal: ctx.abortSignal,
        },
        () => kernel.applyEdit({ transactionId: group.tx.transactionId })
      )
      applyResults.push(applyResult)
    }

    if (applyResults.length === 1 && preparedGroups[0]) {
      const [applyResult] = applyResults
      return {
        ...baseResult,
        ...flattenApplyResult(applyResult),
        status: 'applied' as const,
        changed: true,
        applied: true,
        apply: applyResult,
      }
    }

    return {
      ...baseResult,
      oldRevisions: Object.assign({}, ...applyResults.map((result) => result.oldRevisions)),
      newRevisions: Object.assign({}, ...applyResults.map((result) => result.newRevisions)),
      status: 'applied' as const,
      changed: true,
      applied: true,
      applyResults,
    }
  } catch (error) {
    const rolledBackTransactions: string[] = []
    for (const applied of [...applyResults].reverse()) {
      try {
        await kernel.rollback({ transactionId: applied.transactionId })
        rolledBackTransactions.push(applied.transactionId)
      } catch (rollbackError) {
        Log.tag('WorkspaceCommitGating').warn('回滚已应用子事务失败', {
          transactionId: applied.transactionId,
          error: rollbackError,
        })
      }
    }
    if (!rolledBackTransactions.isEmpty && error instanceof Error) {
      error.message = `${error.message} 已尝试回滚已应用子事务：${rolledBackTransactions.join(', ')}。`
    }
    return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
      ...baseResult,
      error: toErrorObject(error),
      diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.apply`, error)],
      rolledBackTransactions,
      appliedTransactionsBeforeFailure: applyResults.map((result) => result.transactionId),
    })
  }
}
