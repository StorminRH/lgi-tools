import { expect, test } from 'vitest';
import { isToolActive, TOOLS, visibleNavTools } from './registry';
import { toolsSearchSource } from './search';

test('navigation links match their sections while jobs and structures remain searchable', async () => {
  expect(visibleNavTools().map(({ label, href }) => [label, href])).toEqual([
    ['Wormhole Sites', '/sites'],
    ['Industry Planner', '/industry'],
    ['Atlas', '/atlas'],
  ]);

  const sites = TOOLS.find((tool) => tool.href === '/sites')!;
  expect(isToolActive(sites, '/sites')).toBe(true);
  expect(isToolActive(sites, '/sites/30002')).toBe(true);
  expect(isToolActive(sites, '/sites/')).toBe(true);
  expect(isToolActive(sites, '/sitesx')).toBe(false);
  expect(isToolActive(sites, '/industry')).toBe(false);
  expect(isToolActive(sites, null)).toBe(false);
  expect(isToolActive({ label: 'X', abbr: 'X', href: '/x' }, '/x')).toBe(false);
  const industry = TOOLS.find((tool) => tool.href === '/industry')!;
  expect(isToolActive(industry, '/industry/jobs')).toBe(true);
  expect(isToolActive(industry, '/sites')).toBe(false);

  const context = { session: null, isAdmin: false, recents: [] };
  expect(await toolsSearchSource.search('Industry Jobs', context)).toContainEqual(
    expect.objectContaining({ href: '/industry/jobs', disabled: false }),
  );
  expect(await toolsSearchSource.search('Structures', context)).toContainEqual(
    expect.objectContaining({ href: '/industry?panel=structures', disabled: false }),
  );
});
