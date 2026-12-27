'use client';

import { SiteCardWidget } from '@/features/wormhole-sites/widget';
import { ScannerAnchoredPanel } from './ScannerAnchoredPanel';

export interface ActiveSiteViewerProps {
  readonly siteId: number;
  readonly signatureId: string;
  readonly onClose: () => void;
  readonly closing?: boolean;
}

export function ActiveSiteViewer({
  siteId,
  signatureId,
  onClose,
  closing,
}: ActiveSiteViewerProps) {
  return (
    <ScannerAnchoredPanel
      signatureId={signatureId}
      openerSignatureId={signatureId}
      windowId="site-viewer"
      title="Site"
      measure="site"
      showCloseButton={false}
      onClose={onClose}
      closing={closing}
      layerProps={{ 'data-site-viewer': 'true' }}
    >
      <SiteCardWidget
        key={siteId}
        siteId={siteId}
        className="min-h-0 w-full flex-1"
      />
    </ScannerAnchoredPanel>
  );
}
