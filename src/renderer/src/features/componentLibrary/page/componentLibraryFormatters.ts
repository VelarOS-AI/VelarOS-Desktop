import type { ComponentLibraryLayer } from '../models/componentLibraryTypes'

import type { ComponentLibraryTranslate } from './componentLibraryPageTypes'

export function formatLayer(layer: ComponentLibraryLayer, t: ComponentLibraryTranslate): string {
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
