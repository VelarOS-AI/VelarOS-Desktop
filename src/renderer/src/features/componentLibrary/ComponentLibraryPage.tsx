import { memo, useMemo, useState, type ReactElement } from 'react'
import { Badge, Inline, Input, List, SegmentedControl, Stack } from '@/components/ui'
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

interface ComponentLibraryListEntry {
  section: ComponentLibrarySection
  entry: ComponentLibraryEntry
}

const pageAnchors = [
  { id: 'usage', labelKey: 'componentLibrary.whenToUse' },
  { id: 'examples', labelKey: 'componentLibrary.examples' },
  { id: 'api', labelKey: 'componentLibrary.propsApi' },
  { id: 'import', labelKey: 'componentLibrary.importUsage' },
] as const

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

function getEntrySearchText(entry: ComponentLibraryEntry, sectionTitle: string): string {
  return [
    sectionTitle,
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

function getImportCode(entry: ComponentLibraryEntry): string {
  return `import { ${getExampleImportNames(entry)} } from '${getExampleImportPath(entry)}'`
}

function getExampleCode(entry: ComponentLibraryEntry, label: string, code?: string): string {
  if (code) {
    return code.trim()
  }

  const componentName = getComponentDisplayName(entry) || 'Component'
  const componentNames = getExampleImportNameList(entry)

  if (componentNames.length > 1) {
    return [
      getImportCode(entry),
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
    getImportCode(entry),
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

function getVisibleSections({
  layerFilter,
  normalizedQuery,
}: {
  layerFilter: ComponentLibraryLayerFilter
  normalizedQuery: string
}): ComponentLibrarySection[] {
  return componentLibrarySections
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

        return getEntrySearchText(entry, section.title).includes(normalizedQuery)
      }),
    }))
    .filter((section) => section.entries.length > 0)
}

function flattenSections(sections: ComponentLibrarySection[]): ComponentLibraryListEntry[] {
  return sections.flatMap((section) => section.entries.map((entry) => ({ section, entry })))
}

