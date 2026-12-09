/**
 * Shared charts & progress indicators (hand-written SVG / CSS, no libraries).
 * Import components individually, e.g.
 *   import { DonutChart } from '../../shared/charts';
 * See `src/app/shared/docs/charts.md` for every API.
 */
export * from './core/chart-types';
export { returnHeatScale } from './heat-tiles/heat-tiles';

export { DonutChart } from './donut-chart/donut-chart';
export { ProgressRing } from './progress-ring/progress-ring';
export { ProgressBar } from './progress-bar/progress-bar';
export { SegmentedProgress } from './segmented-progress/segmented-progress';
export { LineChart, type AxisTick, type LineSeries, type ReferenceLine } from './line-chart/line-chart';
export { Sparkline } from './sparkline/sparkline';
export { BarChart, type BarDatum, type BarSegment } from './bar-chart/bar-chart';
export { WaterfallChart, type WaterfallStep } from './waterfall-chart/waterfall-chart';
export { Gauge, type GaugeBand } from './gauge/gauge';
export { StackedBar } from './stacked-bar/stacked-bar';
export { Legend, type LegendItem, type LegendMarker } from './legend/legend';
export { BarList, type BarListItem } from './bar-list/bar-list';
export { Heatmap, type HeatmapCell } from './heatmap/heatmap';
export { HeatTiles, type HeatTile, type HeatTileColors } from './heat-tiles/heat-tiles';
export { DotTimeline, type TimelineItem, type TimelineState } from './dot-timeline/dot-timeline';
export { Funnel, type FunnelStep } from './funnel/funnel';
