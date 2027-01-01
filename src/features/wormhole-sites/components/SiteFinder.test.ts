import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { siteDetail } from '../__tests__/site-fixtures';
import { SiteFinder, type FinderProps } from './SiteFinder';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const field = vi.hoisted(() => ({
  input: { value: '', select: vi.fn() },
  press: (_event: { key: string }) => {},
  effects: [] as Parameters<typeof rt.react.useEffect>[],
}));

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: rt.react.useRef,
  useEffectEvent: rt.react.useEffectEvent,
  // Attach the browser's input before flushing the mount effects.
  useEffect: (...args: Parameters<typeof rt.react.useEffect>) => { field.effects.push(args); },
}));
vi.mock('@/components/ui/input', () => ({
  Input: ({ ref, onKeyDown }: {
    ref: { current: typeof field.input };
    onKeyDown: typeof field.press;
  }) => {
    ref.current = field.input;
    field.press = onKeyDown;
    return null;
  },
}));
vi.mock('@/components/ui/chip-toggle', () => ({ ChipToggleGroup: () => null, ToggleRow: () => null }));
vi.mock('./IconKey', () => ({ IconKey: () => null }));

const change = vi.fn();
const reveal = vi.fn();
const solar = siteDetail({ id: 21, name: 'Solar Cell' });
const other = siteDetail({ id: 51 });

function show(query: string, resultQuery = query, results = [solar]) {
  const props: FinderProps = {
    filters: { query, classes: [], types: [], sort: 'class' },
    resultQuery, change, reveal, results, candidates: results,
    recent: [], table: true, reset: vi.fn(), paste: vi.fn(),
  };
  rt.render(() => renderToStaticMarkup(createElement(SiteFinder, props)));
  for (const args of field.effects.splice(0)) rt.react.useEffect(...args);
}

beforeEach(() => {
  field.input.value = '';
  vi.stubGlobal('document', new EventTarget());
});

afterEach(() => {
  rt.unmount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test('hydration adopts an early search once, before the deferred results arrive', () => {
  field.input.value = 'Solar';
  show('');
  expect(change).toHaveBeenCalledExactlyOnceWith({ query: 'Solar' });
  show('Solar', '');
  show('Solar');
  expect(change).toHaveBeenCalledOnce();
  expect(reveal).not.toHaveBeenCalled();
});

test('a blank input or an existing filter needs no hydration update', () => {
  show('');
  rt.unmount();
  field.input.value = 'old';
  show('Solar');
  expect(change).not.toHaveBeenCalled();
});

test('Enter opens a single current result and ignores ambiguous or empty searches', () => {
  show('Solar');
  field.press({ key: 'ArrowDown' });
  show('', '', [solar, other]);
  field.press({ key: 'Enter' });
  show('missing', 'missing', []);
  field.press({ key: 'Enter' });
  expect(reveal).not.toHaveBeenCalled();
  show('Solar');
  field.press({ key: 'Enter' });
  expect(reveal).toHaveBeenCalledExactlyOnceWith(21);
});

test('Enter waits through stale scanner results and reveals the submitted match once', () => {
  show('Solar', 'old', [other]);
  field.press({ key: 'Enter' });
  show('Solar', 'Sol', [other]);
  expect(reveal).not.toHaveBeenCalled();
  show('Solar');
  show('Solar');
  expect(reveal).toHaveBeenCalledExactlyOnceWith(21);
});

test('a changed query or multiple matches cancels a deferred submission', () => {
  show('Solar', 'old', [other]);
  field.press({ key: 'Enter' });
  show('Cell', 'Solar');
  show('Solar');
  show('S', 'Solar');
  field.press({ key: 'Enter' });
  show('S', 'S', [solar, other]);
  show('S');
  expect(reveal).not.toHaveBeenCalled();
});
