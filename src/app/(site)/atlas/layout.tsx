import '@/mapper/fog/FogLayer.css';
import '@/mapper/motion/motion-contract.css';
import '@/mapper/signatures/scanner-row-cells.css';
import '@/mapper/signatures/scanner-window-frame.css';
import './AtlasCanvasFrame.css';
import type { ReactNode } from 'react';
import { ConvexClientProvider } from '@/platform/auth/components/ConvexClientProvider';

export default function AtlasLayout({ children }: { children: ReactNode }) {
  return <ConvexClientProvider>{children}</ConvexClientProvider>;
}
