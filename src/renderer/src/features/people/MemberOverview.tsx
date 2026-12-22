import { type ReactElement, useState } from 'react'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import type { DesktopFeature, Person } from '@velaros/ipc'
import { useRequest } from 'ahooks'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Result } from '@velaros-ai/velaros/core/result'

import type { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { FeatureDetailsDialog } from '@/features/features/FeatureDetailsDialog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/people/PeopleSurface.module.css'

/** 只有打开成员档案才查询个人技能，默认能力从实时安装目录解析。 */
export function MemberOverview({
  member,
  features,
  catalog,
  onCopy,
}: {
  member: Person
  features: ReadonlyMap<string, DesktopFeature>
  catalog: Pick<ReturnType<typeof useFeatureCatalog>, 'loading' | 'failed' | 'refresh'>
  onCopy(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const [selectedId, select] = useState<Nullable<string>>(null)
  const selected = selectedId ? features.get(selectedId) : undefined
  const { data: skills, error } = useRequest(
    async () => Result.unwrap(await rendererIpc.people.listPersonSkills(member.id)),
    { refreshDeps: [member.id] }
  )
  return (
    <div className={styles.memberInfo}>
      <dl>
        <div>
          <dt>{t('people.responseStyle')}</dt>
          <dd>
            {t(
              member.configuration.preferences.responseStyle === 'detailed'
                ? 'people.styleDetailed'
                : 'people.styleConcise'
            )}
          </dd>
        </div>
        <div>
          <dt>{t('people.created')}</dt>
          <dd>
            {new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(member.createdAt)}
          </dd>
        </div>
        <div>
          <dt>{t('people.defaultFeatures')}</dt>
          <dd>
            {!member.configuration.capabilities.length ? (
              t('people.noDefaults')
            ) : catalog.failed ? (
              <Button size="sm" variant="outline" onClick={() => void catalog.refresh()}>
                {t('settings.featureRetry')}
              </Button>
            ) : catalog.loading ? (
              t('settings.featuresLoading')
            ) : (
              member.configuration.capabilities.map((id) => {
                const feature = features.get(id)
                if (feature?.installed)
                  return (
                    <button
                      key={id}
                      type="button"
                      className={styles.featureName}
                      aria-haspopup="dialog"
                      onClick={() => select(id)}
                    >
                      {feature.name}
                      <ArrowUpRightIcon size={13} aria-hidden="true" />
                    </button>
                  )
                return (
                  <span key={id} className={styles.featureName}>
                    {feature?.name ?? id}
                    <small>{t('people.missingFeature')}</small>
                  </span>
                )
              })
            )}
          </dd>
        </div>
      </dl>
      {error && <span role="alert">{translateAppErrorMessage(locale, error)}</span>}
      {!!skills?.length && (
        <details>
          <summary>{t('people.profileSkills', { count: skills.length })}</summary>
          <ul>
            {skills.map((summary, index) => (
              <li key={index}>{summary}</li>
            ))}
          </ul>
        </details>
      )}
      {selected && (
        <FeatureDetailsDialog
          key={selected.generation}
          feature={selected}
          onClose={() => select(null)}
        />
      )}
      <Button variant="outline" size="sm" onClick={onCopy}>
        <CopyIcon size={16} aria-hidden="true" />
        {t('people.duplicate')}
      </Button>
    </div>
  )
}
