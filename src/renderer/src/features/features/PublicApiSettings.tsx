import { type ReactElement, useEffect, useRef, useState } from 'react'
import {
  type PublicApiGrantCatalog,
  type PublicApiResources,
  type PublicApiResourceDescriptor,
  type PublicApiApplication,
  type PublicApiIssueRequest,
  type PublicApiScope,
  type PublicApiSnapshot,
} from '@velaros/ipc'
import { useUnmountedRef } from 'ahooks'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { CopyButton } from '@velaros-ai/ui/product/buttons/CopyButton'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import styles from '@/styles/features/FeatureSettingsSection.module.css'
import { hasEnabledFeature } from './featureAvailability'
import { useFeatureCatalog } from './useFeatureCatalog'

function ResourceField({
  resource,
  value,
  change,
}: {
  resource: PublicApiResourceDescriptor
  value: PublicApiResources[string]
  change(value: PublicApiResources[string]): void
}): ReactElement {
  const { locale, t } = useI18n()
  const ids = value === 'all' ? [] : value
  const [draftIds, setDraftIds] = useState(ids.join(', '))
  const parse = (text: string) => [...new Set(text.split(/[\s,，、]+/u).filter(Boolean))]
  const options = resource.options?.map(({ id, label, identity }) => ({
    id,
    name: identity
      ? t('publicApi.resourceOption', {
          label: label[locale],
          identity: Object.values(identity).join(' / '),
        })
      : label[locale],
  }))
  const stale =
    options &&
    ids.filter((id) => !options.some((item) => item.id === id)).map((id) => ({ id, name: id }))
  return (
    <fieldset>
      <legend>{resource.label[locale]}</legend>
      {resource.allowAll && (
        <label>
          <input
            type="checkbox"
            checked={value === 'all'}
            onChange={({ target }) => {
              if (target.checked) setDraftIds(ids.join(', '))
              change(target.checked ? 'all' : parse(draftIds))
            }}
          />
          {t('publicApi.allResources')}
        </label>
      )}
      {value !== 'all' &&
        (options ? (
          [...options, ...(stale ?? [])].map(({ id, name }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={ids.includes(id)}
                onChange={({ target }) =>
                  change(target.checked ? [...ids, id] : ids.filter((item) => item !== id))
                }
              />
              {name}
            </label>
          ))
        ) : (
          <label>
            {t('publicApi.resourceIds')}
            <Input
              value={draftIds}
              onChange={({ target }) => {
                setDraftIds(target.value)
                change(parse(target.value))
              }}
            />
          </label>
        ))}
    </fieldset>
  )
}

