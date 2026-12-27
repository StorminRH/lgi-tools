import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ActiveSiteViewer } from './ActiveSiteViewer';

vi.mock('@/features/wormhole-sites/widget', () => ({
  SiteCardWidget: (props: { siteId: number }) =>
    createElement('section', {
      'aria-label': 'Wormhole site card widget',
      'data-site-id': String(props.siteId),
    }),
}));

describe('ActiveSiteViewer', () => {
  it('hosts the standalone site widget in the shared scanner-anchored panel', () => {
    const markup = renderToStaticMarkup(
      createElement(ActiveSiteViewer, {
        siteId: 49,
        signatureId: 'GAS-001',
        onClose: vi.fn(),
      }),
    );
    expect(markup).toContain('data-map-window="site-viewer"');
    expect(markup).toContain('data-map-window-placement="scanner-anchored"');
    expect(markup).toContain('data-site-viewer="true"');
    expect(markup).toContain('map-reveal');
    // The card scrolls itself: a bar here would push it off center.
    expect(markup).toMatch(/data-map-window-scroll="true" class="[^"]*overflow-hidden/);
    expect(markup).not.toContain('scroll-area');
    expect(markup).toContain('data-signature-editor-layer');
    expect(markup).toContain('aria-label="Wormhole site card widget"');
    expect(markup).toContain('data-site-id="49"');
    expect(markup).not.toContain('<header');
    expect(markup).not.toContain('data-map-connection-fields');
    expect(markup).not.toContain('data-map-window="signature-editor"');
  });

  it('marks the card and its leader layer as closing', () => {
    const markup = renderToStaticMarkup(
      createElement(ActiveSiteViewer, { siteId: 49, signatureId: 'GAS-001', onClose: vi.fn(), closing: true }),
    );
    expect(markup).toMatch(/<section[^>]* data-closing=""[^>]* inert=""/);
    expect(markup).toContain('pointer-events-none');
  });
});