function scrollDocSectionIntoView(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function ComponentLibraryNav({
  sections,
  selectedEntryId,
  onSelectEntry,
  t,
}: {
  sections: ComponentLibrarySection[]
  selectedEntryId: string | null
  onSelectEntry: (entryId: string) => void
  t: Translate
}): ReactElement {
  return (
    <nav className={styles.sectionNav} aria-label={t('componentLibrary.sectionsAriaLabel')}>
      <List
        items={sections}
        keyExtractor={(section) => section.id}
        renderItem={(section) => (
          <div className={styles.navGroup}>
            <div className={styles.navGroupTitle}>
              <span>{section.title}</span>
              <span>{section.entries.length}</span>
            </div>
            <List
              items={section.entries}
              keyExtractor={(entry) => entry.id}
              renderItem={(entry) => (
                <button
                  type="button"
                  className={cx('entryNavButton', selectedEntryId === entry.id && 'entryNavActive')}
                  onClick={() => onSelectEntry(entry.id)}
                >
                  <span>{entry.name}</span>
                  <span>{formatLayer(entry.layer, t)}</span>
                </button>
              )}
            />
          </div>
        )}
      />
    </nav>
  )
}

function ComponentLibraryToc({ t }: { t: Translate }): ReactElement {
  return (
    <aside className={styles.toc} aria-label={t('componentLibrary.onThisPage')}>
      <span className={styles.tocTitle}>{t('componentLibrary.onThisPage')}</span>
      {pageAnchors.map((anchor) => (
        <button
          key={anchor.id}
          type="button"
          className={styles.tocButton}
          onClick={() => scrollDocSectionIntoView(anchor.id)}
        >
          {t(anchor.labelKey)}
        </button>
      ))}
    </aside>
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

function ExampleDemoCard({
  entry,
  example,
  t,
}: {
  entry: ComponentLibraryEntry
  example: ComponentLibraryEntry['examples'][number]
  t: Translate
}): ReactElement {
  return (
    <article className={styles.demoCard}>
      <div className={styles.demoCanvas}>{example.node}</div>
      <div className={styles.demoMeta}>
        <span>{example.label}</span>
        <details className={styles.demoCodeDetails}>
          <summary>{t('componentLibrary.code')}</summary>
          <pre className={styles.exampleCode}>
            <code>{getExampleCode(entry, example.label, example.code)}</code>
          </pre>
        </details>
      </div>
    </article>
  )
}

function ComponentDocument({
  listEntry,
  t,
}: {
  listEntry: ComponentLibraryListEntry
  t: Translate
}): ReactElement {
  const { section, entry } = listEntry

  return (
    <article className={styles.doc} aria-label={entry.name}>
      <header className={styles.docHeader}>
        <span className={styles.docCategory}>{section.title}</span>
        <h1 className={styles.docTitle}>{entry.name}</h1>
        <p className={styles.docLead}>{entry.usage}</p>
        <Inline className={styles.docMeta} gap="sm" wrap="wrap">
          <Badge variant={entry.status === 'ready' ? 'default' : 'outline'}>
            {formatStatus(entry.status, t)}
          </Badge>
          <Badge variant="secondary">{formatLayer(entry.layer, t)}</Badge>
          <span>{entry.domain}</span>
        </Inline>
      </header>

      <section id="usage" className={styles.docSection}>
        <h2>{t('componentLibrary.whenToUse')}</h2>
        <div className={styles.usageGrid}>
          <div className={styles.usagePanel}>
            <span>{t('componentLibrary.whenToUse')}</span>
            <p>{entry.usage}</p>
          </div>
          <div className={styles.usagePanel}>
            <span>{t('componentLibrary.avoid')}</span>
            <p>{entry.avoid}</p>
          </div>
        </div>
      </section>

      <section id="examples" className={styles.docSection}>
        <Inline className={styles.docSectionHeader} justify="between" gap="md" wrap="wrap">
          <h2>{t('componentLibrary.examples')}</h2>
          <Badge variant="outline">{entry.examples.length}</Badge>
        </Inline>
        {entry.examples.length ? (
          <div className={styles.demoGrid}>
            <List
              items={entry.examples}
              keyExtractor={(example) => example.id}
              wrapper="fragment"
              renderItem={(example) => <ExampleDemoCard entry={entry} example={example} t={t} />}
            />
          </div>
        ) : (
          <div className={styles.emptyExample}>{t('componentLibrary.waitingForExtraction')}</div>
        )}
      </section>

      <section id="api" className={styles.docSection}>
        <h2>{t('componentLibrary.propsApi')}</h2>
        <ComponentApiTable entry={entry} t={t} />
      </section>

      <section id="import" className={styles.docSection}>
        <h2>{t('componentLibrary.importUsage')}</h2>
        <pre className={styles.importCode}>
          <code>{getImportCode(entry)}</code>
        </pre>
      </section>
    </article>
  )
}

export const ComponentLibraryPage = memo((): ReactElement => {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [layerFilter, setLayerFilter] = useState<ComponentLibraryLayerFilter>('all')
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(
    componentLibrarySections[0]?.entries[0]?.id ?? null
  )
  const localizedLayerFilterOptions = useMemo(() => getLayerFilterOptions(t), [t])
  const normalizedQuery = query.trim().toLowerCase()
  const visibleSections = useMemo(
    () => getVisibleSections({ layerFilter, normalizedQuery }),
    [layerFilter, normalizedQuery]
  )
  const visibleListEntries = useMemo(() => flattenSections(visibleSections), [visibleSections])
  const selectedListEntry =
    visibleListEntries.find(({ entry }) => entry.id === selectedEntryId) ?? visibleListEntries[0]
  const selectedId = selectedListEntry?.entry.id ?? null

  return (
    <main className={styles.root}>
      <div className={styles.shell}>
        <aside className={styles.indexPane}>
          <Stack gap="md">
            <div className={styles.libraryHeader}>
              <Badge>DEV</Badge>
              <h1>{t('componentLibrary.title')}</h1>
              <p>{t('componentLibrary.overviewCopy')}</p>
            </div>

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

            <ComponentLibraryNav
              sections={visibleSections}
              selectedEntryId={selectedId}
              onSelectEntry={setSelectedEntryId}
              t={t}
            />
          </Stack>
        </aside>

        <div className={styles.contentPane}>
          {selectedListEntry ? (
            <div className={styles.docLayout}>
              <ComponentDocument listEntry={selectedListEntry} t={t} />
              <ComponentLibraryToc t={t} />
            </div>
          ) : (
            <div className={styles.emptyResults}>{t('componentLibrary.noMatchingComponents')}</div>
          )}
        </div>
      </div>
    </main>
  )
})

ComponentLibraryPage.displayName = 'ComponentLibraryPage'
