import { type ReactElement, useState } from 'react'
import { CheckIcon } from '@phosphor-icons/react'
import { HexColorInput, HexColorPicker } from 'react-colorful'

import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '@velaros/core/constants/workspaceSpaces'

import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { normalizePrimaryColor } from '@utils/style/primaryColorTheme'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'

import {
  type OnboardingExperience,
  type OnboardingOptionalFeature,
  type OnboardingProfile,
  type OnboardingRole,
  readOnboardingProfile,
  saveOnboardingProfile,
} from '../model/onboardingProfileStore'

import styles from '@/styles/features/onboarding/TourOverlay.module.css'

const ThemeOptions = [
  { color: '#333366', labelKey: 'tour.themeIndigo' },
  { color: '#2563EB', labelKey: 'tour.themeBlue' },
  { color: '#0F766E', labelKey: 'tour.themeTeal' },
  { color: '#3F7D4D', labelKey: 'tour.themeGreen' },
  { color: '#C2410C', labelKey: 'tour.themeOrange' },
  { color: '#BE3A68', labelKey: 'tour.themeRose' },
] as const satisfies ReadonlyArray<{ color: string; labelKey: MessageKey }>

const RoleOptions = [
  { value: 'developer', labelKey: 'tour.profileRoleDeveloper' },
  { value: 'product', labelKey: 'tour.profileRoleProduct' },
  { value: 'operations', labelKey: 'tour.profileRoleOperations' },
  { value: 'student', labelKey: 'tour.profileRoleStudent' },
  { value: 'other', labelKey: 'tour.profileRoleOther' },
] as const satisfies ReadonlyArray<{ value: OnboardingRole; labelKey: MessageKey }>

const ExperienceOptions = [
  { value: 'new', labelKey: 'tour.profileExperienceNew' },
  { value: 'familiar', labelKey: 'tour.profileExperienceFamiliar' },
  { value: 'advanced', labelKey: 'tour.profileExperienceAdvanced' },
] as const satisfies ReadonlyArray<{ value: OnboardingExperience; labelKey: MessageKey }>

const InterestOptions = [
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.Browser,
] as const satisfies readonly WorkspaceSpaceKindValue[]

const OptionalFeatureOptions = [
  { value: 'scheduled-tasks', labelKey: 'tour.profileFeatureScheduledTasks' },
  { value: 'memory', labelKey: 'tour.profileFeatureMemory' },
  { value: 'skills', labelKey: 'tour.profileFeatureSkills' },
  { value: 'velaros-control', labelKey: 'tour.profileFeatureVelarOSControl' },
  { value: 'office', labelKey: 'tour.profileFeatureOffice' },
] as const satisfies ReadonlyArray<{
  value: OnboardingOptionalFeature
  labelKey: MessageKey
}>

const VisualPresentationOptions = [
  { value: 'widget', labelKey: 'tour.profileFeatureWidget' },
  { value: 'html-artifact', labelKey: 'tour.profileFeatureHtmlArtifact' },
] as const satisfies ReadonlyArray<{
  value: OnboardingOptionalFeature
  labelKey: MessageKey
}>

export function TourThemeChoice(): ReactElement {
  const { t } = useI18n()
  const { primaryColor, setPrimaryColor } = useRendererPreferences()
  const [customPickerOpen, setCustomPickerOpen] = useState(false)
  const selectedColor = normalizePrimaryColor(primaryColor)
  const selectedPreset = ThemeOptions.some(
    (option) => normalizePrimaryColor(option.color) === selectedColor
  )
  const customSelected = !selectedPreset

  return (
    <div className={styles.themeChoiceGrid}>
      {ThemeOptions.map((option) => {
        const selected = selectedColor === normalizePrimaryColor(option.color)
        return (
          <button
            key={option.color}
            type="button"
            className={styles.themeChoice}
            data-tour-voice-option={t(option.labelKey)}
            data-selected={selected}
            aria-pressed={selected}
            onClick={() => {
              setCustomPickerOpen(false)
              void setPrimaryColor(option.color)
            }}
          >
            <span className={styles.themeSwatch} style={{ backgroundColor: option.color }}>
              {selected && <CheckIcon size={16} weight="bold" aria-hidden />}
            </span>
            <span>{t(option.labelKey)}</span>
          </button>
        )
      })}

      <button
        type="button"
        className={`${styles.themeChoice} ${styles.themeCustomChoice}`}
        data-tour-voice-option={t('tour.themeCustom')}
        data-selected={customSelected || customPickerOpen}
        aria-pressed={customSelected}
        aria-expanded={customPickerOpen}
        onClick={() => setCustomPickerOpen((current) => !current)}
      >
        <span className={`${styles.themeSwatch} ${styles.themeCustomSwatch}`}>
          {customSelected && <CheckIcon size={16} weight="bold" aria-hidden />}
        </span>
        <span>{t('tour.themeCustom')}</span>
        <span className={styles.themeCustomValue}>{selectedColor.toUpperCase()}</span>
      </button>

      {customPickerOpen && (
        <div className={styles.themeCustomPanel}>
          <HexColorPicker
            color={selectedColor}
            onChange={(color) => void setPrimaryColor(color)}
            aria-label={t('tour.themeCustom')}
          />
          <label className={styles.themeHexInputRow}>
            <span className={styles.themeHexInputLabel}>HEX</span>
            <HexColorInput
              aria-label={`${t('tour.themeCustom')} HEX`}
              className={`velar-input velar-input-size-sm velar-input-variant-default ${styles.themeHexInput}`}
              color={selectedColor}
              onChange={(color) => void setPrimaryColor(color)}
              prefixed
            />
          </label>
        </div>
      )}
    </div>
  )
}

