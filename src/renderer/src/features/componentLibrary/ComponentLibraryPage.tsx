import { memo, useMemo, useState, type ReactElement } from 'react'
import { Badge, Inline, Input, List, Panel, SegmentedControl, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ComponentLibraryPage.module.css'
import { componentLibrarySections } from './componentLibraryRegistry'
import type {
  ComponentLibraryApiRow,
  ComponentLibraryEntry,
  ComponentLibraryLayer,
  ComponentLibrarySection,
} from './componentLibraryTypes'

const cx = StyleUtils.bindCx(styles)
type ComponentLibraryLayerFilter = 'all' | ComponentLibraryEntry['layer']
type Translate = ReturnType<typeof useI18n>['t']

const layerOrder: ComponentLibraryLayer[] = ['UI', 'Business', 'Feature', 'Token', 'Visual']

function getLayerFilterOptions(
  t: Translate
): Array<{ value: ComponentLibraryLayerFilter; label: string }> {
  return [
    { value: 'all', label: t('componentLibrary.layerAll') },
    { value: 'UI', label: t('componentLibrary.layerUi') },
    { value: 'Business', label: t('componentLibrary.layerBusiness') },
    { value: 'Feature', label: t('componentLibrary.layerFeature') },
    { value: 'Token', label: t('componentLibrary.layerToken') },
    { value: 'Visual', label: t('componentLibrary.layerVisual') },
  ]
}

function formatLayer(layer: ComponentLibraryLayer, t: Translate): string {
  if (layer === 'UI') {
    return t('componentLibrary.layerUi')
  }

  if (layer === 'Business') {
    return t('componentLibrary.layerBusiness')
  }

  if (layer === 'Feature') {
    return t('componentLibrary.layerFeature')
  }

  if (layer === 'Token') {
    return t('componentLibrary.layerToken')
  }

  return t('componentLibrary.layerVisual')
}

function formatStatus(status: ComponentLibraryEntry['status'], t: Translate): string {
  if (status === 'ready') {
    return t('componentLibrary.statusReady')
  }

  if (status === 'candidate') {
    return t('componentLibrary.statusCandidate')
  }

  return t('componentLibrary.statusPlanned')
}

function formatExampleMode(
  mode: ComponentLibraryEntry['exampleMode'] | undefined,
  t: Translate
): string {
  if (mode === 'fixture') {
    return t('componentLibrary.exampleModeFixture')
  }

  if (mode === 'live') {
    return t('componentLibrary.exampleModeLive')
  }

  return t('componentLibrary.exampleModePending')
}

function getEntryAnchorId(sectionId: string, entryId: string): string {
  return `${sectionId}-${entryId}`
}

function getEntrySearchText(entry: ComponentLibraryEntry): string {
  return [
    entry.name,
    entry.layer,
    entry.status,
    entry.domain,
    entry.source,
    entry.origin ?? '',
    entry.exampleMode ?? '',
    entry.usage,
    entry.avoid,
    ...(entry.api ?? []).flatMap((row) => [
      row.name,
      row.description,
      row.type,
      row.defaultValue ?? '',
    ]),
    ...entry.examples.map((example) => example.label),
  ]
    .join(' ')
    .toLowerCase()
}

function getComponentDisplayName(entry: ComponentLibraryEntry): string {
  return entry.name
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((segment) => `${segment[0]?.toUpperCase() ?? ''}${segment.slice(1)}`)
    .join('')
}

function getExampleImportNameList(entry: ComponentLibraryEntry): string[] {
  const slashNames = entry.name
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)

  if (slashNames.length > 1) {
    return slashNames
      .map((segment) =>
        segment
          .replace(/[^a-zA-Z0-9]+/g, ' ')
          .trim()
          .split(' ')
          .filter(Boolean)
          .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
          .join('')
      )
      .filter(Boolean)
  }

  return [getComponentDisplayName(entry) || 'Component']
}

