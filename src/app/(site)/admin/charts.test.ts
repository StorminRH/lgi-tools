import { isValidElement, type ComponentProps } from 'react';
import { expect, test } from 'vitest';
import type { AnnotatedDailyChartProps } from '@/components/ui/annotated-daily-chart';
import type { Measured } from '@/components/ui/measured';
import { AdminDailyChart } from './charts';

test('the daily chart labels the last count without repeating the period change', () => {
  function label(endValue?: number) {
    const chart = AdminDailyChart({
      points: [{ x: 0, y: 1200 }],
      labels: ['2026-07-06'],
      average: [1200],
      weekend: [false],
      eventMarkers: [],
      referenceLine: null,
      unit: 'count',
      endValue,
    });
    const { children }: ComponentProps<typeof Measured> = chart.props;
    const plot = children(640);
    if (!isValidElement<AnnotatedDailyChartProps>(plot)) throw new Error('Expected a chart');
    return plot.props.endLabel;
  }

  expect(label(1200)).toEqual({ valueText: '1,200', deltaText: null, deltaHex: null });
  expect(label(0)?.valueText).toBe('0');
  expect(label()).toBeUndefined();
});
