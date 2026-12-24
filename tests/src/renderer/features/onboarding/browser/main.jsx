import React from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { TourHost } from '../../../../../../src/renderer/src/features/onboarding/components/TourHost'
import { requestTourStart } from '../../../../../../src/renderer/src/features/onboarding/model/tourController'
import { NewUserTour } from '../../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

createRoot(document.getElementById('root')).render(
  <HashRouter>
    <button id="replay" onClick={() => requestTourStart(NewUserTour.id)}>
      手动重看
    </button>
    <button
      data-tour-id="sidebar-nav-settings"
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent('velaros:onboarding-sidebar-page-selected', {
            detail: { page: 'settings' },
          })
        )
      }
    >
      Settings
    </button>
    <button data-tour-id="settings-tab-features">Features</button>
    <section data-tour-id="model-provider-card" />
    <TourHost />
  </HashRouter>
)
