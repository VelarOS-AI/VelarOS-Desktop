/**
 * @test-meta
 * title: 浏览器目标动作脚本
 * summary: 主进程 · 基础设施浏览器基础设施：目标元素点击脚本在派发前检测遮挡层。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserTargetActionScriptBuilder } from '@velaros/browser-runtime'

test('target action click script reports covered targets before dispatching click', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'click',
    target: {
      ref: '@e3',
      css: 'button[data-testid="submit"]',
      role: 'button',
      text: 'Submit',
      name: null,
      attributes: {
        'data-testid': 'submit',
      },
    },
  })

  assert.equal(script.includes('elementFromPoint'), true)
  assert.equal(script.includes("failureReason: 'covered'"), true)
  assert.equal(script.includes('blockedBy:'), true)
})

test('target action click script can resolve a coordinate click without dispatching DOM click', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript(
    {
      action: 'click',
      target: {
        ref: '@e3',
        css: 'button[data-testid="submit"]',
        role: 'button',
        text: 'Submit',
        name: null,
        attributes: {
          'data-testid': 'submit',
        },
      },
    },
    {
      clickMode: 'coordinate',
    }
  )

  assert.match(script, /clickMode":"coordinate"/)
  assert.match(script, /clickPoint: toPagePoint\(point\)/)
  assert.match(script, /clickMethod: 'coordinate'/)
  assert.doesNotMatch(script, /element\.click\(\)/)
})

test('target action fill script reports select values without a matching option', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'fill',
    value: 'Platinum',
    target: {
      ref: '@e7',
      css: 'select[name="plan"]',
      role: 'combobox',
      text: 'Plan',
      name: 'plan',
      attributes: {
        name: 'plan',
      },
    },
  })

  assert.match(script, /optionByTextOrValue/)
  assert.match(script, /failureReason: 'option-not-found'/)
  assert.match(script, /element\.value = optionByTextOrValue\.value/)
})

test('target action select script supports multiple options and available option diagnostics', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'select',
    value: ['small', 'Medium'],
    target: {
      ref: '@e8',
      css: 'select[name="sizes"]',
      role: 'listbox',
      text: 'Sizes',
      name: 'sizes',
      attributes: {
        name: 'sizes',
      },
    },
  })

  assert.match(script, /payload\.action === 'select'/)
  assert.match(script, /selectedValues/)
  assert.match(script, /option\.selected =/)
  assert.match(script, /availableOptions/)
  assert.match(script, /failureReason: 'option-not-found'/)
})

test('target action fallback matches form fields by label text', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'fill',
    value: 'test@example.com',
    target: {
      ref: '@e9',
      css: null,
      role: 'textbox',
      text: 'Email address',
      name: null,
      attributes: {
        'aria-labelledby': 'email-label',
      },
    },
  })

  assert.match(script, /readAriaLabelledByText/)
  assert.match(script, /readFieldLabelText/)
  assert.match(script, /aria-labelledby/)
  assert.match(script, /closest\('label'\)/)
  assert.match(script, /elementText\(node\) \|\| readFieldLabelText\(node\)/)
})

test('target action fallback searches common ARIA interactive roles by role and text', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'click',
    target: {
      ref: '@e13',
      css: null,
      role: 'menuitem',
      text: 'Delete',
      name: null,
      attributes: {},
    },
  })

  assert.match(script, /\[role="menuitem"\]/)
  assert.match(script, /\[role="option"\]/)
  assert.match(script, /\[role="tab"\]/)
  assert.match(script, /\[role="switch"\]/)
  assert.match(script, /\[role="checkbox"\]/)
  assert.match(script, /\[role="radio"\]/)
})

test('target action script resolves targets inside same-origin iframe frames', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'click',
    target: {
      ref: '@e14',
      css: 'button[data-testid="pay"]',
      role: 'button',
      text: 'Pay',
      name: null,
      frame: {
        css: 'iframe[name="checkout"]',
        name: 'checkout',
        title: null,
        url: null,
      },
      attributes: {
        'data-testid': 'pay',
      },
    },
  } as any)

  assert.match(script, /resolveFrameDocument/)
  assert.match(script, /target\.frame/)
  assert.match(script, /targetDocument\.querySelector/)
  assert.match(script, /frameElement\.getBoundingClientRect/)
  assert.match(script, /toPagePoint\(point\)/)
})

test('target action focus script focuses the matched element', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'focus',
    target: {
      ref: '@e4',
      css: 'input[name="email"]',
      role: 'textbox',
      text: 'Email',
      name: 'email',
      attributes: {
        name: 'email',
      },
    },
  })

  assert.match(script, /payload\.action === 'focus'/)
  assert.match(script, /element\.focus\(\)/)
  assert.match(script, /clickMethod: null/)
})

test('target action hover script returns a coordinate point without dispatching DOM click', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'hover',
    target: {
      ref: '@e5',
      css: 'button[data-testid="menu"]',
      role: 'button',
      text: 'Menu',
      name: null,
      attributes: {
        'data-testid': 'menu',
      },
    },
  })

  assert.match(script, /payload\.action === 'hover'/)
  assert.match(script, /clickPoint: toPagePoint\(point\)/)
  assert.match(script, /clickMethod: 'coordinate'/)
  assert.doesNotMatch(script, /element\.click\(\)/)
})

test('target action scroll_into_view script scrolls the matched element without dispatching click', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'scroll_into_view',
    target: {
      ref: '@e6',
      css: 'section[data-testid="pricing"]',
      role: null,
      text: 'Pricing',
      name: null,
      attributes: {
        'data-testid': 'pricing',
      },
    },
  })

  assert.match(script, /payload\.action === 'scroll_into_view'/)
  assert.match(script, /element\.scrollIntoView\(\{ block: 'center', inline: 'center' \}\)/)
  assert.match(script, /clickMethod: null/)
  assert.doesNotMatch(script, /element\.click\(\)/)
})

test('target action check script resolves label controls and sets checked state', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'check',
    target: {
      ref: '@e9',
      css: 'label[for="remember"]',
      role: 'checkbox',
      text: 'Remember me',
      name: null,
      attributes: {
        for: 'remember',
      },
    },
  })

  assert.match(script, /payload\.action === 'check'/)
  assert.match(script, /resolveCheckableControl/)
  assert.match(script, /label\.control/)
  assert.match(script, /desiredChecked/)
  assert.match(script, /control\.checked = desiredChecked/)
  assert.match(script, /new Event\('change', \{ bubbles: true \}\)/)
})

test('target action clear script clears editable controls without requiring a value', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'clear',
    target: {
      ref: '@e11',
      css: 'textarea[name="notes"]',
      role: 'textbox',
      text: 'Notes',
      name: 'notes',
      attributes: {
        name: 'notes',
      },
    },
  })

  assert.match(script, /payload\.action === 'clear'/)
  assert.match(script, /clearEditableValue/)
  assert.match(script, /node\.value = ''/)
  assert.match(script, /node\.textContent = ''/)
  assert.match(script, /new Event\('input', \{ bubbles: true \}\)/)
})

test('target action select_all script selects native text controls or element contents', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'select_all',
    target: {
      ref: '@e12',
      css: '[contenteditable="true"]',
      role: 'textbox',
      text: 'Draft',
      name: null,
      attributes: {
        contenteditable: 'true',
      },
    },
  })

  assert.match(script, /payload\.action === 'select_all'/)
  assert.match(script, /selectEditableContents/)
  assert.match(script, /node\.select\(\)/)
  assert.match(script, /ownerDocument\.createRange\(\)/)
  assert.match(script, /ownerWindow\.getSelection\(\)/)
})

test('target action uncheck script reports non-checkable targets as not interactable', () => {
  const builder = new BrowserTargetActionScriptBuilder()
  const script = builder.buildTargetActionScript({
    action: 'uncheck',
    target: {
      ref: '@e10',
      css: 'button[data-testid="save"]',
      role: 'button',
      text: 'Save',
      name: null,
      attributes: {
        'data-testid': 'save',
      },
    },
  })

  assert.match(script, /payload\.action === 'uncheck'/)
  assert.match(script, /failureReason: 'not-interactable'/)
  assert.match(script, /clickMethod: null/)
})
