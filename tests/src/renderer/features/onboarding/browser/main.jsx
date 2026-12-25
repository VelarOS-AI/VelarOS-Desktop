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
    <button data-tour-id="settings-tab-features">Plugins</button>
    <div data-tour-id="feature-filters">Installed · Available</div>
    <article data-plugin-id="people">Talent center</article>
    <article data-plugin-id="@velaros-ai/skill-computeruse">Computer Use</article>
    <button data-tour-id="talent-library">Library</button>
    <div data-chat-input-root="true">Composer</div>
    <div data-tour-id="workbench-tools">Projects</div>
    <div data-tour-id="workbench-actions">Console</div>
    <section data-tour-id="model-provider-card" />
    <TourHost />
  </HashRouter>
)
