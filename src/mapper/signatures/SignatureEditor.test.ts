import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Id } from '@/data/convex/data-model';
import { blankDoor } from '@/data/maps/connection-hallway';
import { connectionEditorFixture } from '../chain/__tests__/connection-editor-fixture';
import type { ConnectionEditorDetail } from '../chain/connection-detail';
import { editorLeader } from './editor-leader';
import { measureEditorLeader } from './ScannerAnchoredPanel';
import { SignatureEditor } from './SignatureEditor';

vi.mock('../authoring/use-wormhole-editor-data', () => ({
  useWormholeEditorData: () => ({
    codex: null,
    codes: ['B274'],
    preferredCodes: ['B274'],
    entry: null,
  }),
}));

vi.mock('@/components/ui/select', () => ({
  Select: (props: { ariaLabel: string }) =>
    createElement('div', { 'data-select': props.ariaLabel }),
}));

vi.mock('@/components/ui/terminal-search', () => ({
  TerminalSearch: () => createElement('div', { 'data-terminal-search': '' }),
}));

const CONNECTION: ConnectionEditorDetail = connectionEditorFixture({
  connectionId: 'connection-1' as Id<'mapConnections'>,
  fromSystemId: 31_000_001,
  toSystemId: null,
  from: { ...blankDoor(), signatureId: 'ABC-123', signalPct: 100 },
  firstSeenAt: 1,
});

const SETTERS = {
  setWormholeType: vi.fn(),
  setShipSize: vi.fn(),
  setMassState: vi.fn(),
  setLifeStage: vi.fn(),
  setLeadsTo: vi.fn(),
  setDestination: vi.fn(),
  linkToOrigin: vi.fn(),
};

function render(overrides: Partial<Parameters<typeof SignatureEditor>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(SignatureEditor, {
      connection: CONNECTION,
      setters: SETTERS,
      now: 1_000,
      mode: 'edit',
      destination: null,
      onDelete: vi.fn(),
      onRestore: vi.fn(),
      onClose: vi.fn(),
      ...overrides,
    }),
  );
}

it('parks one titled scanner-anchored window', () => {
  const markup = render();
  expect(markup).toContain('data-map-window="signature-editor"');
  expect(markup).toContain('data-map-window-placement="scanner-anchored"');
  expect(markup).toMatch(/<h2[^>]*>Wormhole</);
  expect(markup).toContain('data-map-connection-fields');
  expect(markup).not.toContain('--map-window-transform');
});

function drawnLeader(
  input: Parameters<typeof editorLeader>[0],
): NonNullable<ReturnType<typeof editorLeader>> {
  const leader = editorLeader(input);
  if (leader === null) throw new Error('expected editorLeader to draw a leader');
  return leader;
}

it('editorLeader brackets, clamps, clips, and measureEditorLeader delegates when boxes exist', () => {
  const origin = { left: 0, top: 0 };
  const panel = { left: 200, right: 480, top: 40, bottom: 400 };

  const leader = drawnLeader({
    row: { left: 10, right: 180, top: 100, bottom: 128 },
    panel,
    origin,
  });
  expect(leader).not.toBeNull();
  expect(leader.bracket).toEqual({ x: 183, top: 100, bottom: 128 });
  // Too little room to turn: a straight run at the row's height.
  expect(leader.path).toBe('M 183 114 L 200 114');
  expect(leader.end).toEqual({ x: 200, y: 114 });
  const narrowLow = drawnLeader({
    row: { left: 10, right: 180, top: 900, bottom: 928 },
    panel,
    origin,
  });
  expect(narrowLow.end).toEqual({ x: 200, y: 382 });

  const wide = { left: 280, right: 560, top: 40, bottom: 400 };
  const callout = drawnLeader({
    row: { left: 10, right: 180, top: 100, bottom: 128 },
    panel: wide,
    origin,
  });
  expect(callout.end).toEqual({ x: 280, y: 74 });
  expect(callout.path.startsWith('M 183 114 L ')).toBe(true);
  expect(callout.path).toContain(' Q ');

  // A site card opens from its middle, so the callout lands there.
  const middle = drawnLeader({
    row: { left: 10, right: 180, top: 100, bottom: 128 },
    panel: wide,
    origin,
    attach: 'middle',
  });
  expect(middle.end).toEqual({ x: 280, y: 220 });

  const high = drawnLeader({
    row: { left: 10, right: 180, top: 0, bottom: 8 },
    panel: wide,
    origin,
  });
  expect(high.end.y).toBe(58);
  const low = drawnLeader({
    row: { left: 10, right: 180, top: 900, bottom: 928 },
    panel: wide,
    origin,
  });
  expect(low.end.y).toBe(382);

  const offset = drawnLeader({
    row: { left: 10, right: 180, top: 100, bottom: 128 },
    panel,
    origin: { left: 20, top: 30 },
  });
  expect(offset.bracket).toEqual({ x: 163, top: 70, bottom: 98 });
  expect(offset.end.x).toBe(180);

  expect(
    editorLeader({
      row: { left: 10, right: 180, top: 100, bottom: 100 },
      panel,
      origin,
    }),
  ).toBeNull();
  expect(
    editorLeader({
      row: { left: 10, right: 180, top: 100, bottom: 128 },
      panel: { left: 200, right: 480, top: 40, bottom: 40 },
      origin,
    }),
  ).toBeNull();
  expect(
    editorLeader({
      row: { left: 10, right: 180, top: 100, bottom: 128 },
      panel: { left: 20, right: 190, top: 40, bottom: 400 },
      origin,
    }),
  ).toBeNull();

  const squeezed = drawnLeader({
    row: { left: 10, right: 180, top: 100, bottom: 102 },
    panel,
    origin,
  });
  expect(squeezed.bracket.bottom).toBe(110);

  const clip = { left: 0, right: 200, top: 80, bottom: 200 };
  const clipped = drawnLeader({
    row: { left: 10, right: 180, top: 60, bottom: 120 },
    panel,
    origin,
    clip,
  });
  expect(clipped.bracket).toEqual({ x: 183, top: 80, bottom: 120 });
  expect(
    editorLeader({
      row: { left: 10, right: 180, top: 0, bottom: 40 },
      panel,
      origin,
      clip,
    }),
  ).toBeNull();

  expect(measureEditorLeader(null, null, null)).toBeNull();
  const box = (rect: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  }) => ({
    getBoundingClientRect: () => rect as DOMRect,
  });
  const layer = box({ left: 0, right: 800, top: 0, bottom: 600 });
  const panelEl = box({ left: 200, right: 480, top: 40, bottom: 400 });
  const row = {
    ...box({ left: 10, right: 180, top: 100, bottom: 128 }),
    closest: () => null,
  };
  expect(measureEditorLeader(layer, panelEl, row)?.bracket).toEqual({
    x: 183,
    top: 100,
    bottom: 128,
  });
  const selectors: string[] = [];
  const clippedRow = {
    ...box({ left: 10, right: 180, top: 60, bottom: 120 }),
    closest: (selector: string) => {
      selectors.push(selector);
      return box({ left: 0, right: 200, top: 80, bottom: 200 });
    },
  };
  expect(measureEditorLeader(layer, panelEl, clippedRow)?.bracket).toEqual({
    x: 183,
    top: 80,
    bottom: 120,
  });
  expect(selectors).toEqual(['[data-scanner-scroll]']);
});