function getExampleImportNames(entry: ComponentLibraryEntry): string {
  return getExampleImportNameList(entry).join(', ')
}

function getExampleImportPath(entry: ComponentLibraryEntry): string {
  return entry.source.startsWith('@') ? entry.source : `@/${entry.source}`
}

function getExampleCode(entry: ComponentLibraryEntry, label: string, code?: string): string {
  if (code) {
    return code.trim()
  }

  const componentName = getComponentDisplayName(entry) || 'Component'
  const componentNames = getExampleImportNameList(entry)
  const importNames = getExampleImportNames(entry)
  const importPath = getExampleImportPath(entry)

  if (componentNames.length > 1) {
    return [
      `import { ${importNames} } from '${importPath}'`,
      '',
      `export function ${componentName}Example() {`,
      '  return (',
      '    <>',
      ...componentNames.map((name) => `      <${name} />`),
      '    </>',
      '  )',
      '}',
      '',
      `// ${label}`,
    ].join('\n')
  }

  return [
    `import { ${importNames} } from '${importPath}'`,
    '',
    `export function ${componentName}Example() {`,
    `  return <${componentName} />`,
    '}',
    '',
    `// ${label}`,
  ].join('\n')
}

function getDefaultApiRows(entry: ComponentLibraryEntry, t: Translate): ComponentLibraryApiRow[] {
  if (entry.api?.length) {
    return entry.api
  }

  if (entry.layer === 'UI') {
    return [
      {
        name: 'variant',
        description: t('componentLibrary.apiVariantDescription'),
        type: "'default' | 'secondary' | 'outline' | 'ghost' | string",
        defaultValue: "'default'",
      },
      {
        name: 'size',
        description: t('componentLibrary.apiSizeDescription'),
        type: "'sm' | 'md' | 'lg' | string",
        defaultValue: "'md'",
      },
      {
        name: 'disabled',
        description: t('componentLibrary.apiDisabledDescription'),
        type: 'boolean',
        defaultValue: 'false',
      },
    ]
  }

  if (entry.layer === 'Business') {
    return [
      {
        name: 'viewModel',
        description: t('componentLibrary.apiViewModelDescription'),
        type: 'object',
      },
      {
        name: 'actions',
        description: t('componentLibrary.apiActionsDescription'),
        type: 'object',
      },
      {
        name: 'copy',
        description: t('componentLibrary.apiCopyDescription'),
        type: 'object',
      },
    ]
  }

  if (entry.layer === 'Feature') {
    return [
      {
        name: 'surfaceState',
        description: t('componentLibrary.apiSurfaceStateDescription'),
        type: 'object',
      },
      {
        name: 'callbacks',
        description: t('componentLibrary.apiCallbacksDescription'),
        type: 'object',
      },
    ]
  }

  if (entry.layer === 'Token') {
    return [
      {
        name: 'token',
        description: t('componentLibrary.apiTokenDescription'),
        type: 'CSS variable',
      },
      {
        name: 'scope',
        description: t('componentLibrary.apiTokenScopeDescription'),
        type: "'root' | 'workbench' | string",
      },
    ]
  }

  return [
    {
      name: 'scope',
      description: t('componentLibrary.apiVisualScopeDescription'),
      type: 'string',
    },
    {
      name: 'tokens',
      description: t('componentLibrary.apiVisualTokensDescription'),
      type: 'CSS variable set',
    },
  ]
}

