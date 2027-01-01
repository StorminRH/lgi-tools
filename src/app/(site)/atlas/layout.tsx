import '@/mapper/fog/FogLayer.css';
import '@/mapper/motion/motion-contract.css';
import '@/mapper/signatures/scanner-row-cells.css';
import '@/mapper/signatures/scanner-window-frame.css';
import './AtlasCanvasFrame.css';
import { Suspense, type ReactNode } from 'react';
import { atlasVersions } from '@/composition/catalogue-assets';
import { readOr } from '../read-or';
import { ConvexClientProvider } from '@/platform/auth/components/ConvexClientProvider';

async function AtlasVersions() {
  const versions = await readOr('Atlas asset versions unavailable', atlasVersions, null);
  if (!versions) return null;
  return (
    <>
      {versions.universe && <meta name="lgi-universe" content={versions.universe} />}
      <meta name="lgi-statics" content={versions.statics} />
    </>
  );
}

export default function AtlasLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={null}><AtlasVersions /></Suspense>
      <ConvexClientProvider>{children}</ConvexClientProvider>
    </>
  );
}
