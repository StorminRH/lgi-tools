import { isValidElement, type ReactElement } from 'react';
import { expect, test, vi } from 'vitest';
import * as Combobox from '@/components/ui/combobox';
import { searchCharactersEndpoint } from '@/data/maps/api-contract';

const h = vi.hoisted(() => ({ apiFetch: vi.fn() }));
// The control runs on a minimal hook store so the combobox handlers can be
// driven directly: each render re-reads the state its last handlers wrote.
const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
  useId: () => 'character-search',
}));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { CharacterSearchControl } from './CharacterSearchControl';

type Props = Record<string, unknown> & { children?: unknown };
type Handler = (...args: never[]) => unknown;

function* elements(node: unknown): Generator<ReactElement<Props>> {
  if (Array.isArray(node)) {
    for (const child of node) yield* elements(child);
    return;
  }
  if (!isValidElement<Props>(node)) return;
  yield node;
  yield* elements(node.props.children);
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join('');
  return isValidElement<Props>(node) ? textOf(node.props.children) : '';
}

const PILOT = { characterId: 90000001, name: 'Pilot One', portraitUrl: 'https://images.evetech.net/characters/90000001/portrait' };

/** The control mounted fresh. Typing and open changes go through the handlers it last rendered, then render again as React would. */
function mountControl(onSelect: (principal: unknown) => void) {
  rt.unmount();
  h.apiFetch.mockReset();
  const render = () =>
    [...elements(rt.render(CharacterSearchControl, { selectedPrincipals: [], onSelect }))];
  const root = () => render().find((node) => node.type === Combobox.Root)!.props;
  const change = (text: string, inputType: string) => {
    const event = Object.assign(new Event('input'), { inputType });
    (root().onValueChange as Handler)(...([text, { reason: 'input-change', event }] as never[]));
    render();
  };
  const type = (text: string) => change(text, 'insertText');
  const paste = (text: string) => change(text, 'insertFromPaste');
  const openChange = (open: boolean, reason: string) => {
    (root().onOpenChange as Handler)(...([open, { reason }] as never[]));
    render();
  };
  const busy = () => textOf(render().find((node) => node.type === Combobox.Field)!.props.trailing);
  const hint = () => textOf(render().find((node) => node.type === 'span' && node.props.id === 'character-search'));
  return { render, root, type, paste, openChange, busy, hint };
}

