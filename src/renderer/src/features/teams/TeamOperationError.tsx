// 组织操作失败在当前表单内呈现，不要求用户关闭弹层查看。
import type { ReactElement } from 'react'

import type { AppError } from '@velaros-ai/velaros/core/error'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

export function TeamOperationError({
  error,
}: {
  error: Nullable<AppError>
}): Nullable<ReactElement> {
  const { locale } = useI18n()
  return error ? <p role="alert">{translateAppErrorMessage(locale, error)}</p> : null
}
