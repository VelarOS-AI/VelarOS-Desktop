import { type ReactElement, useMemo } from 'react'
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  InfoIcon,
  ListChecksIcon,
  PaperPlaneTiltIcon,
  PencilSimpleLineIcon,
  PuzzlePieceIcon,
  TargetIcon,
  WarningCircleIcon,
  WrenchIcon,
  XCircleIcon,
  XIcon,
} from '@phosphor-icons/react'

import type {
  ContentBlock,
  UserActionCardAction,
  UserActionForm,
  UserActionFormField,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Label } from '@velaros/ui/primitives/display/Label'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Radio, RadioGroup } from '@velaros/ui/primitives/forms/RadioGroup'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { ActionCard, ActionCardIconButton } from '@velaros/ui/product/layout/ActionCard'

import {
  fieldHtmlId,
  type FormDraftValue,
  type FormDraftValues,
  type FormErrors,
  getDefaultActionIcon,
  getTextActionLabel,
  selectCardTone,
  shouldRenderTextAction,
  type UserActionEntry,
} from '@hooks/chat/messages/userActionCardViewModel.pure'
import {
  type UserActionResolution,
  useUserActionCardViewModel,
} from '@hooks/chat/messages/useUserActionCardViewModel'
import { shouldForceDisableConsumedUserActionCard } from '@utils/chat/userActionCard.utils'
import {
  resolveUserActionCardVisualIcon,
  type UserActionCardVisualIcon,
  userActionCardVisualIconClassName,
} from '@utils/chat/userActionCard.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/tools/UserActionCard.module.css'

const cx = StyleUtils.bindCx(styles)

export type { UserActionResolution }

function renderCardIcon(icon: UserActionCardVisualIcon): ReactElement {
  switch (icon) {
    case 'success':
      return <CheckCircleIcon size={17} weight="fill" />
    case 'danger':
      return <XCircleIcon size={17} weight="fill" />
    case 'warning':
      return <WarningCircleIcon size={17} weight="fill" />
    case 'plugin':
      return <PuzzlePieceIcon size={17} weight="fill" />
    case 'plan':
      return <ListChecksIcon size={17} weight="bold" />
    case 'target':
      return <TargetIcon size={17} weight="bold" />
    case 'tool':
      return <WrenchIcon size={17} weight="duotone" />
    case 'workspace':
      return <FolderOpenIcon size={17} weight="duotone" />
    case 'memory':
      return <DatabaseIcon size={17} weight="duotone" />
    case 'input':
      return <PencilSimpleLineIcon size={17} weight="fill" />
    case 'info':
    default:
      return <InfoIcon size={17} weight="fill" />
  }
}

function renderActionIcon(action: UserActionCardAction, completed: boolean): ReactElement {
  if (completed) return <CheckIcon size={15} weight="bold" />

  const icon = action.icon ?? getDefaultActionIcon(action)

  switch (icon) {
    case 'plugin':
      return <PuzzlePieceIcon size={15} weight="bold" />
    case 'plan':
      return <ListChecksIcon size={15} weight="bold" />
    case 'target':
      return <TargetIcon size={15} weight="bold" />
    case 'reject':
      return <XIcon size={15} weight="bold" />
    case 'tool':
      return <WrenchIcon size={15} weight="bold" />
    case 'workspace':
      return <FolderOpenIcon size={15} weight="bold" />
    case 'memory':
      return <DatabaseIcon size={15} weight="bold" />
    case 'open':
      return <ArrowSquareOutIcon size={15} weight="bold" />
    case 'send':
      return <PaperPlaneTiltIcon size={15} weight="bold" />
    case 'input':
      return <PencilSimpleLineIcon size={15} weight="bold" />
    case 'confirm':
    default:
      return <CheckIcon size={15} weight="bold" />
  }
}

function isPlanChoiceCard({
  actionEntries,
  cardVisualIcon,
  blocking,
}: {
  actionEntries: readonly UserActionEntry[]
  cardVisualIcon: UserActionCardVisualIcon
  blocking: boolean
}): boolean {
  if (!blocking || cardVisualIcon !== 'plan') return false

  const hasImplementationChoice = actionEntries.some((entry) => entry.action.kind === 'acknowledge')
  const hasAdjustmentChoice = actionEntries.some(
    (entry) => entry.action.kind === 'reject' || entry.action.kind === 'submit_input'
  )

  return hasImplementationChoice && hasAdjustmentChoice
}