function GrantForm({
  app,
  apps,
  catalog,
  busy,
  onSubmit,
  onCancel,
}: {
  app: Nullable<PublicApiApplication>
  catalog: PublicApiGrantCatalog
  apps: readonly PublicApiApplication[]
  busy: boolean
  onSubmit(grant: PublicApiIssueRequest): void
  onCancel(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const { features } = useFeatureCatalog()
  const operations = catalog.operations.filter(({ feature }) =>
    hasEnabledFeature(features, feature)
  )
  const activeScopes = new Set(operations.map(({ scope }) => scope))
  const activeResources = new Set(operations.map(({ resource }) => resource))
  const [appId, setAppId] = useState(app?.appId ?? '')
  const [name, setName] = useState(app?.name ?? '')
  const [scopes, setScopes] = useState<PublicApiScope[]>([...(app?.scopes ?? [])])
  const [resources, setResources] = useState<PublicApiResources>(app?.resources ?? {})
  const [resourcesEdited, setResourcesEdited] = useState(false)
  const duplicate = !app && apps.some((item) => item.appId === appId.trim())
  return (
    <form
      className={styles.grantForm}
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || duplicate) return
        onSubmit({
          appId: appId.trim(),
          name: name.trim(),
          // 停用仅冻结既有授权，隐藏前的未保存勾选不能随其他权限提交。
          scopes: [
            ...scopes.filter((scope) => activeScopes.has(scope)),
            ...(app?.scopes ?? []).filter((scope) => !activeScopes.has(scope)),
          ],
          ...(resourcesEdited
            ? {
                resources: {
                  ...app?.resources,
                  ...Object.fromEntries(
                    Object.entries(resources).filter(([key]) => activeResources.has(key))
                  ),
                },
              }
            : {}),
        })
      }}
    >
      <fieldset disabled={busy}>
        <label>
          {t('publicApi.appId')}
          <Input
            required
            maxLength={128}
            value={appId}
            readOnly={!!app}
            onChange={(event) => setAppId(event.target.value)}
          />
        </label>
        <label>
          {t('publicApi.name')}
          <Input
            required
            maxLength={128}
            value={name}
            readOnly={!!app}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <fieldset>
          <legend>{t('publicApi.scopes')}</legend>
          {operations.map(({ scope, label }) => (
            <label key={scope}>
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={({ target }) =>
                  setScopes((previous) =>
                    target.checked
                      ? [...previous, scope]
                      : previous.filter((item) => item !== scope)
                  )
                }
              />
              {label[locale]}
            </label>
          ))}
        </fieldset>
        {catalog.resources
          .filter(({ key }) => activeResources.has(key))
          .map((resource) => (
            <ResourceField
              key={resource.key}
              resource={resource}
              value={resources[resource.key] ?? []}
              change={(selection) => {
                setResources((previous) => ({
                  ...previous,
                  [resource.key]: selection,
                }))
                setResourcesEdited(true)
              }}
            />
          ))}
        {duplicate && <p role="alert">{t('publicApi.duplicate')}</p>}
        <div className={styles.grantActions}>
          <Button type="submit" size="sm" disabled={duplicate || !appId.trim() || !name.trim()}>
            {t(app ? 'common.save' : 'publicApi.issue')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

export default function PublicApiSettings({ enabled }: { enabled: boolean }): ReactElement {
  const { t, locale, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const [snapshot, setSnapshot] = useState<Nullable<PublicApiSnapshot>>(null)
  const [attempt, setAttempt] = useState(0)
  const [listFailed, setListFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const unmounted = useUnmountedRef()
  const [editor, setEditor] = useState<Nullable<PublicApiApplication | 'new'>>(null)
  const [token, setToken] = useState<Nullable<string>>(null)
  useEffect(() => {
    let current = true
    setListFailed(false)
    void rendererIpc.publicApi
      .list()
      .then(Result.unwrap)
      .then((data) => {
        if (current) setSnapshot(data)
      })
      .catch(() => {
        if (current) setListFailed(true)
      })
    return () => {
      current = false
    }
  }, [attempt])

  async function mutate(operation: () => Promise<void>): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setToken(null)
    try {
      await operation()
      if (!unmounted.current) setEditor(null)
    } catch {
      if (!unmounted.current)
        messageLatest.current.error({
          title: tLatest.current('publicApi.failed'),
        })
    } finally {
      pending.current = false
      if (!unmounted.current) setBusy(false)
    }
  }
  function replaceApp(appId: string, app?: PublicApiApplication): void {
    setSnapshot(
      (current) =>
        current && {
          ...current,
          apps: [...current.apps.filter((item) => item.appId !== appId), ...(app ? [app] : [])],
        }
    )
  }
  async function issue(grant: PublicApiIssueRequest): Promise<void> {
    const issued = Result.unwrap(await rendererIpc.publicApi.issue(grant))
    if (unmounted.current) return
    replaceApp(grant.appId, issued.app)
    setToken(issued.token)
  }
  const mcpEndpoint = enabled && snapshot?.endpoint ? `${snapshot.endpoint}/mcp` : null
  const canIssue = !!mcpEndpoint
  const listFormat = new Intl.ListFormat(locale, { type: 'unit', style: 'short' })
  return (
    <section aria-label={t('publicApi.manage')} className={styles.grants}>
      {mcpEndpoint && (
        <div className={styles.grantActions}>
          {t('publicApi.endpoint')} <code>{mcpEndpoint}</code>
          <CopyButton
            value={mcpEndpoint}
            label={t('publicApi.copyEndpoint')}
            copiedLabel={t('publicApi.copiedEndpoint')}
          />
        </div>
      )}
      {listFailed && (
        <p role="alert">
          {t('publicApi.failed')}{' '}
          {!snapshot && (
            <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {t('settings.featureInstructionsRetry')}
            </Button>
          )}
        </p>
      )}
      {!snapshot && !listFailed && <p role="status">{t('common.loading')}</p>}
      {snapshot && (
        <>
          {!snapshot.apps.length && <p>{t('publicApi.empty')}</p>}
          <ul className={styles.grantList}>
            {snapshot.apps.map((app) => (
              <li key={app.appId}>
                <strong>{app.name}</strong> <code>{app.appId}</code>
                <p>
                  {listFormat.format(
                    app.scopes.map(
                      (scope) =>
                        snapshot.catalog.operations.find((item) => item.scope === scope)?.label[
                          locale
                        ] ?? scope
                    )
                  ) || t('publicApi.noScopes')}
                </p>
                {snapshot.catalog.resources.map((resource) => {
                  const granted = app.resources[resource.key]
                  if (!granted) return null
                  const summary =
                    granted === 'all'
                      ? t('publicApi.allResources')
                      : listFormat.format(
                          granted.map(
                            (id) =>
                              resource.options?.find((item) => item.id === id)?.label[locale] ?? id
                          )
                        ) || t('publicApi.noResources')
                  return (
                    <p key={resource.key}>
                      {t('publicApi.resourceSummary', {
                        resource: resource.label[locale],
                        selection: summary,
                      })}
                    </p>
                  )
                })}
                <div className={styles.grantActions}>
                  {canIssue && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setToken(null)
                          setEditor(app)
                        }}
                      >
                        {t('publicApi.edit')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void mutate(() => issue(app))}
                      >
                        {t('publicApi.rotate')}
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void mutate(async () => {
                        Result.unwrap(await rendererIpc.publicApi.revoke(app.appId))
                        if (!unmounted.current) replaceApp(app.appId)
                      })
                    }
                  >
                    {t('publicApi.revoke')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {canIssue &&
            (editor ? (
              <GrantForm
                key={editor === 'new' ? 'new-app' : `edit:${editor.appId}`}
                app={editor === 'new' ? null : editor}
                apps={snapshot.apps}
                catalog={snapshot.catalog}
                busy={busy}
                onCancel={() => setEditor(null)}
                onSubmit={(grant) =>
                  void mutate(async () => {
                    if (editor === 'new') return issue(grant)
                    const { name: _name, ...permissions } = grant
                    const updated = Result.unwrap(
                      await rendererIpc.publicApi.setScopes(permissions)
                    )
                    if (!unmounted.current) replaceApp(updated.appId, updated)
                  })
                }
              />
            ) : (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setToken(null)
                  setEditor('new')
                }}
              >
                {t('publicApi.add')}
              </Button>
            ))}
        </>
      )}
      {token && (
        <section aria-label={t('publicApi.newToken')}>
          <h3>{t('publicApi.newToken')}</h3>
          <code>{token}</code>
          <div className={styles.grantActions}>
            <CopyButton
              value={token}
              label={t('publicApi.copy')}
              copiedLabel={t('publicApi.copied')}
            />
            <Button size="sm" variant="ghost" onClick={() => setToken(null)}>
              {t('common.dismiss')}
            </Button>
          </div>
        </section>
      )}
    </section>
  )
}
