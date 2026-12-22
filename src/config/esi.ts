/**
 * ESI request posture. The base URL is label-less (no /latest, /dev, /legacy);
 * this reviewed date pins the API contract so a CCP-side `latest` bump can't
 * silently reshape what we parse. Sent as a forced header on every ESI call
 * (see src/platform/esi). Never moved automatically: bump it by hand after
 * comparing every registered operation across both dates (docs/esi-contract.md).
 */
export const ESI_COMPATIBILITY_DATE = '2026-11-19';
