// 未选定人员时提供明确入口，欢迎页不创建无人员的执行会话。
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

export function PeopleStartSurface(): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  return (
    <Stack className={cx('start')} align="center">
      <p>{t('people.selectPerson')}</p>
      <Button onClick={() => navigate('/people')}>{t('people.openPeople')}</Button>
    </Stack>
  )
}
