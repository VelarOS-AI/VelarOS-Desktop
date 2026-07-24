import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Result } from '@velaros/ui/primitives/display/Result'

import { useI18n } from '@/i18n'

import { useCloudAccount } from './CloudAccountContext'

export function CloudPlanFeatureGate(_props: {
  readonly feature: 'pluginMarketplace'
}): ReactElement {
  const { t } = useI18n()
  const { openWebsitePage } = useCloudAccount()
  const description = t('account.pluginMarketplaceRequiresFullPlan')

  return (
    <Result
      tone="warning"
      title={t('account.featureRequiresFullPlanTitle')}
      subTitle={description}
      extra={
        <Button variant="secondary" onClick={() => void openWebsitePage('pricing')}>
          {t('account.viewFullPlans')}
        </Button>
      }
    />
  )
}
