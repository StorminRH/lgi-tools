import type { DateRange } from '@/data/telemetry/types';
import { getSearchTrendShared } from '../shared-reads';
import { searchSpan, splitSearchPeriods } from './search-view';

// Performance and the term cards share one daily read covering both periods.
export async function readSearchPeriods(range: DateRange, previous: DateRange | null) {
  return splitSearchPeriods(await getSearchTrendShared(searchSpan(range, previous)), range, previous);
}
