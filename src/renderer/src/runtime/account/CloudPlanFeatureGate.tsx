import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Result } from '@velaros/ui/primitives/display/Result'

import { useI18n } from '@/i18n'

import { openVelarOSAccountUrl } from './cloudAccountModel'

export function CloudPlanFeatureGate({
  feature,
}: {
  readonly feature: 'workbenchEditor' | 'pluginMarketplace'
}): ReactElement {
  const { t } = useI18n()
  const description =
    feature === 'workbenchEditor'
      ? t('account.workbenchRequiresFullPlan')
      : t('account.pluginMarketplaceRequiresFullPlan')

  return (
    <Result
      tone="warning"
      title={t('account.featureRequiresFullPlanTitle')}
      subTitle={description}
      extra={
        <Button
          variant="secondary"
          onClick={() => openVelarOSAccountUrl('https://velaros.cn/pricing')}
        >
          {t('account.viewFullPlans')}
        </Button>
      }
    />
  )
}