function UserActionFormFields({
  cardId,
  form,
  fields,
  values,
  errors,
  disabled,
  onChange,
}: {
  cardId: string
  form: UserActionForm
  fields: readonly UserActionFormField[]
  values: FormDraftValues
  errors: FormErrors
  disabled: boolean
  onChange: (fieldId: string, value: FormDraftValue) => void
}): ReactElement {
  const { t } = useI18n()

  return (
    <div className={form.layout === 'grid' ? styles.formGrid : styles.formStack}>
      {fields.map((field) => {
        const id = fieldHtmlId(cardId, field.id)
        const error = errors[field.id]
        const value = values[field.id]
        const label = (
          <div className={styles.formLabelRow}>
            <Label className={styles.formLabel} htmlFor={id}>
              {field.label}
            </Label>
          </div>
        )
        const help = error ? (
          <div className={styles.formError}>{error}</div>
        ) : field.help ? (
          <div className={styles.formHelp}>{field.help}</div>
        ) : null

        switch (field.type) {
          case 'textarea':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Textarea
                  id={id}
                  size="sm"
                  className={styles.formTextarea}
                  disabled={disabled}
                  value={isString(value) ? value : ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  aria-invalid={!!error}
                  onChange={(event) => onChange(field.id, event.currentTarget.value)}
                />
                {help}
              </div>
            )
          case 'select':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Select
                  id={id}
                  size="sm"
                  disabled={disabled}
                  value={optionalWhen(isNonBlankString, value)}
                  placeholder={field.placeholder ?? t('userActionForm.selectPlaceholder')}
                  options={field.options ?? []}
                  onChange={(next) => onChange(field.id, next)}
                />
                {help}
              </div>
            )
          case 'radio':
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <RadioGroup
                  className={styles.formOptionGroup}
                  value={isString(value) ? value : ''}
                  disabled={disabled}
                  onValueChange={(next) => onChange(field.id, next)}
                >
                  {(field.options ?? []).map((option) => (
                    <div key={option.value} className={styles.formOptionRow}>
                      <Radio size="sm" value={option.value} />
                      <span className={styles.formOptionText}>
                        <span className={styles.formOptionLabel}>
                          {option.label}
                          {option.recommended ? (
                            <span className={styles.formOptionRecommended}>
                              {t('userActionForm.recommended')}
                            </span>
                          ) : null}
                        </span>
                        {option.description ? (
                          <span className={styles.formOptionDescription}>{option.description}</span>
                        ) : null}
                      </span>
                    </div>
                  ))}
                </RadioGroup>
                {help}
              </div>
            )
          case 'checkbox':
            return (
              <div key={field.id} className={styles.formField}>
                <div className={styles.formCheckboxRow}>
                  <Checkbox
                    id={id}
                    size="sm"
                    checked={isBoolean(value) ? value : false}
                    disabled={disabled}
                    onCheckedChange={(next) => onChange(field.id, next)}
                  />
                  <span className={styles.formOptionText}>
                    <span className={styles.formOptionLabel}>{field.label}</span>
                    {field.help ? (
                      <span className={styles.formOptionDescription}>{field.help}</span>
                    ) : null}
                  </span>
                </div>
                {error ? <div className={styles.formError}>{error}</div> : null}
              </div>
            )
          case 'checkboxes': {
            const selectedValues = isArray(value) ? value : []

            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <div className={styles.formOptionGroup}>
                  {(field.options ?? []).map((option) => {
                    const checked = selectedValues.includes(option.value)

                    return (
                      <div key={option.value} className={styles.formOptionRow}>
                        <Checkbox
                          size="sm"
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(next) =>
                            onChange(
                              field.id,
                              next
                                ? [...selectedValues, option.value]
                                : selectedValues.filter((item) => item !== option.value)
                            )
                          }
                        />
                        <span className={styles.formOptionText}>
                          <span className={styles.formOptionLabel}>
                            {option.label}
                            {option.recommended ? (
                              <span className={styles.formOptionRecommended}>
                                {t('userActionForm.recommended')}
                              </span>
                            ) : null}
                          </span>
                          {option.description ? (
                            <span className={styles.formOptionDescription}>
                              {option.description}
                            </span>
                          ) : null}
                        </span>
                      </div>
                    )
                  })}
                </div>
                {help}
              </div>
            )
          }
          default:
            return (
              <div key={field.id} className={styles.formField}>
                {label}
                <Input
                  id={id}
                  size="sm"
                  type="text"
                  inputMode={optionalWhenLazy(field.type === 'number', () => 'decimal')}
                  disabled={disabled}
                  value={isString(value) ? value : ''}
                  maxLength={field.maxLength}
                  placeholder={field.placeholder}
                  aria-invalid={!!error}
                  onChange={(event) => onChange(field.id, event.currentTarget.value)}
                />
                {help}
              </div>
            )
        }
      })}
    </div>
  )
}

