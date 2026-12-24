import { type ReactElement, useState } from 'react'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type { Person } from '@velaros/ipc'
import { useRequest } from 'ahooks'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Result } from '@velaros-ai/velaros/core/result'

import { visiblePersonCapabilities } from '@/features/features/featureAvailability'
import type { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import type { LocalizedDesktopFeature } from '@/features/features/useLocalizedFeatureCatalog'
import { FeatureDetailsDialog } from '@/features/features/FeatureDetailsDialog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { ProfileSkills } from './ProfileSkills'
import { PersonFormDialog } from './PersonFormDialog'
import { PersonDeleteDialog } from './PersonDeleteDialog'

import styles from '@/styles/features/people/PeopleSurface.module.css'

/** 只有打开成员档案才查询个人技能，默认能力从实时安装目录解析。 */
export function MemberOverview({
  member,
  features,
  catalog,
  onCopied,
  onRemoved,
}: {
  member: Person
  features: ReadonlyMap<string, LocalizedDesktopFeature>
  catalog: Pick<ReturnType<typeof useFeatureCatalog>, 'loading' | 'failed' | 'refresh'>
  onCopied(id: string): void
  onRemoved(): void
}): ReactElement {
  const { t, locale } = useI18n()
  // 固定打开弹窗时的版本，目录广播不能悄悄改变本次提交的目标。
  const [action, setAction] =
    useState<Nullable<{ kind: 'edit' | 'copy' | 'delete'; target: Person }>>(null)
  const dismiss = () => setAction(null)
  const [selectedId, select] = useState<Nullable<string>>(null)
  const availableDefaults = visiblePersonCapabilities(member.configuration.capabilities, features)
  const selected =
    selectedId && availableDefaults.includes(selectedId) ? features.get(selectedId) : undefined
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
            {!availableDefaults.length ? (
              t('people.noDefaults')
            ) : catalog.failed ? (
              <Button size="sm" variant="outline" onClick={() => void catalog.refresh()}>
                {t('settings.featureRetry')}
              </Button>
            ) : catalog.loading ? (
              t('settings.featuresLoading')
            ) : (
              availableDefaults.map((id) => {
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
                      {feature.text.name}
                      <ArrowUpRightIcon size={13} aria-hidden="true" />
                    </button>
                  )
                return (
                  <span key={id} className={styles.featureName}>
                    {feature?.text.name ?? id}
                    <small>{t('people.missingFeature')}</small>
                  </span>
                )
              })
            )}
          </dd>
        </div>
      </dl>
      {error && <span role="alert">{translateAppErrorMessage(locale, error)}</span>}
      {!!skills?.length && <ProfileSkills summaries={skills} />}
      {selected && (
        <FeatureDetailsDialog
          key={selected.generation}
          feature={selected}
          onClose={() => select(null)}
        />
      )}
      <div className={styles.memberActions}>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setAction({ kind: 'edit', target: member })}
        >
          <PencilSimpleIcon size={16} aria-hidden="true" />
          {t('people.editMember')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setAction({ kind: 'copy', target: member })}
        >
          <CopyIcon size={16} aria-hidden="true" />
          {t('people.duplicate')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={styles.removeMember}
          onClick={() => setAction({ kind: 'delete', target: member })}
        >
          <TrashIcon size={16} aria-hidden="true" />
          {t('people.deleteMember')}
        </Button>
      </div>
      {action &&
        (action.kind === 'delete' ? (
          <PersonDeleteDialog member={action.target} onClose={dismiss} onRemoved={onRemoved} />
        ) : (
          <PersonFormDialog
            mode={action.kind}
            template={action.target}
            onClose={dismiss}
            onSaved={(person) => {
              dismiss()
              if (action.kind === 'copy') onCopied(person.id)
            }}
          />
        ))}
    </div>
  )
}
