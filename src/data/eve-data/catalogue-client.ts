// A soft navigation or a deployment can leave the document with a stale
// version. The unversioned endpoint also serves tabs without a seed.
export function assetHint(key: string): string | undefined {
  return typeof document === 'undefined' ? undefined
    : document.querySelector<HTMLMetaElement>(`meta[name="lgi-${key}"]`)?.content;
}

export async function readCatalogue<T>(
  key: string,
  load: (version: string) => Promise<T & { version: string }>,
  fallback: () => Promise<T>,
): Promise<T> {
  const version = assetHint(key);
  if (version) {
    const result = await load(version).catch(() => null);
    if (result?.version === version) return result;
  }
  return fallback();
}