function ComponentLibraryOverview({
  visibleEntryCount,
  totalEntries,
  layerCounts,
  t,
}: {
  visibleEntryCount: number
  totalEntries: number
  layerCounts: Record<ComponentLibraryLayer, number>
  t: Translate
}): ReactElement {
  return (
    <section className={styles.overview} aria-labelledby="component-library-title">
      <div className={styles.overviewText}>
        <Inline gap="sm" wrap="wrap">
          <Badge>DEV</Badge>
          <Badge variant="outline">{t('componentLibrary.fixtureOnly')}</Badge>
          <Badge variant="secondary">{t('componentLibrary.noPreloadPreview')}</Badge>
        </Inline>
        <h1 id="component-library-title" className={styles.title}>
          {t('componentLibrary.title')}
        </h1>
        <p className={styles.overviewCopy}>{t('componentLibrary.overviewCopy')}</p>
      </div>

      <div className={styles.overviewStats} aria-label={t('componentLibrary.summaryAriaLabel')}>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{visibleEntryCount}</span>
          <span className={styles.statLabel}>{t('componentLibrary.visible')}</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{totalEntries}</span>
          <span className={styles.statLabel}>{t('componentLibrary.total')}</span>
        </div>
        {layerOrder.map((layer) => (
          <div key={layer} className={styles.statCard}>
            <span className={styles.statValue}>{layerCounts[layer]}</span>
            <span className={styles.statLabel}>{formatLayer(layer, t)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function ComponentLibraryNav({
  sections,
  t,
}: {
  sections: ComponentLibrarySection[]
  t: Translate
}): ReactElement {
  return (
    <nav className={styles.sectionNav} aria-label={t('componentLibrary.sectionsAriaLabel')}>
      <List
        items={sections}
        keyExtractor={(section) => section.id}
        renderItem={(section) => (
          <div className={styles.navGroup}>
            <a className={styles.sectionLink} href={`#${section.id}`}>
              <span>{section.title}</span>
              <Badge variant="secondary">{section.entries.length}</Badge>
            </a>
            <div className={styles.entryNavList}>
              <List
                items={section.entries}
                keyExtractor={(entry) => entry.id}
                renderItem={(entry) => (
                  <a
                    className={styles.entryNavLink}
                    href={`#${getEntryAnchorId(section.id, entry.id)}`}
                  >
                    {entry.name}
                  </a>
                )}
              />
            </div>
          </div>
        )}
      />
    </nav>
  )
}

function ComponentContractTable({
  entry,
  t,
}: {
  entry: ComponentLibraryEntry
  t: Translate
}): ReactElement {
  const rows = [
    [t('componentLibrary.contractStatus'), formatStatus(entry.status, t)],
    [t('componentLibrary.contractLayer'), formatLayer(entry.layer, t)],
    [t('componentLibrary.contractDomain'), entry.domain],
    [t('componentLibrary.contractPublicImport'), entry.source],
    [t('componentLibrary.contractOrigin'), entry.origin ?? t('componentLibrary.originLocal')],
    [t('componentLibrary.contractExampleMode'), formatExampleMode(entry.exampleMode, t)],
  ]

  return (
    <div
      className={styles.contractTable}
      aria-label={t('componentLibrary.contractAriaLabel', { name: entry.name })}
    >
      {rows.map(([label, value]) => (
        <div key={label} className={styles.contractRow}>
          <span>{label}</span>
          <code>{value}</code>
        </div>
      ))}
    </div>
  )
}

function ComponentApiTable({
  entry,
  t,
}: {
  entry: ComponentLibraryEntry
  t: Translate
}): ReactElement {
  const rows = getDefaultApiRows(entry, t)

  return (
    <div
      className={styles.apiTable}
      aria-label={t('componentLibrary.propsAriaLabel', { name: entry.name })}
    >
      <div className={styles.apiHeader}>
        <span>{t('componentLibrary.apiProperty')}</span>
        <span>{t('componentLibrary.apiDescription')}</span>
        <span>{t('componentLibrary.apiType')}</span>
        <span>{t('componentLibrary.apiDefault')}</span>
      </div>
      {rows.map((row) => (
        <div key={row.name} className={styles.apiRow}>
          <code>{row.name}</code>
          <span>{row.description}</span>
          <code>{row.type}</code>
          <code>{row.defaultValue ?? '-'}</code>
        </div>
      ))}
    </div>
  )
}

function ExampleCodeBlock({
  entry,
  label,
  code,
}: {
  entry: ComponentLibraryEntry
  label: string
  code?: string
}): ReactElement {
  return (
    <pre className={styles.exampleCode} aria-label={`${entry.name} ${label} code`}>
      <code>{getExampleCode(entry, label, code)}</code>
    </pre>
  )
}

function ComponentEntryCard({
  entry,
  anchorId,
  t,
}: {
  entry: ComponentLibraryEntry
  anchorId: string
  t: Translate
}): ReactElement {
  return (
    <article id={anchorId} className={styles.entryAnchor}>
      <Panel className={styles.entryCard} variant="strong">
        <Stack gap="md">
          <Inline justify="between" align="start" gap="md" wrap="wrap">
            <Stack gap="xs">
              <Inline gap="sm" wrap="wrap">
                <h2 className={styles.entryTitle}>{entry.name}</h2>
                <Badge variant={entry.status === 'ready' ? 'default' : 'outline'}>
                  {formatStatus(entry.status, t)}
                </Badge>
              </Inline>
              <Inline className={styles.entryMeta} gap="sm" wrap="wrap">
                <span>{formatLayer(entry.layer, t)}</span>
                <span>{entry.domain}</span>
                <code>{entry.source}</code>
                {entry.origin ? (
                  <span>{t('componentLibrary.originLabel', { origin: entry.origin })}</span>
                ) : null}
                {entry.exampleMode ? (
                  <Badge variant="outline">{formatExampleMode(entry.exampleMode, t)}</Badge>
                ) : null}
              </Inline>
            </Stack>
          </Inline>

          <div
            className={styles.guidanceGrid}
            aria-label={t('componentLibrary.usageGuidanceAriaLabel', { name: entry.name })}
          >
            <div className={styles.guidanceBlock}>
              <span className={styles.guidanceLabel}>{t('componentLibrary.whenToUse')}</span>
              <p>{entry.usage}</p>
            </div>
            <div className={styles.guidanceBlock}>
              <span className={styles.guidanceLabel}>{t('componentLibrary.avoid')}</span>
              <p>{entry.avoid}</p>
            </div>
          </div>

          <div className={styles.docsBlock}>
            <Inline className={styles.docsBlockHeader} justify="between" gap="md" wrap="wrap">
              <span className={styles.docsBlockTitle}>{t('componentLibrary.contract')}</span>
              <Badge variant="outline">{t('componentLibrary.apiSurface')}</Badge>
            </Inline>
            <ComponentContractTable entry={entry} t={t} />
          </div>

          <div className={styles.docsBlock}>
            <Inline className={styles.docsBlockHeader} justify="between" gap="md" wrap="wrap">
              <span className={styles.docsBlockTitle}>{t('componentLibrary.propsApi')}</span>
              <Badge variant="outline">{formatLayer(entry.layer, t)}</Badge>
            </Inline>
            <ComponentApiTable entry={entry} t={t} />
          </div>

          {entry.examples.length ? (
            <Stack className={styles.docsBlock} gap="sm">
              <Inline className={styles.docsBlockHeader} justify="between" gap="md" wrap="wrap">
                <span className={styles.docsBlockTitle}>{t('componentLibrary.examples')}</span>
                <Badge variant="outline">{entry.examples.length}</Badge>
              </Inline>
              <List
                items={entry.examples}
                keyExtractor={(example) => example.id}
                className={styles.exampleList}
                renderItem={(example) => (
                  <div className={styles.exampleBlock}>
                    <span className={styles.exampleLabel}>{example.label}</span>
                    <div className={styles.exampleCanvas}>{example.node}</div>
                    <ExampleCodeBlock entry={entry} label={example.label} code={example.code} />
                  </div>
                )}
              />
            </Stack>
          ) : (
            <div className={styles.emptyExample}>{t('componentLibrary.waitingForExtraction')}</div>
          )}
        </Stack>
      </Panel>
    </article>
  )
}

export const ComponentLibraryPage = memo((): ReactElement => {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [layerFilter, setLayerFilter] = useState<ComponentLibraryLayerFilter>('all')
  const localizedLayerFilterOptions = useMemo(() => getLayerFilterOptions(t), [t])
  const normalizedQuery = query.trim().toLowerCase()
  const visibleSections = useMemo<ComponentLibrarySection[]>(
    () =>
      componentLibrarySections
        .map((section) => ({
          ...section,
          entries: section.entries.filter((entry) => {
            const matchesLayer = layerFilter === 'all' || entry.layer === layerFilter
            if (!matchesLayer) {
              return false
            }

            if (!normalizedQuery) {
              return true
            }

            return getEntrySearchText(entry).includes(normalizedQuery)
          }),
        }))
        .filter((section) => section.entries.length > 0),
    [layerFilter, normalizedQuery]
  )
  const totalEntries = componentLibrarySections.reduce(
    (total, section) => total + section.entries.length,
    0
  )
  const visibleEntryCount = visibleSections.reduce(
    (total, section) => total + section.entries.length,
    0
  )
  const layerCounts = componentLibrarySections
    .flatMap((section) => section.entries)
    .reduce<Record<ComponentLibraryLayer, number>>(
      (counts, entry) => ({
        ...counts,
        [entry.layer]: counts[entry.layer] + 1,
      }),
      {
        UI: 0,
        Business: 0,
        Feature: 0,
        Token: 0,
        Visual: 0,
      }
    )

  return (
    <main className={styles.root}>
      <div className={styles.shell}>
        <aside className={styles.indexPane}>
          <Stack gap="lg">
            <Stack gap="xs">
              <Inline gap="sm" wrap="wrap">
                <Badge>DEV</Badge>
                <Badge variant="outline">
                  {t('componentLibrary.entryCount', {
                    visible: visibleEntryCount,
                    total: totalEntries,
                  })}
                </Badge>
              </Inline>
              <h1 className={styles.title}>{t('componentLibrary.title')}</h1>
            </Stack>

            <Stack
              className={styles.filterPanel}
              gap="sm"
              aria-label={t('componentLibrary.filtersAriaLabel')}
            >
              <Input
                value={query}
                size="sm"
                placeholder={t('componentLibrary.searchPlaceholder')}
                aria-label={t('componentLibrary.searchAriaLabel')}
                onChange={(event) => setQuery(event.target.value)}
              />
              <SegmentedControl
                value={layerFilter}
                options={localizedLayerFilterOptions}
                onChange={setLayerFilter}
              />
            </Stack>

            <ComponentLibraryNav sections={visibleSections} t={t} />
          </Stack>
        </aside>

        <div className={styles.contentPane}>
          <ComponentLibraryOverview
            visibleEntryCount={visibleEntryCount}
            totalEntries={totalEntries}
            layerCounts={layerCounts}
            t={t}
          />
          {visibleSections.length ? (
            <List
              items={visibleSections}
              keyExtractor={(section) => section.id}
              renderItem={(section) => (
                <section id={section.id} className={styles.section}>
                  <Inline className={styles.sectionHeader} justify="between" gap="md" wrap="wrap">
                    <h2 className={styles.sectionTitle}>{section.title}</h2>
                    <Badge variant="secondary">{section.entries.length}</Badge>
                  </Inline>
                  <div
                    className={cx(
                      'entryGrid',
                      (section.id === 'foundation' || section.id === 'tokens') && 'entryGridWide'
                    )}
                  >
                    <List
                      items={section.entries}
                      keyExtractor={(entry) => entry.id}
                      wrapper="fragment"
                      renderItem={(entry) => (
                        <ComponentEntryCard
                          entry={entry}
                          anchorId={getEntryAnchorId(section.id, entry.id)}
                          t={t}
                        />
                      )}
                    />
                  </div>
                </section>
              )}
            />
          ) : (
            <div className={styles.emptyResults}>{t('componentLibrary.noMatchingComponents')}</div>
          )}
        </div>
      </div>
    </main>
  )
})

ComponentLibraryPage.displayName = 'ComponentLibraryPage'
