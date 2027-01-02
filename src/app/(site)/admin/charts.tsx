'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';
import { Measured } from '@/components/ui/measured';
import type { DailyChartSeries } from '@/components/ui/chart/daily-chart-geometry';
import type { ChartTone } from '@/components/ui/tones';
import type { BarDatum } from '@/components/ui/bar-chart';
import { formatQuantity } from '@/lib/format/number';

function ChartSkeleton() {
  return <Skeleton label="Loading chart" className="h-32 w-full rounded-card" />;
}

const loadTrendChart = () => import('@/components/ui/trend-chart').then((m) => m.TrendChart);
const TrendChart = dynamic(
  loadTrendChart,
  { ssr: false, loading: ChartSkeleton },
);

const loadBarChart = () => import('@/components/ui/bar-chart').then((m) => m.BarChart);
const BarChart = dynamic(
  loadBarChart,
  { ssr: false, loading: ChartSkeleton },
);

const loadAnnotatedDailyChart = () => import('@/components/ui/annotated-daily-chart').then((m) => m.AnnotatedDailyChart);
const AnnotatedDailyChart = dynamic(
  loadAnnotatedDailyChart,
  { ssr: false, loading: ChartSkeleton },
);

function formatterFor(unit: 'percent' | 'count' | 'position'): (y: number) => string {
  if (unit === 'percent') return (y) => `${y}%`;
  if (unit === 'position') return (y) => y.toFixed(1);
  // Not rounded: axis ticks and averages can fall between whole counts.
  return (y) => y.toLocaleString('en-US');
}

export function AdminDailyChart({
  points,
  average,
  labels,
  weekend,
  referenceLine,
  eventMarkers,
  endValue,
  ariaLabel,
}: DailyChartSeries & {
  endValue?: number;
  ariaLabel?: string;
}) {
  const formatY = formatterFor('count');
  const endLabel = endValue === undefined
    ? undefined
    : { valueText: formatY(endValue), deltaText: null, deltaHex: null };
  return (
    <Measured height={220} preload={loadAnnotatedDailyChart}>
      {(measuredWidth) => (
        <AnnotatedDailyChart
          points={points}
          average={average}
          labels={labels}
          weekend={weekend}
          referenceLine={referenceLine}
          eventMarkers={eventMarkers}
          endLabel={endLabel}
          tone="blue"
          width={measuredWidth}
          formatY={formatY}
          formatTick={(s) => s.slice(5)}
          ariaLabel={ariaLabel}
        />
      )}
    </Measured>
  );
}

export function AdminTrendChart({
  points,
  labels,
  unit,
  tone = 'blue',
  height,
  ariaLabel,
}: {
  points: { x: number; y: number }[];
  labels: string[];
  unit: 'percent' | 'count' | 'position';
  tone?: ChartTone;
  height?: number;
  ariaLabel?: string;
}) {
  return (
    <Measured height={height ?? 200} preload={loadTrendChart}>
      {(measuredWidth) => (
        <TrendChart
          data={points}
          labels={labels}
          tone={tone}
          width={measuredWidth}
          height={height}
          formatY={formatterFor(unit)}
          formatTick={(s) => s.slice(5)}
          ariaLabel={ariaLabel}
        />
      )}
    </Measured>
  );
}

export function AdminBarChart({
  data,
  ariaLabel,
}: {
  data: BarDatum[];
  ariaLabel?: string;
}) {
  return (
    <Measured height={150} preload={loadBarChart}>
      {(measuredWidth) => (
        <BarChart
          data={data}
          tone="blue"
          width={measuredWidth}
          formatValue={formatQuantity}
          ariaLabel={ariaLabel}
        />
      )}
    </Measured>
  );
}
