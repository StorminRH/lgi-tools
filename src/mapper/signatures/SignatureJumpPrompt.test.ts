import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Id } from '@/data/convex/data-model';
import type { JumpResolutionModel } from './jump-resolution';
import { SignatureJumpPrompt } from './SignatureJumpPrompt';

const buttonProps = vi.hoisted(() => vi.fn());

vi.mock('@/components/ui/button', async () => {
  const { createElement: element } = await import('react');
  return {
    Button: (props: Record<string, unknown>) => {
      buttonProps(props);
      return element('button', props, props['children'] as never);
    },
  };
});

const RESOLUTION: JumpResolutionModel = {
  dismissalKey: 'c1',
  connectionId: 'c1' as Id<'mapConnections'>,
  destination: { label: 'J123456 - C4', tone: 'text-wh-c4' },
  candidates: [
    {
      connectionId: 'c1' as Id<'mapConnections'>,
      signatureId: 'ABC-123',
      wormholeTypeCode: 'K162',
      isCurrent: true,
    },
    {
      connectionId: 'stub-2' as Id<'mapConnections'>,
      signatureId: 'DEF-456',
      wormholeTypeCode: null,
      isCurrent: false,
    },
  ],
};

beforeEach(() => buttonProps.mockClear());

it('closes the unanswered jump without selecting either signature', () => {
  const onPick = vi.fn();
  const onDismiss = vi.fn();
  const connectionId = 'awaiting' as Id<'mapConnections'>;
  renderToStaticMarkup(createElement(SignatureJumpPrompt, {
    resolution: { ...RESOLUTION, connectionId, dismissalKey: 'awaiting:10' },
    onPick,
    onDismiss,
  }));
  const close = buttonProps.mock.calls.find(
    ([props]) => props['aria-label'] === 'Close wormhole prompt',
  );
  expect(close).toBeDefined();
  close?.[0].onClick();
  expect(onDismiss).toHaveBeenCalledExactlyOnceWith('awaiting:10');
  expect(onPick).not.toHaveBeenCalled();
});

it('shows ordered matcher survivors and dispatches the exact picked button', () => {
  const onPick = vi.fn();
  const markup = renderToStaticMarkup(
    createElement(SignatureJumpPrompt, {
      resolution: RESOLUTION,
      onPick,
      onDismiss: vi.fn(),
    }),
  );

  expect(markup).toContain('data-signature-jump-prompt');
  expect(markup).toContain(
    'role="group" aria-label="Choose the wormhole you took"',
  );
  expect(markup).toContain('data-identity-readout');
  expect(markup).toContain('J123456 - C4');
  expect(markup).toContain('J123456 - C4</span>. Which wormhole did you take?');
  expect(markup.indexOf('ABC-123 · K162')).toBeLessThan(
    markup.indexOf('DEF-456 · Unidentified'),
  );
  expect(markup).not.toContain('Confirm');
  expect(markup).not.toContain('Dismiss');

  const alternative = buttonProps.mock.calls
    .map(([props]) => props as Record<string, unknown>)
    .find(
      (props) =>
        props['data-signature-jump-candidate'] === 'stub-2',
    );
  expect(alternative).toBeDefined();
  (alternative?.['onClick'] as () => void)();
  expect(onPick).toHaveBeenCalledWith(RESOLUTION.candidates[1]);
});
