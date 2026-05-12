import { memo, useMemo, useState, type CSSProperties, type ReactElement } from 'react'
import { Prism as SyntaxHighlighter, type SyntaxHighlighterProps } from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { Badge, CollapsibleNav, Inline, Input, List, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/componentLibrary/ComponentLibraryPage.module.css'
import { getLocalizedComponentLibrarySections } from '@/features/componentLibrary/models/componentLibraryLocalization'
import { componentLibrarySections } from '@/features/componentLibrary/registry/componentLibraryRegistry'
import type {
  ComponentLibraryApiRow,
  ComponentLibraryEntry,
  ComponentLibraryLayer,
  ComponentLibraryRecommendation,
  ComponentLibrarySection,
} from '@/features/componentLibrary/models/componentLibraryTypes'

type Translate = ReturnType<typeof useI18n>['t']

const CODE_THEME: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: 'var(--foreground)',
    textShadow: 'none',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: 'var(--foreground)',
    fontFamily: 'inherit',
    textShadow: 'none',
  },
}

const CODE_PRE_STYLE: CSSProperties = {
  margin: 0,
  padding: 0,
  background: 'transparent',
  overflow: 'visible',
}

const CODE_LINE_NUMBER_STYLE: CSSProperties = {
  minWidth: '2.75rem',
  paddingRight: 10,
  marginRight: 12,
  color: 'var(--foreground-tertiary)',
  textAlign: 'right',
  userSelect: 'none',
  borderRight: '1px solid var(--border)',
}

interface ComponentLibraryListEntry {
  section: ComponentLibrarySection
  entry: ComponentLibraryEntry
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
    ...(entry.recommendations ?? []).flatMap((recommendation) => [
      recommendation.title,
      recommendation.description,
      recommendation.code,
    ]),
    ...(entry.api ?? []).flatMap((row) => [
      row.name,
      row.description,
      row.type,
      row.defaultValue ?? '',
      row.recommended ?? '',
    ]),
    ...entry.examples.map((example) => example.label),
    ...(entry.generalExamples ?? []).map((example) => example.label),
  ]
    .join(' ')
    .toLowerCase()
}

function getComponentDisplayName(entry: ComponentLibraryEntry): string {
  const slashNames = entry.name
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)

  const pascalToken = (raw: string): string =>
    raw
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
      .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
      .join('')

  if (slashNames.length > 1) {
    return slashNames.map(pascalToken).join('')
  }

  return pascalToken(slashNames[0] ?? entry.name) || 'Component'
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
        recommended: "'default' | 'outline'",
      },
      {
        name: 'size',
        description: t('componentLibrary.apiSizeDescription'),
        type: "'sm' | 'md' | 'lg' | string",
        defaultValue: "'md'",
        recommended: "'sm'",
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
        recommended: t('componentLibrary.apiRecommendedMappedViewModel'),
      },
      {
        name: 'actions',
        description: t('componentLibrary.apiActionsDescription'),
        type: 'object',
        recommended: t('componentLibrary.apiRecommendedSideEffectAdapter'),
      },
      {
        name: 'copy',
        description: t('componentLibrary.apiCopyDescription'),
        type: 'object',
        recommended: t('componentLibrary.apiRecommendedLocalizedCopy'),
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
  normalizedQuery,
  sections,
}: {
  normalizedQuery: string
  sections: ComponentLibrarySection[]
}): ComponentLibrarySection[] {
  return sections
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) => {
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
  const groups = sections.map((section) => ({
    id: section.id,
    title: section.title,
    count: section.entries.length,
    items: section.entries.map((entry) => ({
      id: entry.id,
      label: entry.name,
      description: formatLayer(entry.layer, t),
    })),
  }))

  return (
    <CollapsibleNav
      className={styles.sectionNav}
      itemLabel={t('componentLibrary.sectionsAriaLabel')}
      groups={groups}
      selectedItemId={selectedEntryId}
      defaultOpenGroupIds={sections.map((section) => section.id)}
      onSelect={onSelectEntry}
    />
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
        <span>{t('componentLibrary.apiRecommended')}</span>
      </div>
      {rows.map((row) => (
        <div key={row.name} className={styles.apiRow}>
          <code>{row.name}</code>
          <span>{row.description}</span>
          <code>{row.type}</code>
          <code>{row.defaultValue ?? '-'}</code>
          <code>{row.recommended ?? '-'}</code>
        </div>
      ))}
    </div>
  )
}

function CodeSnippet({
  code,
  language = 'tsx',
  showLineNumbers = false,
}: {
  code: string
  language?: string
  showLineNumbers?: boolean
}): ReactElement {
  return (
    <div className={styles.codeBlock}>
      <SyntaxHighlighter
        language={language}
        style={CODE_THEME}
        showLineNumbers={showLineNumbers}
        customStyle={CODE_PRE_STYLE}
        lineNumberStyle={CODE_LINE_NUMBER_STYLE}
        codeTagProps={{ className: styles.codeBody }}
      >
        {code.trim()}
      </SyntaxHighlighter>
    </div>
  )
}

