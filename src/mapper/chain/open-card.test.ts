import { expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
}));

import type { Id } from '@/data/convex/data-model';
import { useAuthoringMenus } from './use-authoring-menus';

const SITE = { kind: 'site', siteId: 49, signatureId: 'GAS-001' } as const;
const CONNECTION = 'connection-1' as Id<'mapConnections'>;
const AT = { clientX: 1, clientY: 2 };

test('the map shows one card or menu at a time, whichever way the next one opens', () => {
  const deselectNodes = vi.fn();
  const render = (canEdit = true) => rt.render(() => useAuthoringMenus(canEdit, deselectNodes));

  // Opening a site clears the selected system; closing one leaves it alone.
  render().setPanelTarget(SITE);
  expect(render().panelTarget).toEqual(SITE);
  expect(deselectNodes).toHaveBeenCalledTimes(1);
  render().setPanelTarget(null);
  expect(deselectNodes).toHaveBeenCalledTimes(1);

  // A preview opening closes the site and keeps the system it belongs to selected.
  render().setPanelTarget(SITE);
  deselectNodes.mockClear();
  render().closePanel();
  expect(render().panelTarget).toBeNull();
  expect(deselectNodes).not.toHaveBeenCalled();

  // A right-click menu closes the site and the preview.
  render().setPanelTarget(SITE);
  deselectNodes.mockClear();
  render().openNodeMenu({ systemId: 5, ...AT });
  expect(render()).toMatchObject({ panelTarget: null, nodeMenu: { systemId: 5 }, edgeMenu: null });
  expect(deselectNodes).toHaveBeenCalledTimes(1);
  render().openEdgeMenu({ connectionId: CONNECTION, ...AT });
  expect(render()).toMatchObject({ panelTarget: null, nodeMenu: null, edgeMenu: { connectionId: CONNECTION } });

  render().setEditingConnectionId(CONNECTION);
  expect(render().panelTarget).toEqual({ kind: 'connection', connectionId: CONNECTION, signatureId: null });
  expect(deselectNodes).toHaveBeenCalledTimes(3);

  // Losing edit access closes the editor and any menu, but not a site card.
  render(false);
  expect(render(false).panelTarget).toBeNull();
  render(true).openNodeMenu({ systemId: 5, ...AT });
  render(true).setPanelTarget(SITE);
  render(false);
  expect(render(false)).toMatchObject({ panelTarget: SITE, nodeMenu: null });
});
