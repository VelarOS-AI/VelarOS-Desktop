import type {
  ComponentLibraryApiRow,
  ComponentLibraryEntry,
} from '../models/componentLibraryTypes'
import type { ComponentLibraryTranslate } from './componentLibraryPageTypes'

export function getDefaultApiRows(
  entry: ComponentLibraryEntry,
  t: ComponentLibraryTranslate
): ComponentLibraryApiRow[] {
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
