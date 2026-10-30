// 用途：覆盖缩放、隐藏页和放映重挂载下的图表刻度与字体，不使用业务数据。
import '@file-viewer/capability-pptx-charts'

import { renderPptxPostProcessing } from '@chart-test-entry'
import { ensurePptxViewerStyles } from '@chart-test-styles'

window.runChartRegression = async () => {
  const root = document.body.attachShadow({ mode: 'open' })
  ensurePptxViewerStyles(document, root)
  const first = document.createElement('div')
  const second = document.createElement('div')
  root.append(first, second)
  const frame = document.createElement('div')
  frame.className = 'flyfish-pptx-content'
  frame.style.cssText = 'transform:scale(.35);transform-origin:top left;width:650px;height:400px'
  first.append(frame)
  const target = document.createElement('div')
  target.id = 'regression-chart'
  target.style.cssText = 'position:relative;width:650px;height:400px'
  frame.append(target)
  const font = { family: 'serif', sizePt: 18 }
  const series = {
    key: 'Revenue',
    values: [
      { x: 0, y: 1000000 },
      { x: 1, y: 1600000 },
    ],
    xlabels: { 0: 'September', 1: 'November' },
  }
  const model = {
    schemaVersion: 1,
    font,
    axes: [
      {
        id: 'x',
        kind: 'category',
        deleted: false,
        reversed: false,
        majorGridlines: false,
        labelRotation: 0,
        font,
      },
      { id: 'y', kind: 'value', deleted: false, reversed: false, majorGridlines: true, font },
    ],
    groups: [
      {
        chartType: 'barChart',
        barDirection: 'col',
        axisIds: ['x', 'y'],
        series: [series],
        options: {},
      },
    ],
  }
  const handle = await renderPptxPostProcessing(
    {
      MsgQueue: [
        {
          data: {
            chartID: target.id,
            chartType: 'barChart',
            chartData: [series],
            chartModel: model,
            chartOptions: {},
          },
        },
      ],
    },
    root
  )
  const settle = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const checks = []
  const check = async (phase) => {
    await settle()
    const svg = target.querySelector('svg')
    if (!svg) throw new Error('Chart did not render')
    const bounds = svg.getBoundingClientRect()
    const labels = [...target.querySelectorAll('.bb-axis-y .tick text')].map((label) => {
      const box = label.getBoundingClientRect()
      const style = getComputedStyle(label)
      return {
        text: label.textContent,
        left: box.left - bounds.left,
        top: box.top - bounds.top,
        right: bounds.right - box.right,
        bottom: bounds.bottom - box.bottom,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
      }
    })
    if (labels.length < 3) throw new Error('Axis ticks missing')
    checks.push({ phase, labels })
  }
  await check('scaled')
  second.append(frame)
  frame.style.transform = 'scale(1.25)'
  await check('presentation')
  first.append(frame)
  frame.style.transform = 'scale(.5)'
  await check('restored')
  handle.destroy()
  return checks
}
