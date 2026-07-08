import { expect, test } from 'bun:test'

import {
  resolveSidebarKeyboardNavigationToggleAction,
  shouldEnableSidebarKeyboardNavigationFromShortcut,
} from '../../src/renderer/src/components/shell/sidebar/sidebarSessionList.shared'

test('single Alt or Option key enables sidebar keyboard navigation', () => {
  expect(
    shouldEnableSidebarKeyboardNavigationFromShortcut({
      key: 'Alt',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
    })
  ).toBe(true)
})

test('modified Alt key presses do not enable sidebar keyboard navigation', () => {
  expect(
    shouldEnableSidebarKeyboardNavigationFromShortcut({
      key: 'ArrowDown',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
    })
  ).toBe(false)
  expect(
    shouldEnableSidebarKeyboardNavigationFromShortcut({
      key: 'Alt',
      altKey: true,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
    })
  ).toBe(false)
})

test('Alt key does not enable sidebar keyboard navigation while editing text or repeating', () => {
  expect(
    shouldEnableSidebarKeyboardNavigationFromShortcut({
      key: 'Alt',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: true,
    })
  ).toBe(false)
  expect(
    shouldEnableSidebarKeyboardNavigationFromShortcut({
      key: 'Alt',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: true,
      targetIsEditable: false,
    })
  ).toBe(false)
})

test('left and right arrows collapse or expand the sidebar while keyboard navigation is armed', () => {
  expect(
    resolveSidebarKeyboardNavigationToggleAction({
      key: 'ArrowLeft',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
      keyboardNavigationArmed: true,
      collapsed: false,
    })
  ).toBe('collapse')
  expect(
    resolveSidebarKeyboardNavigationToggleAction({
      key: 'ArrowRight',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
      keyboardNavigationArmed: true,
      collapsed: true,
    })
  ).toBe('expand')
})

test('left and right arrows do not toggle the sidebar outside keyboard navigation mode', () => {
  expect(
    resolveSidebarKeyboardNavigationToggleAction({
      key: 'ArrowLeft',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
      keyboardNavigationArmed: false,
      collapsed: false,
    })
  ).toBeNull()
  expect(
    resolveSidebarKeyboardNavigationToggleAction({
      key: 'ArrowRight',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      targetIsEditable: false,
      keyboardNavigationArmed: true,
      collapsed: true,
    })
  ).toBeNull()
})
