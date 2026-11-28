import { type ReactElement, useEffect, useRef, useState } from 'react'
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import {
  type EChartsCoreOption,
  type EChartsType,
  init,
  use as registerEChartsModules,
} from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { InlineChatChartSpec } from './inlineChatChartSpec'

import styles from '@/styles/components/chat/conversation/InlineChatChart.module.css'

registerEChartsModules([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer,
])

export function InlineChatChartPlot({
  chart,
  label,
}: {
  chart: InlineChatChartSpec
  label: string
}): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<Nullable<AppError>>(null)

  useEffect(() => {
    const container = containerRef.current!
    let instance: Nullable<EChartsType> = null
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      if (width < 1 || height < 1) return
      try {
        if (instance) {
          instance.resize({ width, height })
          return
        }
        instance = init(container, null, { renderer: 'svg', width, height })
        instance.setOption(buildChartOption(chart))
      } catch (error) {
        observer.disconnect()
        setError(AppError.from(error))
      }
    })
    observer.observe(container)
    return () => {
      observer.disconnect()
      instance?.dispose()
    }
  }, [chart])

  if (error) throw error
  return <div ref={containerRef} className={styles.plot} role="img" aria-label={label} />
}

function buildChartOption(chart: InlineChatChartSpec): EChartsCoreOption {
  const base = { animation: false, tooltip: { renderMode: 'richText' } }
  if (chart.type === 'pie')
    return {
      ...base,
      legend: { type: 'scroll', top: 0 },
      series: [{ type: 'pie', center: ['50%', '56%'], radius: '67%', data: chart.slices }],
    }

  const hasLegend = chart.series.length > 1
  return {
    ...base,
    grid: {
      top: hasLegend || chart.yLabel ? 54 : 20,
      right: 22,
      bottom: chart.xLabel ? 48 : 32,
      left: 54,
    },
    legend: { type: 'scroll', top: 0, show: hasLegend },
    xAxis:
      chart.type === 'scatter'
        ? { type: 'value', name: chart.xLabel, nameLocation: 'middle', nameGap: 24 }
        : {
            type: 'category',
            data: chart.categories,
            name: chart.xLabel,
            nameLocation: 'middle',
            nameGap: 24,
            axisLabel: { hideOverlap: true },
          },
    yAxis: { type: 'value', name: chart.yLabel },
    tooltip: { ...base.tooltip, trigger: chart.type === 'scatter' ? 'item' : 'axis' },
    series: chart.series.map(({ name, values }) => ({ type: chart.type, name, data: values })),
  }
}