function ComponentRecommendationList({
  recommendations,
}: {
  recommendations: ComponentLibraryRecommendation[]
}): ReactElement {
  return (
    <div className={styles.recommendationGrid}>
      <List
        items={recommendations}
        keyExtractor={(recommendation) => recommendation.id}
        wrapper="fragment"
        renderItem={(recommendation) => (
          <article className={styles.recommendationCard}>
            <div className={styles.recommendationHeader}>
              <span>{recommendation.title}</span>
              <p>{recommendation.description}</p>
            </div>
            {recommendation.preview ? (
              <div className={styles.recommendationPreview}>
                <div className={styles.recommendationPreviewCanvas}>{recommendation.preview}</div>
              </div>
            ) : null}
            <CodeSnippet code={recommendation.code} />
          </article>
        )}
      />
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
        <div className={styles.demoMetaTitleRow}>
          <span className={styles.demoMetaTitle}>{example.label}</span>
          {example.interactive ? (
            <Badge variant="secondary" className={styles.demoMetaBadge}>
              {t('componentLibrary.playgroundBadge')}
            </Badge>
          ) : null}
        </div>
        <details className={styles.demoCodeDetails}>
          <summary>{t('componentLibrary.code')}</summary>
          <CodeSnippet code={getExampleCode(entry, example.label, example.code)} showLineNumbers />
        </details>
      </div>
    </article>
  )
}

function getRecommendedUsageExamples(entry: ComponentLibraryEntry): ComponentLibraryEntry['examples'] {
  if (entry.layer === 'Business') {
    return entry.examples
  }

  return []
}

function getGeneralUsageExamples(entry: ComponentLibraryEntry): ComponentLibraryEntry['examples'] {
  if (entry.layer === 'Business') {
    return entry.generalExamples ?? []
  }

  return entry.examples
}

function ComponentDocument({
  listEntry,
  t,
}: {
  listEntry: ComponentLibraryListEntry
  t: Translate
}): ReactElement {
  const { section, entry } = listEntry
  const recommendedExamples = getRecommendedUsageExamples(entry)
  const generalExamples = getGeneralUsageExamples(entry)
  const hasRecommendations = Boolean(entry.recommendations?.length)
  const showRecommendedSection = hasRecommendations || recommendedExamples.length > 0
  const showGeneralSection = generalExamples.length > 0

  return (
    <article className={styles.doc} aria-label={entry.name}>
      <header className={styles.docHeader}>
        <span className={styles.docCategory}>{section.title}</span>
        <h1 className={styles.docTitle}>{entry.name}</h1>
        <p className={styles.docMetaLine}>
          <span>{entry.domain}</span>
          <span aria-hidden> · </span>
          <span>{formatLayer(entry.layer, t)}</span>
        </p>
      </header>

      <section id="import" className={styles.docSection}>
        <h2>{t('componentLibrary.importUsage')}</h2>
        <CodeSnippet code={getImportCode(entry)} />
      </section>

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

      {showRecommendedSection ? (
        <section id="recommended" className={styles.docSection}>
          <h2>{t('componentLibrary.recommendedUsage')}</h2>
          <p className={styles.docSectionLead}>{t('componentLibrary.recommendedUsageLead')}</p>
          {hasRecommendations ? (
            <ComponentRecommendationList recommendations={entry.recommendations ?? []} />
          ) : null}
          {recommendedExamples.length ? (
            <>
              {hasRecommendations ? (
                <h3 className={styles.docSubheading}>{t('componentLibrary.recommendedLivePreview')}</h3>
              ) : null}
              <div className={styles.demoGrid}>
                <List
                  items={recommendedExamples}
                  keyExtractor={(example) => example.id}
                  wrapper="fragment"
                  renderItem={(example) => <ExampleDemoCard entry={entry} example={example} t={t} />}
                />
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {showGeneralSection ? (
        <section id="general" className={styles.docSection}>
          <h2>{t('componentLibrary.generalUsage')}</h2>
          <p className={styles.docSectionLead}>{t('componentLibrary.generalUsageLead')}</p>
          <div className={styles.demoGrid}>
            <List
              items={generalExamples}
              keyExtractor={(example) => example.id}
              wrapper="fragment"
              renderItem={(example) => <ExampleDemoCard entry={entry} example={example} t={t} />}
            />
          </div>
        </section>
      ) : null}

      <section id="api" className={styles.docSection}>
        <h2>{t('componentLibrary.propsApi')}</h2>
        <ComponentApiTable entry={entry} t={t} />
      </section>
    </article>
  )
}

export const ComponentLibraryPage = memo((): ReactElement => {
  const { locale, t } = useI18n()
  const [query, setQuery] = useState('')
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(
    componentLibrarySections[0]?.entries[0]?.id ?? null
  )
  const localizedSections = useMemo(
    () => getLocalizedComponentLibrarySections(componentLibrarySections, locale),
    [locale]
  )
  const normalizedQuery = query.trim().toLowerCase()
  const visibleSections = useMemo(
    () => getVisibleSections({ normalizedQuery, sections: localizedSections }),
    [localizedSections, normalizedQuery]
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