export function UserActionCard({
  block,
  onActionComplete,
  onDismiss,
  disabled = false,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'user-action-card' }>
  onActionComplete?: (resolution: UserActionResolution) => void | Promise<void>
  onDismiss?: () => void
  disabled?: boolean
  sessionId: string
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const viewModel = useUserActionCardViewModel({
    block,
    sessionId,
    disabled,
    onActionComplete,
    onDismiss,
  })

  const cardVisualIcon = useMemo(
    () => resolveUserActionCardVisualIcon(viewModel.card),
    [viewModel.card]
  )
  const cardIconClassName = useMemo(
    () => cx('cardIcon', userActionCardVisualIconClassName(cardVisualIcon)),
    [cardVisualIcon]
  )
  const isModePreflightCard = cardVisualIcon === 'plan' || cardVisualIcon === 'target'
  const shouldRenderPlanChoiceCard = isPlanChoiceCard({
    actionEntries: viewModel.actionEntries,
    cardVisualIcon,
    blocking: viewModel.card.blocking,
  })

  if (viewModel.isHidden) return null

  const renderSkipButton = (className: string): Nullable<ReactElement> => {
    if (cardVisualIcon === 'plugin') return null
    if (!viewModel.shouldShowSkipButton) return null

    return (
      <Button
        size="sm"
        variant="ghost"
        hoverBackground={false}
        className={className}
        disabled={
          viewModel.interactionDisabled || viewModel.settled || !!viewModel.pendingActionKey
        }
        onClick={viewModel.skipCard}
      >
        {t('common.skip')}
      </Button>
    )
  }
  const renderChoiceActions = (): Nullable<ReactElement> => {
    if (!viewModel.shouldShowCardActions) return null

    return (
      <div className={styles.choiceActionList}>
        {viewModel.actionEntries.map((entry, index) => {
          const { action } = entry
          const isCompleted = viewModel.completedActionKey === entry.key
          const label = shouldRenderTextAction(action)
            ? getTextActionLabel(action, t)
            : isCompleted && action.completedLabel
              ? action.completedLabel
              : action.label
          const buttonDisabled = viewModel.isActionButtonDisabled(entry)

          return (
            <button
              key={entry.key}
              type="button"
              className={cx(
                'choiceActionButton',
                action.kind === 'reject' && 'choiceActionButtonReject'
              )}
              disabled={buttonDisabled}
              onClick={() => viewModel.submitAction(entry)}
            >
              <span className={styles.choiceActionIndex}>{index + 1}</span>
              <span className={styles.choiceActionLabel}>{label}</span>
            </button>
          )
        })}
        {renderSkipButton(styles.skipTextButton)}
      </div>
    )
  }

  return (
    <div
      className={cx(
        'cardFrame',
        shouldRenderPlanChoiceCard && 'cardFrameChoice',
        viewModel.isConsumed &&
          shouldForceDisableConsumedUserActionCard(viewModel.isConsumed, viewModel.isTimedOut) &&
          styles.cardConsumed
      )}
      onMouseEnter={() => viewModel.setTimeoutPaused(true)}
      onMouseLeave={() => viewModel.setTimeoutPaused(false)}
    >
      <ActionCard
        className={cx(
          'card',
          shouldRenderPlanChoiceCard && 'choiceCard',
          'velar-action-card-chromeless'
        )}
        tone={selectCardTone(viewModel.card)}
        icon={shouldRenderPlanChoiceCard ? null : renderCardIcon(cardVisualIcon)}
        iconClassName={cardIconClassName}
        title={viewModel.card.title}
        description={
          viewModel.completedEntry?.action.completedDescription ?? viewModel.card.description
        }
        actionsClassName={styles.actions}
        actions={
          !shouldRenderPlanChoiceCard && viewModel.shouldShowCardActions ? (
            <>
              {viewModel.actionEntries.map((entry) => {
                const { action } = entry
                const isCompleted = viewModel.completedActionKey === entry.key
                const label = shouldRenderTextAction(action)
                  ? getTextActionLabel(action, t)
                  : isCompleted && action.completedLabel
                    ? action.completedLabel
                    : action.label
                const buttonDisabled = viewModel.isActionButtonDisabled(entry)

                if (isModePreflightCard && shouldRenderTextAction(action))
                  return (
                    <ActionCardIconButton
                      key={entry.key}
                      label={label}
                      disabled={buttonDisabled}
                      className={cx(
                        'preflightActionButton',
                        action.kind === 'reject' && 'preflightActionButtonReject'
                      )}
                      onClick={() => viewModel.submitAction(entry)}
                    >
                      {renderActionIcon(action, isCompleted)}
                    </ActionCardIconButton>
                  )

                if (shouldRenderTextAction(action))
                  return (
                    <Button
                      key={entry.key}
                      size="sm"
                      variant={action.kind === 'reject' ? 'destructiveGhost' : 'ghost'}
                      className={styles.actionTextButton}
                      disabled={buttonDisabled}
                      onClick={() => viewModel.submitAction(entry)}
                    >
                      <span className={styles.actionTextButtonIcon} aria-hidden="true">
                        {renderActionIcon(action, isCompleted)}
                      </span>
                      {label}
                    </Button>
                  )

                return (
                  <ActionCardIconButton
                    key={entry.key}
                    label={label}
                    disabled={buttonDisabled}
                    tone={action.kind === 'reject' ? 'danger' : 'default'}
                    onClick={() => viewModel.submitAction(entry)}
                  >
                    {renderActionIcon(action, isCompleted)}
                  </ActionCardIconButton>
                )
              })}
              {renderSkipButton(styles.skipTextButton)}
            </>
          ) : null
        }
      >
        {shouldRenderPlanChoiceCard ? renderChoiceActions() : null}
        {viewModel.card.form ? (
          <UserActionFormFields
            cardId={viewModel.card.id}
            form={viewModel.card.form}
            fields={viewModel.formFields}
            values={viewModel.formValues}
            errors={viewModel.formErrors}
            disabled={viewModel.isFormDisabled}
            onChange={viewModel.handleFormFieldChange}
          />
        ) : null}
        {viewModel.activeInputEntry ? (
          <div className={styles.inputPanel}>
            <Input
              size="sm"
              className={styles.inputLine}
              disabled={viewModel.isInputPanelDisabled}
              value={viewModel.inputValue}
              maxLength={optionalWhenLazy(
                viewModel.activeInputEntry.action.kind === 'submit_input' ||
                  viewModel.activeInputEntry.action.kind === 'reject',
                () =>
                  (
                    viewModel.activeInputEntry!.action as Extract<
                      typeof viewModel.activeInputEntry.action,
                      { kind: 'submit_input' | 'reject' }
                    >
                  ).input?.maxLength
              )}
              placeholder={optionalWhenLazy(
                viewModel.activeInputEntry.action.kind === 'submit_input' ||
                  viewModel.activeInputEntry.action.kind === 'reject',
                () =>
                  (
                    viewModel.activeInputEntry!.action as Extract<
                      typeof viewModel.activeInputEntry.action,
                      { kind: 'submit_input' | 'reject' }
                    >
                  ).input?.placeholder
              )}
              onChange={(event) => viewModel.setInputValue(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  viewModel.isInputSubmitDisabled(viewModel.activeInputEntry!)
                )
                  return
                viewModel.submitAction(viewModel.activeInputEntry!, viewModel.inputValue)
              }}
              autoFocus
            />
            <div className={styles.inputActions}>
              {renderSkipButton(styles.skipTextButton)}
              <Button
                size="sm"
                variant="ghost"
                className={styles.inputTextButton}
                disabled={viewModel.isInputPanelDisabled}
                onClick={viewModel.cancelInput}
              >
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                variant={
                  viewModel.activeInputEntry.action.kind === 'reject' ? 'destructiveGhost' : 'ghost'
                }
                className={styles.inputTextButton}
                disabled={
                  viewModel.isInputPanelDisabled ||
                  viewModel.isInputSubmitDisabled(viewModel.activeInputEntry)
                }
                onClick={() =>
                  viewModel.submitAction(viewModel.activeInputEntry!, viewModel.inputValue)
                }
              >
                {getTextActionLabel(viewModel.activeInputEntry.action, t)}
              </Button>
            </div>
          </div>
        ) : null}
        {viewModel.effectiveTimeoutMs && viewModel.effectiveTimeoutMs > 0 ? (
          <div className={styles.timeoutTrack} aria-hidden="true">
            <span
              className={`${styles.timeoutFill} ${viewModel.timeoutPaused ? styles.timeoutFillPaused : ''}`}
              style={{ animationDuration: `${viewModel.effectiveTimeoutMs}ms` }}
            />
          </div>
        ) : null}
      </ActionCard>
      {onDismiss ? (
        <button
          type="button"
          className={styles.dismissButton}
          aria-label={t('sessionStickyDock.dismissAria')}
          title={t('sessionStickyDock.dismissAria')}
          onClick={onDismiss}
        >
          <XIcon size={11} weight="bold" />
        </button>
      ) : null}
    </div>
  )
}
