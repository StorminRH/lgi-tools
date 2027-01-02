'use client';

import { GlobalSearch } from '@/components/composition/GlobalSearch';
import { LoginButton } from '@/components/composition/account/LoginButton';
import { NavMenu } from '@/components/composition/NavMenu';
import { NavTools } from '@/components/composition/NavTools';
import { NavServerStatus } from './ServerStatus';

export function AppHeaderShell() {
  return (
    <>
      <GlobalSearch />
      <NavTools />
      <div
        data-server-status-slot
        className="flex h-10 shrink-0 items-center max-lg:ml-auto"
      >
        <NavServerStatus />
      </div>
      <div
        data-account-slot
        className="flex shrink-0 items-center pl-1 max-lg:hidden"
      >
        <LoginButton />
      </div>
      <NavMenu />
    </>
  );
}