test('a picked character is handed back, and the field clears without searching for it', async () => {
  vi.useFakeTimers();
  const onSelect = vi.fn();
  const { render, root, type } = mountControl(onSelect);
  h.apiFetch.mockResolvedValue({ ok: true, data: { mode: 'typeahead', results: [PILOT] } });
  // What Base UI does on a press: the item's own click handler, then the commit
  // that fills the input with the item's string value, then the close.
  const press = (name: string) => {
    const props = root();
    const item = render().find((node) => node.type === Combobox.Item && textOf(node) === name)!.props;
    (item.onClick as Handler | undefined)?.();
    const toString = props.itemToStringValue as ((value: unknown) => string) | undefined;
    const filled = toString ? toString(item.value) : String(item.value);
    (props.onValueChange as Handler)(...([filled, { reason: 'item-press' }] as never[]));
    (props.onOpenChange as Handler)(...([false, { reason: 'item-press' }] as never[]));
  };

  type('Pilot');
  await vi.advanceTimersByTimeAsync(300);
  expect(h.apiFetch).toHaveBeenCalledExactlyOnceWith(searchCharactersEndpoint, expect.objectContaining({ body: { search: 'Pilot' } }));
  expect(root()).toMatchObject({ value: 'Pilot', open: true });

  press('Pilot One');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith({
    ownerType: 'character',
    ownerId: PILOT.characterId,
    name: PILOT.name,
    imageUrl: PILOT.portraitUrl,
  });
  expect(root()).toMatchObject({ value: '', open: false });
  await vi.advanceTimersByTimeAsync(300);
  expect(h.apiFetch).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

test('results stay through an edit that leaves the search unchanged, and a new search shows only its own answer', async () => {
  vi.useFakeTimers();
  const { root, type, openChange, busy, hint } = mountControl(vi.fn());
  expect(hint()).toBe('');
  type('Pi');
  expect(hint()).toBe('Type at least 3 letters.');
  h.apiFetch.mockResolvedValueOnce({ ok: true, data: { mode: 'typeahead', results: [PILOT] } });
  type('Pilot');
  await vi.advanceTimersByTimeAsync(300);
  expect(root()).toMatchObject({ value: 'Pilot', open: true });

  // A trailing space trims to the same search: the results stay, and nothing is sent again.
  type('Pilot ');
  expect(root()).toMatchObject({ value: 'Pilot ', open: true });
  await vi.advanceTimersByTimeAsync(300);
  expect(root()).toMatchObject({ value: 'Pilot ', open: true });
  expect(h.apiFetch).toHaveBeenCalledOnce();

  // A new search hides the old results and is busy from the keystroke until its answer lands.
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'network', aborted: false, cause: new Error('offline') });
  type('Pilot O');
  expect(root()).toMatchObject({ open: false });
  expect(busy()).toBe('Searching…');
  await vi.advanceTimersByTimeAsync(300);
  expect(h.apiFetch).toHaveBeenLastCalledWith(searchCharactersEndpoint, expect.objectContaining({ body: { search: 'Pilot O' } }));
  expect(busy()).toBe('');
  expect(hint()).toBe('Character search is temporarily unavailable.');

  // Escape closes the list for this search; the field asking to open again reopens it.
  h.apiFetch.mockResolvedValueOnce({ ok: true, data: { mode: 'exact', results: [PILOT] } });
  type('Pilot One');
  await vi.advanceTimersByTimeAsync(300);
  expect(root()).toMatchObject({ open: true });
  expect(hint()).toBe('Enter the full character name.');
  openChange(false, 'escape-key');
  expect(root()).toMatchObject({ open: false });
  openChange(true, 'input-change');
  expect(root()).toMatchObject({ open: true });
  expect(h.apiFetch).toHaveBeenCalledTimes(3);
  vi.useRealTimers();
});

test('a pasted name starts immediately and backspacing to a recent match skips a second POST', async () => {
  vi.useFakeTimers();
  const { type, paste, busy, root } = mountControl(vi.fn());
  h.apiFetch.mockResolvedValue({ ok: true, data: { mode: 'typeahead', results: [PILOT] } });
  paste('Pilot');
  await vi.advanceTimersByTimeAsync(0);
  expect(root()).toMatchObject({ open: true });
  type('Pilot O');
  await vi.advanceTimersByTimeAsync(299);
  expect(h.apiFetch).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(h.apiFetch).toHaveBeenCalledTimes(2);
  type('Pilot');
  await vi.advanceTimersByTimeAsync(0);
  expect(busy()).toBe('');
  expect(root()).toMatchObject({ open: true });
  await vi.advanceTimersByTimeAsync(300);
  expect(h.apiFetch).toHaveBeenCalledTimes(2);

  // Pasting over a selected name searches at once, even when a single character differs.
  paste('Pilot 01');
  await vi.advanceTimersByTimeAsync(0);
  paste('Pilot 02');
  await vi.advanceTimersByTimeAsync(0);
  expect(h.apiFetch).toHaveBeenCalledTimes(4);
  expect(h.apiFetch).toHaveBeenLastCalledWith(searchCharactersEndpoint, expect.objectContaining({ body: { search: 'Pilot 02' } }));
  vi.useRealTimers();
});

test('recent misses are reusable for the same query, failures and expired answers are retried', async () => {
  vi.useFakeTimers();
  const { paste, hint } = mountControl(vi.fn());
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'http', status: 503 })
    .mockResolvedValue({ ok: true, data: { mode: 'exact', results: [] } });
  for (const name of ['Pilot', 'Pilot X', 'Pilot', 'Pilot X']) {
    paste(name);
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(h.apiFetch).toHaveBeenCalledTimes(3);
  expect(hint()).toBe('Enter the full character name.');
  await vi.advanceTimersByTimeAsync(15_000);
  paste('Pilot');
  await vi.advanceTimersByTimeAsync(0);
  expect(h.apiFetch).toHaveBeenCalledTimes(4);
  vi.useRealTimers();
});
