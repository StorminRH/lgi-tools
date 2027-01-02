import { sectionMatches } from '@/lib/section-path';

export type Tool = {
  label: string;
  abbr: string;
  href: string;
  matchPrefix?: string;
  description?: string;
  navHidden?: boolean;
};

export const TOOLS: Tool[] = [
  {
    label: 'Wormhole Sites',
    abbr: 'WH',
    href: '/sites',
    matchPrefix: '/sites',
    description: 'Live · /sites',
  },
  {
    label: 'Industry Planner',
    abbr: 'IP',
    href: '/industry',
    matchPrefix: '/industry',
    description: 'Live · /industry',
  },
  {
    label: 'Atlas',
    abbr: 'AT',
    href: '/atlas',
    matchPrefix: '/atlas',
    description: 'Live · /atlas',
  },
  {
    label: 'Industry Jobs',
    abbr: 'IJ',
    href: '/industry/jobs',
    matchPrefix: '/industry/jobs',
    description: 'Live · /industry/jobs',
    navHidden: true,
  },
  {
    label: 'Structures',
    abbr: 'ST',
    href: '/industry?panel=structures',
    description: 'Live · /industry',
    navHidden: true,
  },
];

export function visibleNavTools(): Tool[] {
  return TOOLS.filter((tool) => !tool.navHidden);
}

export function isToolActive(tool: Tool, pathname: string | null): boolean {
  if (pathname == null || !tool.matchPrefix) return false;
  return sectionMatches(pathname, tool.matchPrefix);
}
