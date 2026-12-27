import type { NodeChange } from '@xyflow/react';
import { expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
}));

import type { Id } from '@/data/convex/data-model';
import type { ChainNode } from '../canvas/SystemNode';
import { useAuthoringMenus } from './use-authoring-menus';
import { useChainFocusMenus } from './use-chain-focus-menus';

const SITE = { kind: 'site', siteId: 49, signatureId: 'GAS-001' } as const;
const CONNECTION = 'connection-1' as Id<'mapConnections'>;
const AT = { clientX: 1, clientY: 2 };

test('the map shows one card or menu at a time, whichever way the next one opens', () => {
  const deselectNodes = vi.fn();
  const applyNodesChange = vi.fn();
  const render = (canEdit = true) =>
    rt.render(() => {
      const menus = useAuthoringMenus(canEdit, deselectNodes);
      const focus = useChainFocusMenus(
        true, menus, 'map-1', {} as never, { current: 0 }, vi.fn(), applyNodesChange,
      );
      return { menus, focus };
    });
  const select = (selected: boolean): NodeChange<ChainNode>[] => [{ id: '5', type: 'select', selected }];

  // Opening a site clears the selected system; closing one leaves it alone.
  render().menus.setPanelTarget(SITE);
  expect(render().menus.panelTarget).toEqual(SITE);
  expect(deselectNodes).toHaveBeenCalledTimes(1);
  render().menus.setPanelTarget(null);
  expect(deselectNodes).toHaveBeenCalledTimes(1);

  // Selecting a system closes the site; losing a selection does not.
  render().menus.setPanelTarget(SITE);
  render().focus.onNodesChange(select(false));
  expect(render().menus.panelTarget).toEqual(SITE);
  render().focus.onNodesChange(select(true));
  expect(render().menus.panelTarget).toBeNull();
  expect(applyNodesChange).toHaveBeenCalledTimes(2);

  // A right-click menu closes the site and the preview.
  render().menus.setPanelTarget(SITE);
  deselectNodes.mockClear();
  render().menus.openNodeMenu({ systemId: 5, ...AT });
  expect(render().menus).toMatchObject({ panelTarget: null, nodeMenu: { systemId: 5 }, edgeMenu: null });
  expect(deselectNodes).toHaveBeenCalledTimes(1);
  render().menus.openEdgeMenu({ connectionId: CONNECTION, ...AT });
  expect(render().menus).toMatchObject({ panelTarget: null, nodeMenu: null, edgeMenu: { connectionId: CONNECTION } });

  render().menus.setEditingConnectionId(CONNECTION);
  expect(render().menus.panelTarget).toEqual({ kind: 'connection', connectionId: CONNECTION, signatureId: null });
  expect(deselectNodes).toHaveBeenCalledTimes(3);

  // Losing edit access closes the editor and any menu, but not a site card.
  render(false);
  expect(render(false).menus.panelTarget).toBeNull();
  render(true).menus.openNodeMenu({ systemId: 5, ...AT });
  render(true).menus.setPanelTarget(SITE);
  render(false);
  expect(render(false).menus).toMatchObject({ panelTarget: SITE, nodeMenu: null });
});