export function TourOnboardingProfile({
  onComplete,
}: {
  onComplete: (profile: OnboardingProfile) => void
}): ReactElement {
  const { t } = useI18n()
  const existing = readOnboardingProfile()
  const [role, setRole] = useState<Nullable<OnboardingRole>>(existing?.role ?? null)
  const [experience, setExperience] = useState<OnboardingExperience>(existing?.experience ?? 'new')
  const [primaryInterest, setPrimaryInterest] = useState<Nullable<WorkspaceSpaceKindValue>>(
    existing?.primaryInterest ?? null
  )
  const [featureInterests, setFeatureInterests] = useState<OnboardingOptionalFeature[]>(
    existing?.featureInterests ?? []
  )
  const canContinue = !!role && !!primaryInterest

  const toggleFeatureInterest = (feature: OnboardingOptionalFeature): void => {
    setFeatureInterests((current) => {
      if (feature !== 'widget' && feature !== 'html-artifact')
        return current.includes(feature)
          ? current.filter((candidate) => candidate !== feature)
          : [...current, feature]

      const withoutVisualPresentation = current.filter(
        (candidate) => candidate !== 'widget' && candidate !== 'html-artifact'
      )
      return current.includes(feature)
        ? withoutVisualPresentation
        : [...withoutVisualPresentation, feature]
    })
  }

  const finish = (): void => {
    if (!role || !primaryInterest) return
    onComplete(saveOnboardingProfile({ role, experience, primaryInterest, featureInterests }))
  }

  return (
    <div className={styles.preferenceForm}>
      <div className={styles.preferenceGroup}>
        <div className={styles.preferenceLabel}>{t('tour.profileRoleLabel')}</div>
        <div className={styles.preferenceOptions}>
          {RoleOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              className={styles.preferenceOption}
              data-tour-voice-option={t(option.labelKey)}
              data-selected={role === option.value}
              aria-pressed={role === option.value}
              onClick={() => setRole(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.preferenceGroup}>
        <div className={styles.preferenceLabel}>{t('tour.profileInterestLabel')}</div>
        <div className={styles.interestOptions}>
          {InterestOptions.map((space) => (
            <button
              key={space}
              type="button"
              className={styles.interestOption}
              data-tour-voice-option={t(getWorkspaceSpaceDescriptor(space).labelKey)}
              data-selected={primaryInterest === space}
              aria-pressed={primaryInterest === space}
              onClick={() => setPrimaryInterest(space)}
            >
              <WorkspaceSpaceIcon space={space} size={16} weight="bold" />
              <span>{t(getWorkspaceSpaceDescriptor(space).labelKey)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className={styles.preferenceGroup}>
        <div className={styles.preferenceLabel}>{t('tour.profileExperienceLabel')}</div>
        <div className={styles.preferenceOptions}>
          {ExperienceOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              className={styles.preferenceOption}
              data-tour-voice-option={t(option.labelKey)}
              data-selected={experience === option.value}
              aria-pressed={experience === option.value}
              onClick={() => setExperience(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.preferenceGroup}>
        <div className={styles.preferenceLabel}>{t('tour.profileFeatureInterestLabel')}</div>
        <div className={styles.preferenceHint}>{t('tour.profileFeatureInterestHint')}</div>
        <div className={styles.preferenceOptions}>
          {OptionalFeatureOptions.map((option) => {
            const selected = featureInterests.includes(option.value)
            return (
              <button
                key={option.value}
                type="button"
                className={styles.preferenceOption}
                data-tour-voice-option={t(option.labelKey)}
                data-selected={selected}
                aria-pressed={selected}
                onClick={() => toggleFeatureInterest(option.value)}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
        <div className={styles.preferenceLabel}>{t('tour.profileVisualModeLabel')}</div>
        <div className={styles.preferenceHint}>{t('tour.profileVisualModeHint')}</div>
        <div className={styles.preferenceOptions}>
          {VisualPresentationOptions.map((option) => {
            const selected = featureInterests.includes(option.value)
            return (
              <button
                key={option.value}
                type="button"
                className={styles.preferenceOption}
                data-tour-voice-option={t(option.labelKey)}
                data-selected={selected}
                aria-pressed={selected}
                onClick={() => toggleFeatureInterest(option.value)}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
      </div>

      <button
        type="button"
        className={styles.ctaButton}
        data-tour-voice-action="next"
        disabled={!canContinue}
        onClick={finish}
      >
        {t('tour.profileContinue')}
      </button>
    </div>
  )
}
