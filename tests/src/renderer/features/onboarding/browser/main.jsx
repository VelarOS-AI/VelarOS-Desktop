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
    <TourHost />
  </HashRouter>
)
