import assert from 'node:assert/strict'

import { test } from 'bun:test'

import '../../../shared/extensions'

import { widgetTools } from '../../../main/tools/collections/Widget.tool'

test('visualize_read_me returns selected widget guidance', async () => {
  const result = await widgetTools.visualize_read_me.execute({ modules: ['diagram', 'chart'] }, {
    abortSignal: new AbortController().signal,
  } as never)

  assert.equal(typeof result, 'object')
  assert.match(JSON.stringify(result), /diagram/)
  assert.match(JSON.stringify(result), /Chart\.js/)
})

test('show_widget requires the readme confirmation flag', async () => {
  await assert.rejects(
    () =>
      widgetTools.show_widget.execute(
        {
          i_have_seen_read_me: false,
          title: 'demo',
          widget_code: '<svg></svg>',
        },
        { abortSignal: new AbortController().signal } as never
      ),
    /visualize_read_me/
  )
})

test('show_widget returns compact render metadata', async () => {
  const result = await widgetTools.show_widget.execute(
    {
      i_have_seen_read_me: true,
      title: 'sales_chart',
      display_title: {
        'zh-CN': '销售图表',
        'en-US': 'Sales chart',
      },
      widget_code: '<div>ok</div>',
      height: 360,
    },
    { abortSignal: new AbortController().signal } as never
  )

  assert.deepEqual(result, {
    rendered: true,
    title: 'sales chart',
    displayTitle: {
      'zh-CN': '销售图表',
      'en-US': 'Sales chart',
    },
    width: 800,
    height: 360,
  })
})
