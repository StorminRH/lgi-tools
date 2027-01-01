import type { EdgeMouseHandler } from '@xyflow/react';
import type { MouseEvent, ReactElement } from 'react';
import { expect, test, vi } from 'vitest';
import { DEFAULT_MOTION_CONFIG, type MotionConfig } from '../motion/motion-contract';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: <T>(factory: () => T) => factory(),
  useCallback: <T>(callback: T) => callback,
  useRef: <T>(current: T) => ({ current }),
  useLayoutEffect: (effect: () => void) => effect(),
}));

import { ChainSurface } from './ChainSurface';

function interactionPath(id: string, x: number, length: number) {
  return {
    matches: (selector: string) => selector === 'path.react-flow__edge-interaction',
    closest: (selector: string) => selector === '.react-flow__edge.selectable'
      ? { getAttribute: () => id }
      : null,
    getScreenCTM: () => ({ zoom: 2, offset: 100 }),
    getTotalLength: () => length,
    getPointAtLength: (along: number) => ({
      matrixTransform: ({ zoom, offset }: { zoom: number; offset: number }) =>
        ({ x: offset + (x + along) * zoom, y: 50 }),
    }),
  };
}

test('overlapping link menus choose the nearest clipped segment and keep the original on ties', () => {
  const long = { id: '4-7', source: '4', target: '7' };
  const short = { id: '7-5', source: '7', target: '5' };
  const onEdgeContextMenu = vi.fn<EdgeMouseHandler>();
  const scope = ChainSurface({ nodes: [], edges: [long, short], onEdgeContextMenu }) as ReactElement<{
    children: ReactElement<{ children: ReactElement<{ onEdgeContextMenu: EdgeMouseHandler }> }>;
  }>;
  const open = scope.props.children.props.children.props.onEdgeContextMenu;
  const paths = [interactionPath(short.id, 10, 1), interactionPath(long.id, 0, 8)];
  const currentTarget = {
    closest: () => ({ contains: () => true }),
    contains: (path: unknown) => path === paths[0],
    ownerDocument: { elementsFromPoint: () => paths },
  };
  function menuAt(clientX: number, target: unknown = paths[0]) {
    const event = { currentTarget, target, clientX, clientY: 50 } as unknown as MouseEvent;
    open(event, short);
    return onEdgeContextMenu.mock.lastCall?.[1].id;
  }
  expect(menuAt(114)).toBe(long.id);
  expect(menuAt(118)).toBe(short.id);
  expect(menuAt(121)).toBe(short.id);
  expect(menuAt(114, currentTarget)).toBe(short.id);
  paths.pop();
  expect(menuAt(114)).toBe(short.id);
});

function attachScope(motion: MotionConfig | undefined) {
  const scope = ChainSurface({ nodes: [], edges: [], motion }) as ReactElement<{
    readonly ref: (node: unknown) => void;
  }>;
  const setProperty = vi.fn();
  scope.props.ref({ style: { setProperty } });
  return new Map<string, string>(setProperty.mock.calls.map(([name, value]) => [name, value]));
}

test('the motion scope takes every motion property as it attaches, and keeps its stylesheet defaults without a motion config', () => {
  const written = attachScope({ ...DEFAULT_MOTION_CONFIG, tempo: { fast: 120, mid: 480, slow: 900 } });
  expect([...written.keys()].sort()).toEqual([
    '--map-motion-ease',
    '--map-motion-ease-settle',
    '--map-motion-fast',
    '--map-motion-mid',
    '--map-motion-slow',
  ]);
  expect(written.get('--map-motion-fast')).toBe('120ms');
  expect(written.get('--map-motion-mid')).toBe('480ms');
  expect(written.get('--map-motion-slow')).toBe('900ms');
  expect(written.get('--map-motion-ease')).toMatch(/^linear\(/);
  expect(written.get('--map-motion-ease-settle')).toMatch(/^linear\(/);

  expect(attachScope(undefined).size).toBe(0);
});
