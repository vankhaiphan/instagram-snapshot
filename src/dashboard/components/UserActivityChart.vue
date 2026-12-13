<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue"
import * as echarts from "echarts/core"
import { LineChart, type LineSeriesOption } from "echarts/charts"
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components"
import { CanvasRenderer } from "echarts/renderers"
import { useI18n } from "vue-i18n"
import type { CombinedHistoryEntry } from "../../types/etc"

// ECharts is imported piecemeal to keep the bundle small, so every chart type and
// option component the option object below relies on has to be listed here. Anything
// missing from this list is dropped without an error.
echarts.use([CanvasRenderer, LineChart, GridComponent, TooltipComponent, LegendComponent])

type Side = "followers" | "following"

const props = defineProps<{
  timeline: CombinedHistoryEntry[]
  mode: "overview" | Side
}>()

const { t } = useI18n()
const host = ref<HTMLDivElement | null>(null)

let chart: echarts.ECharts | null = null
const fitToHost = (): void => {
  chart?.resize()
}

/** Reads a design token from the page, so the chart picks up the light or dark palette. */
function cssToken(variable: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim()
  return value === "" ? fallback : value
}

/**
 * List size after each snapshot, oldest first. Checkpoints carry an exact total;
 * deltas move the previous total by what was added and removed.
 */
function sizesOverTime(chronological: CombinedHistoryEntry[], side: Side): number[] {
  const sizes: number[] = []
  let size = 0
  for (const entry of chronological) {
    const counts = entry[side]
    size = counts.totalCount ?? size + counts.addedCount - counts.removedCount
    sizes.push(size)
  }
  return sizes
}

/** Per-side look of the line: the followers line is the main one, so it is a little heavier. */
const SERIES_STYLE: Record<Side, { label: string, token: [string, string], area: number, width: number, dot: number }> = {
  followers: { label: "dashboard.details.chart.followers", token: ["--flow", "#0f8a6c"], area: 0.12, width: 2.5, dot: 6 },
  following: { label: "dashboard.details.chart.following", token: ["--wave", "#2f6fde"], area: 0.08, width: 2, dot: 5 },
}

function shownSides(): Side[] {
  if (props.mode === "overview") return ["followers", "following"]
  return [props.mode]
}

function chartOption() {
  const ink = cssToken("--ink", "#1f2d3a")
  const muted = cssToken("--muted", "#5e6e7a")
  const gridLine = cssToken("--line", "#dbe6e2")

  const chronological = props.timeline.slice().sort((a, b) => a.timestamp - b.timestamp)
  const labels = chronological.map(entry => new Date(entry.timestamp).toLocaleDateString())

  const series: LineSeriesOption[] = shownSides().map((side) => {
    const look = SERIES_STYLE[side]
    return {
      type: "line",
      name: t(look.label),
      data: sizesOverTime(chronological, side),
      smooth: true,
      symbolSize: look.dot,
      lineStyle: { width: look.width },
      areaStyle: { opacity: look.area },
      itemStyle: { color: cssToken(...look.token) },
    }
  })

  return {
    textStyle: { fontFamily: "inherit", color: muted },
    tooltip: { trigger: "axis" },
    // Pinned to the top: since ECharts 6 the legend defaults to the bottom edge,
    // where it overlaps the date labels.
    legend: { top: 0, left: 0, icon: "roundRect", data: series.map(entry => entry.name), textStyle: { color: ink } },
    grid: { top: 40, right: 16, bottom: 28, left: 44 },
    xAxis: { type: "category", data: labels, axisTick: { show: false }, axisLine: { lineStyle: { color: gridLine } } },
    yAxis: { type: "value", scale: true, splitLine: { lineStyle: { color: gridLine } } },
    series,
  }
}

function draw(): void {
  const el = host.value
  if (el === null) return
  if (chart === null) {
    chart = echarts.init(el)
    window.addEventListener("resize", fitToHost)
  }
  chart.setOption(chartOption(), true)
}

// Token values are only read while drawing, so a light/dark switch needs a fresh draw.
const darkQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null

watch(() => [props.timeline, props.mode], draw, { deep: true })

onMounted(() => {
  draw()
  darkQuery?.addEventListener("change", draw)
})

onBeforeUnmount(() => {
  darkQuery?.removeEventListener("change", draw)
  window.removeEventListener("resize", fitToHost)
  if (chart !== null) {
    chart.dispose()
    chart = null
  }
})
</script>

<template>
  <div ref="host" style="width: 100%; height: 320px"></div>
</template>
