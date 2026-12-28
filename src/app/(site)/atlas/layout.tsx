import type { ReactNode } from 'react';
import { ConvexClientProvider } from '@/platform/auth/components/ConvexClientProvider';

export default function AtlasLayout({ children }: { children: ReactNode }) {
  return <ConvexClientProvider>{children}</ConvexClientProvider>;
}
