import assert from 'node:assert/strict'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import type { BusinessCascadingMenuRenderProps } from '../../src/renderer/src/components/business/menu'
import {
  ComposerAddMenuPrimaryPanel,
  type ComposerAddMenuPrimaryPanelProps,
} from '../../src/renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel'

function hasNestedButton(markup: string): boolean {
  const tagPattern = /<\/?button\b[^>]*>/giu
  let buttonDepth = 0

  for (const match of markup.matchAll(tagPattern)) {
    const tag = match[0]
    if (tag.startsWith('</')) {
      buttonDepth = Math.max(0, buttonDepth - 1)
      continue
    }

    if (buttonDepth > 0) return true
    buttonDepth += 1
  }

  return false
}

function createMenuProps(): BusinessCascadingMenuRenderProps {
  const classes = {
    item: 'menu-item',
    itemLabel: 'menu-item-label',
    check: 'menu-check',
    count: 'menu-count',
    disclosure: 'menu-disclosure',
    header: 'menu-header',
    sectionList: 'menu-section-list',
    icon: 'menu-icon',
    allowOverflowPanel: 'menu-allow-overflow-panel',
    nestedSubmenuPanel: 'menu-nested-submenu-panel',
  } as const

  return {
    activeSubmenuId: null,
    classes,
    close: () => {},
    closeSubmenus: () => {},
    getLeafItemProps: (options = {}) => options,
    getPrimaryPanelProps: (options = {}) => options,
    getSubmenuPanelProps: (options = {}) => options,
    getSubmenuTriggerProps: (_submenuId, options = {}) => options,
    openSubmenu: () => {},
  }
}

function createProps(): ComposerAddMenuPrimaryPanelProps {
  return {
    menu: createMenuProps(),
    disabled: false,
    t: ((key: string) => key) as ComposerAddMenuPrimaryPanelProps['t'],
    SubmenuDisclosureIcon: () => createElement('span'),
    attachments: {
      showAddFilesItem: false,
      onSelectFilesClick: () => {},
    },
    features: {
      showSkillsSubmenu: false,
      showQuickPromptsSubmenu: false,
      showPluginsSubmenu: false,
      canTogglePlanFeature: true,
      planModeActive: false,
      updatePlanMode: () => {},
      canToggleHtmlArtifacts: true,
      htmlArtifactsActive: true,
      updateHtmlArtifacts: () => {},
      canToggleGoalMode: true,
      goalModeActive: false,
      updateGoalMode: () => {},
    },
  }
}

test('composer add menu toggle rows do not render nested buttons', () => {
  const markup = renderToStaticMarkup(createElement(ComposerAddMenuPrimaryPanel, createProps()))

  assert.equal(hasNestedButton(markup), false)
})
