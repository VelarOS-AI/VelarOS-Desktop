import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Result } from '@velaros-ai/ui/primitives/display/Result'
import type { ReactElement } from 'react'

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
