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
  useWormholeEditorData: (_systemId: number, code: string | null) => ({
    codex: null,
    codes: ['B274'],
    preferredCodes: ['B274'],
    entry: code === 'B274' ? {
      code, farSide: false, totalMass: 2_000_000_000, maxJumpMass: 375_000_000,
      massRegen: 0, lifetimeMinutes: 960, sizeClass: 'L',
    } : null,
  }),
}));

const focus = vi.hoisted(() => ({ returnTo: (): HTMLElement | null => null }));
vi.mock('../windows/use-closing-focus', () => ({
  useClosingFocus: (_card: unknown, _closing: boolean, returnTo: () => HTMLElement | null) => {
    focus.returnTo = returnTo;
  },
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

it('uses the named end of a K162 connection to show the refined range', () => {
  const markup = render({
    connection: {
      ...CONNECTION,
      toSystemId: 31_000_002,
      from: { ...CONNECTION.from, typeCode: 'K162' },
      to: { ...CONNECTION.to, typeCode: 'B274' },
      massState: 'reduced',
      observedMassKg: 400_000_000,
      observedMassAtStateKg: 300_000_000,
      priorMassReports: [{ state: 'stable', atKg: 0 }],
    },
  });
  expect(markup).toContain('500M kg–1B kg remaining');
});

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
  // The card opens from its middle, so the callout lands there from any row.
  for (const [top, bottom] of [[100, 128], [0, 8], [900, 928]] as const) {
    const callout = drawnLeader({ row: { left: 10, right: 180, top, bottom }, panel: wide, origin });
    expect(callout.end).toEqual({ x: 280, y: 220 });
    expect(callout.path).toContain(' Q ');
  }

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

it('gives focus back to the scanner row that opened it, and to no row when a menu did', () => {
  const button = {};
  const row = { querySelector: vi.fn(() => button) };
  const page = { querySelector: vi.fn(() => row) };
  try {
    // From the canvas menu the card still sits beside the hole's row, but that row did not open it.
    render();
    vi.stubGlobal('document', page);
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    expect(focus.returnTo()).toBeNull();
    vi.unstubAllGlobals();

    render({ anchorSignatureId: 'ABC-123' });
    vi.stubGlobal('document', page);
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    expect(focus.returnTo()).toBe(button);
    expect(row.querySelector).toHaveBeenCalledWith(':scope[data-signature-row-open] > button');
  } finally {
    vi.unstubAllGlobals();
  }
});
