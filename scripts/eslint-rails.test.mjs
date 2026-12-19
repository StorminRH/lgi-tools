// Run the repository-config probes in one worker so they share ESLint's
// config and plugin cache. Each probe still supplies its own target path.
import './__tests__/corp-access-rail.mjs';
import './__tests__/esi-store-rail.mjs';
import './__tests__/image-variant-rail.mjs';
import './__tests__/syntax-exemption-rail.mjs';
import './__tests__/ui-adoption-rail.mjs';
import './__tests__/ui-import-rail.mjs';
import './__tests__/vendor-rail.mjs';
import './__tests__/wormhole-schema-rail.mjs';
import './__tests__/render-clock.mjs';
import './__tests__/ui-reference-rail.mjs';
