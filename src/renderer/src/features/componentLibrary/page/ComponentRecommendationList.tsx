import { memo, type ReactElement } from 'react'
import { List } from '@velaros/ui-foundation'
import styles from '@/styles/features/componentLibrary/ComponentLibraryPage.module.css'
import type { ComponentLibraryRecommendation } from '../models/componentLibraryTypes'
import { CodeSnippet } from './CodeSnippet'

interface ComponentRecommendationListProps {
  recommendations: ComponentLibraryRecommendation[]
}

export const ComponentRecommendationList = memo(function ComponentRecommendationList({
  recommendations,
}: ComponentRecommendationListProps): ReactElement {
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
})

ComponentRecommendationList.displayName = 'ComponentRecommendationList'
