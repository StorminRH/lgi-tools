import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { GlobalSearch } from './GlobalSearch';

const search = vi.hoisted(() => ({
  prefetch: vi.fn(),
  highlight: vi.fn<(key: string | undefined) => void>(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ prefetch: search.prefetch }) }));
vi.mock('@/platform/search/use-source-search', () => ({
  useSourceSearch: () => [{
    name: 'Tools',
    results: [
      { id: 'sites', label: 'Sites', href: '/sites' },
      { id: 'admin', label: 'Admin', href: '/admin', disabled: true },
      { id: 'login', label: 'Login', href: '/', onSelect: vi.fn() },
    ],
  }],
}));
vi.mock('@/components/ui/combobox', async (original) => ({
  ...await original<typeof import('@/components/ui/combobox')>(),
  Root: ({ onItemHighlighted }: { onItemHighlighted: (key: string | undefined) => void }) => {
    search.highlight.mockImplementation(onItemHighlighted);
    return null;
  },
}));

it('fully prefetches a highlighted destination and ignores commands, disabled rows and cleared highlights', () => {
  renderToStaticMarkup(createElement(GlobalSearch, { active: true, onActiveChange: vi.fn(), siteIndex: [] }));
  for (const key of ['Tools/sites', 'Tools/admin', 'Tools/login', 'Tools/missing', undefined]) {
    search.highlight(key);
  }
  expect(search.prefetch).toHaveBeenCalledExactlyOnceWith('/sites', { kind: 'full' });
});
