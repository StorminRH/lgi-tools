import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tsdoc from "eslint-plugin-tsdoc";

// Builds the Literal + TemplateElement selector pair for one regex. The
// template side may carry its own "(template literal)" message.
function literalAndTemplate(pattern, message, templateMessage = message) {
  return [
    { selector: `Literal[value=/${pattern}/]`, message },
    { selector: `TemplateElement[value.raw=/${pattern}/]`, message: templateMessage },
  ];
}

const inlineStyleSelectors = [
  {
    selector: "JSXAttribute[name.name='style']",
    message:
      "No inline `style` attributes — house style. Prefer Tailwind classes for static values, or a CSS custom property written by the useStyleProperty / useStyleProperties ref (components/ui/use-style-ref) for runtime-dynamic ones (inline styles are CSP-permitted but not the default).",
  },
];

const rawHtmlSelectors = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message:
      "No `dangerouslySetInnerHTML` — the production CSP allows `'unsafe-inline'` scripts, so an unescaped HTML sink becomes an XSS vector. Render text through JSX (auto-escaped) instead.",
  },
  {
    selector:
      "AssignmentExpression[left.property.name=/^(inner|outer)HTML$/]",
    message:
      "No raw `innerHTML`/`outerHTML` writes — same XSS risk as dangerouslySetInnerHTML under the `'unsafe-inline'` CSP. Use safe DOM APIs (textContent, createElement) instead.",
  },
];

const cspSelectors = [...inlineStyleSelectors, ...rawHtmlSelectors];

const hexColorSelectors = [
  ...literalAndTemplate(
    String.raw`\[[^\]]*#[0-9a-fA-F]{3,8}`,
    "No raw hex in Tailwind arbitrary values — route the color through a token (a `--color-*` in globals.css `@theme`, surfaced as `bg-…`/`text-…`/`border-…`/`fill-…`) or tones.ts.",
    "No raw hex in Tailwind arbitrary values (template literal) — route the color through a `--color-*` token (globals.css `@theme`) or tones.ts.",
  ),
  {
    selector: "Literal[value=/^#[0-9a-fA-F]{3,8}$/]",
    message:
      "No raw hex color constants — SVG fills/strokes read from tones.ts (toneHex) or a Tailwind `fill-…`/`stroke-…` utility backed by a `--color-*` token.",
  },
];

const rgbaColorSelectors = literalAndTemplate(
  String.raw`rgba\s*\(`,
  "No raw rgba() colors at call sites — define the exact alpha color in globals.css `@theme` and consume its named token utility.",
  "No raw rgba() colors at call sites (template literal) — define the exact alpha color in globals.css `@theme` and consume its named token utility.",
);

const textSizeSelectors = literalAndTemplate(
  String.raw`text-\[[0-9.]+(px|rem|em)\]`,
  "No raw arbitrary font sizes — use the named type scale (micro/caption/label/small/eyebrow/bar/ui/body/lead/h3/stat/h2/display/hero), backed by the `--text-*` tokens in globals.css `@theme`.",
  "No raw arbitrary font sizes (template literal) — use the named type scale (the `--text-*` tokens in globals.css `@theme`).",
);

const legacyTypeRoleSelectors = [
  ...literalAndTemplate(
    String.raw`(?:^|\s)(?:\S+:)*(?:font-(?:mono|jb|body)|tracking-(?:ui|control|emphasis|display|wide|eyebrow))(?:\s|$)`,
    "No retired font or tracking utility — use font-ui/font-data/font-display and the registered tracking scale.",
  ),
  ...literalAndTemplate(
    String.raw`(?:^|[\s:])tracking-\[0?\.(?:01|04|08)em\]`,
    "No arbitrary tracking that equals a registered step — use tracking-optical (0.01em), tracking-copy (0.04em) or tracking-label (0.08em).",
    "No arbitrary tracking that equals a registered step (template literal) — use tracking-optical/copy/label.",
  ),
];

const roundedSizeSelectors = literalAndTemplate(
  String.raw`rounded-\[[0-9.]+(px|rem|em)\]`,
  "No raw arbitrary radii — use the named radius tokens (rounded-ctl / rounded-card), backed by `--radius-ctl` / `--radius-card` in globals.css `@theme`.",
  "No raw arbitrary radii (template literal) — use the named radius tokens (rounded-ctl / rounded-card).",
);

const selectElementSelectors = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message:
      "No raw <select> — use the Select primitive (@/components/ui/select), which owns the engraved field + dropdown-panel look.",
  },
];
const inputClassSelectors = [
  {
    selector: "VariableDeclarator[id.name=/[iI]nputClass$/]",
    message:
      "No ad-hoc field-style constants — the Input/Select/Textarea primitives (@/components/ui/input) own the field styling.",
  },
];

const rawButtonSelector = {
  selector: "JSXOpeningElement[name.name='button']",
  message:
    "No raw <button> in production UI — use Button or buttonVariants from @/components/ui/button.",
};
const visibleInputSelector = {
  selector:
    "JSXOpeningElement[name.name='input']:not(:has(JSXAttribute[name.name='type'][value.value='hidden']))",
  message:
    "No visible raw <input> in production UI — use Input, Checkbox, RadioGroup, Switch, Stepper, or the owning primitive.",
};
const textareaSelector = {
  selector: "JSXOpeningElement[name.name='textarea']",
  message:
    "No raw <textarea> in production UI — use Textarea from @/components/ui/input.",
};
const tableSelector = {
  selector: "JSXOpeningElement[name.name='table']",
  message:
    "No raw <table> in production UI — use StaticTable or SortableTable from @/components/ui.",
};
const detailsSelector = {
  selector: "JSXOpeningElement[name.name='details']",
  message:
    "No raw <details> in production UI — use Collapsible unless the local exception documents an owning native-details contract.",
};

const nativeTitleSelector = {
  selector:
    "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='title']",
  message:
    "No native title attribute on lowercase JSX elements — use Tooltip or Popover so the hint is focusable and touch-accessible.",
};
const buttonTitleSelector = {
  selector:
    "JSXOpeningElement[name.name='Button'] > JSXAttribute[name.name='title']",
  message:
    "No native title forwarded through Button — use Tooltip or Popover unless this is an approved disabled-control exception.",
};
const jsxButtonRoleSelector = {
  selector:
    "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='role'][value.value='button']",
  message:
    "No role='button' reimplementation — use the Button primitive and its native keyboard semantics.",
};
const objectButtonRoleSelector = {
  selector: "Property[key.name='role'][value.value='button']",
  message:
    "No object-authored role='button' reimplementation — use the Button primitive and its native keyboard semantics.",
};
const rawPressedSelector = {
  selector:
    "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='aria-pressed']",
  message:
    "No raw pressed-button semantics — use Button, Segmented, ChipToggle, or another owning primitive.",
};
const liveRegionSelector = {
  selector:
    "JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name='role'][value.value=/^(alert|status)$/]",
  message:
    "No hand-built alert/status region — use Banner, Callout, EmptyState, LoadingLabel, Skeleton, or StatusAnnouncement.",
};
const actionClassSelector = {
  selector:
    "VariableDeclarator[id.name=/[bB]utton(Class|Classes)$|[aA]ction(Class|Classes)$|[hH]eader(Class|Classes)$|[hH]eading(Class|Classes)$|[tT]itle(Class|Classes)$|_(BTN|BOX)$|^SECTION_HEAD$/]",
  message:
    "No ad-hoc action or heading class constants — use the owning Button, SectionHeader, SectionLabel, or PageHead primitive.",
};

const uiElementSelectors = [
  rawButtonSelector,
  visibleInputSelector,
  textareaSelector,
  tableSelector,
  detailsSelector,
];

const uiSemanticSelectors = [
  nativeTitleSelector,
  buttonTitleSelector,
  jsxButtonRoleSelector,
  objectButtonRoleSelector,
  rawPressedSelector,
  liveRegionSelector,
  actionClassSelector,
];

const emptyStateTokenSelectors = literalAndTemplate(
  "text-empty",
  "No empty-state token at a call site — consume the EmptyState primitive.",
);

const toneTokenSelectors = literalAndTemplate(
  "(?:bg|text|border)-(?:pill|chip)-",
  "No pill/chip tone token at a call site — consume the owning tone primitive.",
);

const skeletonTokenSelectors = literalAndTemplate(
  "skeleton-shimmer",
  "No skeleton token at a call site — consume the Skeleton primitive.",
);

const progressTokenSelectors = literalAndTemplate(
  "--pct",
  "No progress custom property at a call site — consume the ProgressBar primitive.",
);

const loadingToastSelector = {
  selector:
    "CallExpression[callee.object.name='toast'][callee.property.name='loading']",
  message:
    "Do not call toast.loading directly — use the shared loading-toast primitive.",
};

const uiTokenSelectors = [
  ...emptyStateTokenSelectors,
  ...toneTokenSelectors,
  ...skeletonTokenSelectors,
  ...progressTokenSelectors,
  loadingToastSelector,
];

const uiAdoptionSelectors = [
  ...uiElementSelectors,
  ...uiSemanticSelectors,
  ...uiTokenSelectors,
];

const apiFetchSelectors = [
  {
    selector: String.raw`CallExpression[callee.name='fetch'][arguments.0.value=/^\/api\//]`,
    message:
      "Raw fetch('/api/…') bypasses the shared API contracts — call apiFetch (src/transport/api-client.ts) with the endpoint object from the owning slice's api-contract.ts.",
  },
  {
    selector: String.raw`CallExpression[callee.name='fetch'][arguments.0.quasis.0.value.raw=/^\/api\//]`,
    message:
      "Raw fetch(`/api/…`) bypasses the shared API contracts — call apiFetch (src/transport/api-client.ts) with the endpoint object from the owning slice's api-contract.ts.",
  },
  {
    selector: "CallExpression[callee.name=/^apiFetch(Data)?$/] > ObjectExpression:first-child",
    message:
      "Inline apiFetch or apiFetchData endpoint objects bypass the declared API-contract convention — pass the named defineEndpoint contract from the owning slice's api-contract.ts.",
  },
];

const directPostgresSelectors = [
  {
    selector: "ImportDeclaration[source.value='postgres']",
    message:
      "DB suites use createDbTestHarness (@/db/__tests__/support/db-test-harness); importing postgres-js directly bypasses the shared lifecycle even when the import is aliased.",
  },
  {
    selector: "CallExpression[callee.name='postgres']",
    message:
      "DB suites use createDbTestHarness (@/db/__tests__/support/db-test-harness); direct postgres() construction duplicates reachability, schema steering, and teardown.",
  },
];

const postgresConnectionStringSelectors = literalAndTemplate(
  String.raw`^postgres(?:ql)?:\/\/`,
  "DB suites must not embed Postgres connection strings — createDbTestHarness owns the local URL and disposable-schema steering.",
);

const esiHostSelectors = literalAndTemplate(
  String.raw`esi\.evetech\.net`,
  "Don't hand-write ESI URLs — declare the route once in src/lib/esi-datasets/routes.ts and read it through @/data/esi-store (fetchStored, readStoredAuthed, readStoredPaged, postStored, esiPassThrough): the store keys on declared routes and its gate owns CCP's shared per-IP error budget.",
  "Don't hand-write ESI URLs (template literal) — declare the route once in src/lib/esi-datasets/routes.ts and read it through @/data/esi-store (fetchStored, readStoredAuthed, readStoredPaged, postStored, esiPassThrough): the store keys on declared routes and its gate owns CCP's shared per-IP error budget.",
);

const bareFetchSelectors = [
  {
    selector: "CallExpression[callee.name='fetch']",
    message:
      "No bare `fetch` in production source — call fetchWithTimeout (@/lib/fetch-with-timeout) so the request carries an explicit timeout, or apiFetch for a first-party route. The declared policy per integration lives in src/composition/__tests__/vendor-resilience-registry.ts.",
  },
];

const ssoHostSelectors = literalAndTemplate(
  String.raw`login\.eveonline\.com`,
  "Don't hand-write EVE SSO URLs — import the endpoint constants from @/platform/auth/eve-sso-constants and dispatch through the bounded wrapper in @/platform/auth/eve-sso.",
  "Don't hand-write EVE SSO URLs (template literal) — import the endpoint constants from @/platform/auth/eve-sso-constants and dispatch through the bounded wrapper in @/platform/auth/eve-sso.",
);

const imageVariantSelectors = [
  {
    selector: 'JSXAttribute[name.name="variant"][value.value=/^(icon|render|bp|bpc)$/]',
    message:
      'Do not choose EVE type-image variants at call sites — use an intent resolver from @/data/eve-data/type-images.',
  },
  {
    selector: 'Property[key.name="variant"][value.value=/^(icon|render|bp|bpc)$/]',
    message:
      'Do not construct EVE type-image descriptors at call sites — use an intent resolver from @/data/eve-data/type-images.',
  },
];

const processEnvSelectors = [
  {
    selector:
      "MemberExpression[object.object.name='process'][object.property.name='env'][property.name!='NODE_ENV'][property.name!='NEXT_RUNTIME']:not([property.name=/^NEXT_PUBLIC_/])",
    message:
      "Read server env through readEnv()/requireEnv() (src/lib/env.ts) — typed, lazy, and registry-documented. Convex reads its SITE_URL through readAppOrigin() (convex/lib/deploymentEnv.ts). NODE_ENV, NEXT_RUNTIME and NEXT_PUBLIC_* stay direct reads, because Next replaces them at build time.",
  },
];

const datasetTtlSelectors = [
  {
    selector: "VariableDeclarator[id.name=/_TTL_MS$/]",
    message:
      "Dataset TTL constants are not a freshness source — CCP's Expires is, kept per declared route by the ESI response store (@/data/esi-store: isDue, storedExpiry, untilExpires).",
  },
];

// cacheLife on EVE data takes untilExpires(…) from the response store; 'max'
// is for SDE and other static data, and for a reader that only aggregates a
// dataset whose every write clears its tag (prices; pinned by the
// remote-readers census). Anything else is a hand-picked window.
const cacheLifeSelectors = [
  {
    selector:
      "CallExpression[callee.name='cacheLife']:not([arguments.0.value='max']):not([arguments.0.callee.name='untilExpires'])",
    message:
      "cacheLife on EVE data takes untilExpires(…) from the ESI response store (@/data/esi-store), so the entry ends when CCP's copy does; 'max' is for SDE and static data, and for an aggregate of a dataset whose every write clears its tag (src/esi-datasets/remote-readers.test.ts). No hand-picked window.",
  },
];

// Expires, ETag and Last-Modified are the store's to read: a caller takes
// its expiry from the store's meta, never from a response header.
const esiHeaderSelectors = [
  {
    selector: "CallExpression[callee.property.name='get'][arguments.0.value=/^(expires|etag|last-modified)$/i]",
    message:
      "Expires, ETag and Last-Modified are read only by @/platform/esi and the ESI response store (@/data/esi-store); take expiry from the store's meta instead of the response header.",
  },
  {
    selector:
      "CallExpression[callee.property.name='get'][arguments.0.quasis.0.value.raw=/^(expires|etag|last-modified)$/i]",
    message:
      "Expires, ETag and Last-Modified are read only by @/platform/esi and the ESI response store (@/data/esi-store) (template literal); take expiry from the store's meta instead of the response header.",
  },
];

const baseUiWrapperFiles = [
  "src/components/ui/checkbox.tsx",
  "src/components/ui/combobox.tsx",
  "src/components/ui/dialog.tsx",
  "src/components/ui/drawer.tsx",
  "src/components/ui/field.tsx",
  "src/components/ui/menu.tsx",
  "src/components/ui/navigation-menu.tsx",
  "src/components/ui/overlay-scroll.tsx",
  "src/components/ui/pointer-menu.tsx",
  "src/components/ui/popover.tsx",
  "src/components/ui/portrait-toggle.tsx",
  "src/components/ui/radio-group.tsx",
  "src/components/ui/segmented.tsx",
  "src/components/ui/chip-toggle.tsx",
  "src/components/ui/select.tsx",
  "src/components/ui/stepper.tsx",
  "src/components/ui/switch.tsx",
  "src/components/ui/tabs.tsx",
  "src/components/ui/tooltip.tsx",
];

const baseUiImportPatterns = [
  {
    group: ["@base-ui/react", "@base-ui/react/*"],
    message:
      "Base UI is consumed only through the shared wrappers in @/components/ui — import the primitive (Dialog, Select, Tooltip, …), not the package.",
  },
];

const deprecatedBaseUiImportPatterns = [
  {
    group: ["@base-ui-components/react", "@base-ui-components/react/*"],
    message:
      "@base-ui-components/react is the deprecated Base UI package — the repo uses @base-ui/react, and only through the shared wrappers in @/components/ui.",
  },
];

const sonnerImportPatterns = [
  {
    group: ["sonner"],
    message:
      "sonner is consumed only through @/components/ui/toast (the sole Toaster owner) — import its toast helpers instead.",
  },
];

const nextImageImportPaths = [
  {
    name: "next/image",
    message:
      "Import EveImage from @/components/eve-image. It is the only module allowed to select CCP's custom loader or the explicit unoptimized static path.",
  },
];

const stalenessImportPatterns = [
  {
    group: ["**/staleness"],
    message:
      "Freshness comes from the ESI response store (@/data/esi-store: isDue, storedExpiry, untilExpires), keyed by declared route; feature-local staleness modules duplicate the one expiry rule.",
  },
];

const reactFlowImportPatterns = [
  {
    group: ["@xyflow/react", "@xyflow/react/*"],
    message:
      "React Flow is confined to the mapper host layer. Import mapper surfaces from @/mapper outside src/mapper.",
  },
];

const crossCuttingImportPatterns = [
  ...stalenessImportPatterns,
  ...reactFlowImportPatterns,
];

const upstashRedisImportPatterns = [
  {
    group: ["@upstash/redis"],
    message:
      "Construct Upstash Redis clients through createUpstashClient (@/lib/upstash), the single construction owner; import the `UpstashRedis` type from there instead of the package.",
  },
];

const upstashRatelimitImportPatterns = [
  {
    group: ["@upstash/ratelimit"],
    message:
      "The sliding-window limiter is owned by @/lib/rate-limit — call checkRateLimit / rateLimit instead of building a second limiter.",
  },
];

const databaseDriverImportPatterns = [
  {
    group: ["@neondatabase/serverless", "postgres"],
    message:
      "Database drivers are constructed only in @/db (and the src/scripts CLI band), which owns the query and connection bounds; import `db`, `directClient`, or the owned `Sql`/`ReservedConnection` types from @/db.",
  },
];

const betterAuthImportPatterns = [
  {
    group: ["better-auth", "better-auth/*", "better-auth/**"],
    message:
      "Better Auth is consumed through @/platform/auth, which owns the session, adapter, and EVE token wiring; feature code imports that slice, not the package.",
  },
];

const convexReactImportPatterns = [
  {
    group: ["convex/react"],
    message:
      "The Convex browser client is owned by @/data/convex/client (and the two provider components); import `convexClient` or a slice hook instead of the package.",
  },
];

const googleAuthImportPatterns = [
  {
    group: ["google-auth-library"],
    message:
      "Google auth clients are constructed only in @/data/gsc, which owns the token-fetch timeout; import that slice's source functions instead.",
  },
];

const vendorImportPatterns = [
  ...upstashRedisImportPatterns,
  ...upstashRatelimitImportPatterns,
  ...databaseDriverImportPatterns,
  ...betterAuthImportPatterns,
  ...convexReactImportPatterns,
  ...googleAuthImportPatterns,
];

const serverRootImportPatterns = [
  {
    group: [
      "@/db",
      "@/db/*",
      "@/scripts/*",
      "@/lib/env",
      "@/platform/esi",
      "@/platform/esi/*",
      "@/platform/auth/auth",
      "@/composition/auth",
      "@/platform/auth/eve-sso",
      "@/lib/rate-limit",
      "@/data/gsc/source",
      "@/features/feedback/create-linear-issue",
      "@/data/wh-statics/source",
      "@/data/eve-data/source",
    ],
    message:
      "Client modules cannot import server roots. Move the read behind a server boundary or import a client-safe contract.",
  },
];

const wormholeSiteSchemaImportPatterns = [
  {
    group: [
      "./schema",
      "../schema",
      "@/features/wormhole-sites/schema",
      "drizzle-orm",
      "drizzle-orm/*",
    ],
    allowTypeImports: true,
    message:
      "Wormhole-site modules reach client bundles, and the Drizzle schema's module-scope pgTable/pgEnum calls would ship pg-core with them. Import site constants from ./site-taxonomy or ./sleeper-classes; only schema.ts and queries.ts load Drizzle at runtime.",
  },
];

// A later matching block replaces a rule's options outright, so every owner
// block restates its canonical list minus its own exemptions. Exemptions
// match by identity: pass the group arrays (or single selector objects)
// declared above, never copies.
function except(list, ...exemptions) {
  return list.filter((entry) => !exemptions.includes(entry));
}

const baseSyntaxSelectors = [
  ...cspSelectors,
  ...hexColorSelectors,
  ...rgbaColorSelectors,
  ...apiFetchSelectors,
];

const testSyntaxSelectors = [
  ...baseSyntaxSelectors,
  ...datasetTtlSelectors,
  ...imageVariantSelectors,
];

const convexSyntaxSelectors = [
  ...bareFetchSelectors,
  ...ssoHostSelectors,
  ...baseSyntaxSelectors,
  ...processEnvSelectors,
];

const productionSyntaxSelectors = [
  ...bareFetchSelectors,
  ...ssoHostSelectors,
  ...baseSyntaxSelectors,
  ...processEnvSelectors,
  ...esiHostSelectors,
  ...textSizeSelectors,
  ...legacyTypeRoleSelectors,
  ...roundedSizeSelectors,
  ...selectElementSelectors,
  ...inputClassSelectors,
  ...uiAdoptionSelectors,
  ...datasetTtlSelectors,
  ...cacheLifeSelectors,
  ...esiHeaderSelectors,
  ...imageVariantSelectors,
];

const srcImportPatterns = [
  ...vendorImportPatterns,
  ...crossCuttingImportPatterns,
  ...baseUiImportPatterns,
  ...deprecatedBaseUiImportPatterns,
  ...sonnerImportPatterns,
];

const clientImportPatterns = [...srcImportPatterns, ...serverRootImportPatterns];

// One spelling per module: '@/x/index.ts', '@/x/index', '@/x.ts' and '@/x/'
// all resolve to '@/x', so a boundary matches the module, not the spelling.
function moduleSpecifier(source) {
  return source
    .replace(/\/+$/, "")
    .replace(/\.[cm]?[jt]sx?$/, "")
    .replace(/\/index$/, "");
}

// A boundary on named imports. `restricted(source)` names what a module may
// not read from a matching import source (normalised by moduleSpecifier), or
// null when the source is not guarded. Namespace imports, dynamic import() and
// `export *` of a guarded source cannot narrow to the allowed names, so they
// are reported outright.
function namedImportBoundary(restricted, message) {
  return {
    meta: {
      type: "problem",
      schema: [],
      messages: { raw: message },
    },
    create(context) {
      const guarded = (node) => {
        const source = node.source?.value;
        return typeof source === "string" ? restricted(moduleSpecifier(source)) : null;
      };
      const reportIfGuarded = (node) => {
        if (guarded(node) !== null) {
          context.report({ node, messageId: "raw" });
        }
      };
      const isRawImportSpecifier = (names) => (specifier) =>
        specifier.type === "ImportNamespaceSpecifier" ||
        (specifier.type === "ImportSpecifier" &&
          specifier.importKind !== "type" &&
          names.includes(specifier.imported.name));
      const isRawExportSpecifier = (names) => (specifier) =>
        specifier.type === "ExportSpecifier" && names.includes(specifier.local.name);
      const reportRawSpecifiers = (node, isRawSpecifier) => {
        const names = guarded(node);
        if (names === null || node.importKind === "type" || node.exportKind === "type") return;
        for (const specifier of node.specifiers.filter(isRawSpecifier(names))) {
          context.report({ node: specifier, messageId: "raw" });
        }
      };
      return {
        ImportDeclaration(node) {
          reportRawSpecifiers(node, isRawImportSpecifier);
        },
        ImportExpression(node) {
          reportIfGuarded(node);
        },
        ExportNamedDeclaration(node) {
          reportRawSpecifiers(node, isRawExportSpecifier);
        },
        ExportAllDeclaration(node) {
          reportIfGuarded(node);
        },
      };
    },
  };
}

const corpAccessBoundary = namedImportBoundary(
  (source) =>
    /platform\/auth\/affiliation-store$/.test(source) ? ["getUserAffiliations", "getUsersAffiliations"] : null,
  "Resolve corporation access through @/composition/corp-access; raw affiliation reads are internal to access resolution.",
);

// ESI is read through the response store, which keys every call to its
// declared route and CCP's Expires. Only the store calls the gate's fetch
// and the authed reads; convex/ bundles platform/esi and is outside this
// boundary by design.
const ESI_READ_IMPORTS = {
  "platform/esi": ["esiFetch"],
  "platform/esi/authed-read": ["readEsiAuthed", "readEsiAuthedPost", "readEsiPagedAuthed"],
};

const esiStoreBoundary = namedImportBoundary(
  (source) => {
    const host = /(?:^|\/)(platform\/esi(?:\/authed-read)?)$/.exec(source)?.[1];
    return host === undefined ? null : ESI_READ_IMPORTS[host];
  },
  "ESI is read through the response store (@/data/esi-store: fetchStored, readStoredAuthed, readStoredPaged, postStored, esiPassThrough), which keys every call to its declared route and CCP's Expires; only the store calls esiFetch and the authed reads.",
);

const UI_ROOT = "src/components/ui";
const UI_REFERENCE_DIR = "src/app/(site)/preview/primitives";
const ROOT_LAYOUT = "src/app/layout.tsx";
const UI_STATIC_IMPORT =
  /import\s+(type\s+)?(?:\{([^}]*)\}|\*\s+as\s+(\w+))\s+from\s+["'][^"']*components\/ui\/([\w-]+)["']/g;
const UI_DYNAMIC_IMPORT =
  /import\(\s*["'][^"']*components\/ui\/([\w-]+)["']\s*\)\s*\.then\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\2\.([A-Z]\w*)/g;

function sourceFilesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function namedSpecifiers(list) {
  return list
    .split(",")
    .map((specifier) => specifier.trim())
    .filter((specifier) => !specifier.startsWith("type "))
    .map((specifier) => specifier.split(/\s+as\s+/)[0])
    .filter((name) => /^[A-Z]/.test(name));
}

function namespaceMembers(text, namespace) {
  return [...text.matchAll(new RegExp(`\\b${namespace}\\.([A-Z]\\w*)`, "g"))].map((match) => match[1]);
}

function addImports(index, moduleName, names) {
  const known = index.get(moduleName) ?? new Set();
  for (const name of names) known.add(name);
  index.set(moduleName, known);
}

function staticImportNames(text, [, typeOnly, named, namespace]) {
  if (typeOnly) return [];
  return named ? namedSpecifiers(named) : namespaceMembers(text, namespace);
}

function indexFileImports(index, text) {
  for (const match of text.matchAll(UI_STATIC_IMPORT)) {
    addImports(index, match[4], staticImportNames(text, match));
  }
  for (const [, moduleName, , name] of text.matchAll(UI_DYNAMIC_IMPORT)) {
    addImports(index, moduleName, [name]);
  }
}

function indexUiImports(files) {
  const index = new Map();
  for (const file of files) indexFileImports(index, readFileSync(file, "utf8"));
  return index;
}

function isAppConsumer(relativeFile) {
  return (
    !relativeFile.startsWith(`${UI_ROOT}/`) &&
    !relativeFile.startsWith(`${UI_REFERENCE_DIR}/`) &&
    relativeFile !== ROOT_LAYOUT
  );
}

const uiReferenceIndexes = new Map();

function uiReferenceIndex(cwd) {
  const cached = uiReferenceIndexes.get(cwd);
  if (cached) return cached;
  const relative = (file) => path.relative(cwd, file).split(path.sep).join("/");
  const consumers = sourceFilesUnder(path.join(cwd, "src")).filter((file) => isAppConsumer(relative(file)));
  const index = {
    consumed: indexUiImports(consumers),
    listed: indexUiImports(sourceFilesUnder(path.join(cwd, UI_REFERENCE_DIR))),
  };
  uiReferenceIndexes.set(cwd, index);
  return index;
}

function declaredIds(declaration) {
  if (declaration.type !== "VariableDeclaration") return [declaration.id];
  return declaration.declarations.map((declarator) => declarator.id).filter((id) => id.type === "Identifier");
}

function exportedValueIds(node) {
  if (node.source || node.exportKind === "type") return [];
  if (node.declaration) return declaredIds(node.declaration);
  return node.specifiers.filter((specifier) => specifier.exportKind !== "type").map((specifier) => specifier.exported);
}

const uiReferenceListed = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      missing:
        "`{{name}}` is used by the app but has no specimen on the primitive reference. Render it in src/app/(site)/preview/primitives.",
    },
  },
  create(context) {
    const moduleName = path.basename(context.filename, ".tsx");
    const index = uiReferenceIndex(context.cwd);
    const consumed = index.consumed.get(moduleName) ?? new Set();
    const listed = index.listed.get(moduleName) ?? new Set();
    return {
      ExportNamedDeclaration(node) {
        for (const id of exportedValueIds(node)) {
          if (consumed.has(id.name) && !listed.has(id.name)) {
            context.report({ node: id, messageId: "missing", data: { name: id.name } });
          }
        }
      },
    };
  },
};

// With Cache Components a clock read while a page prerenders or prefetches
// fails the render (blocking-prerender-current-time). partialPrefetching makes
// a per-link prefetch, which resolves params and searchParams, one of those
// renders, and only `next dev` reports it there, so a read below an awaited
// searchParams passes the build and still breaks. react-hooks/purity only
// sees synchronous component bodies; this rule covers all of render code,
// including async Server Components, module-level helpers and constants, and
// the initializers and array callbacks React runs while rendering.
const RENDER_TIME_HOOKS = /^use(State|Reducer|Memo)$/;
const RENDER_TIME_ITERATORS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
  "sort",
  "toSorted",
]);

function isFunctionNode(node) {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

// A function nested in render code defers a clock read (a handler, effect,
// timer or promise callback) unless React or an array method calls it while
// rendering.
function runsWhileRendering(fn) {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || !call.arguments.includes(fn)) return false;
  const { callee } = call;
  if (callee.type === "Identifier") return RENDER_TIME_HOOKS.test(callee.name);
  if (callee.type !== "MemberExpression" || callee.computed) return false;
  const name = callee.property.name;
  return RENDER_TIME_HOOKS.test(name) || RENDER_TIME_ITERATORS.has(name);
}

const renderClock = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      read:
        "Render code must not read the clock: under Cache Components a read while a page prerenders or prefetches fails the render (blocking-prerender-current-time), and per-link prefetches only fail in `next dev`. A Server Component awaits requestNow() from @/lib/request-now inside <Suspense>; a Client Component shows the time once hydrated (useHydrating, then useNow; see PriceUpdateAge); a helper takes `now` as a parameter. Reads in handlers, effects and timers are fine.",
    },
  },
  create(context) {
    const check = (node) => {
      const [, ...nested] = context.sourceCode.getAncestors(node).filter(isFunctionNode);
      if (nested.every(runsWhileRendering)) context.report({ node, messageId: "read" });
    };
    return {
      "CallExpression[callee.type='MemberExpression'][callee.object.name='Date'][callee.property.name='now']":
        check,
      "NewExpression[callee.name='Date'][arguments.length=0]": check,
    };
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@next/next/no-img-element": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx,mts}"],
    ignores: [
      "src/components/eve-image.tsx",
      ...baseUiWrapperFiles,
      "src/components/ui/toast.tsx",
      "src/lib/esi-datasets/**/*.{ts,tsx,mts}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [...nextImageImportPaths], patterns: srcImportPatterns },
      ],
    },
  },
  {
    files: [
      "src/components/**/*.{ts,tsx,mts}",
      "src/features/**/components/**/*.{ts,tsx,mts}",
      "src/features/**/use-*.{ts,tsx}",
      "src/data/**/use-*.{ts,tsx}",
      "src/mapper/**/*.{ts,tsx,mts}",
      "src/platform/auth/auth-client.ts",
      "src/platform/auth/components/**/*.{ts,tsx,mts}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [...nextImageImportPaths], patterns: clientImportPatterns },
      ],
    },
  },
  {
    files: ["src/mapper/**/*.{ts,tsx,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...reactFlowImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/features/wormhole-sites/**/*.{ts,tsx,mts}"],
    ignores: [
      "src/features/wormhole-sites/schema.ts",
      "src/features/wormhole-sites/queries.ts",
      "src/features/wormhole-sites/**/*.test.{ts,tsx}",
      "src/features/wormhole-sites/components/**",
      "src/features/wormhole-sites/**/use-*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: [...srcImportPatterns, ...wormholeSiteSchemaImportPatterns],
        },
      ],
    },
  },
  {
    files: [
      "src/features/wormhole-sites/components/**/*.{ts,tsx,mts}",
      "src/features/wormhole-sites/**/use-*.{ts,tsx}",
    ],
    ignores: ["src/features/wormhole-sites/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: [...clientImportPatterns, ...wormholeSiteSchemaImportPatterns],
        },
      ],
    },
  },
  {
    files: ["src/components/eve-image.tsx"],
    rules: {
      "no-restricted-imports": ["error", { patterns: clientImportPatterns }],
    },
  },
  {
    files: baseUiWrapperFiles,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...baseUiImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/components/ui/toast.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...sonnerImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/lib/esi-datasets/**/*.{ts,tsx,mts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...crossCuttingImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/app/api/cron/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...nextImageImportPaths,
            {
              name: "@/transport/cron",
              importNames: ["requireCronAuth"],
              message:
                "Cron routes declare auth through defineCronRoute; do not bypass the shell ordering.",
            },
            {
              name: "@/db/advisory-lock",
              importNames: ["withAdvisoryLock"],
              message:
                "Cron routes declare lock policy through defineCronRoute; do not reserve locks directly.",
            },
            {
              name: "@/db",
              importNames: ["directClient"],
              message:
                "Cron work receives the shared client from CronWorkContext; do not import directClient.",
            },
            {
              name: "@/data/telemetry/usage-events",
              importNames: ["emitUsageEvent", "recordUsageEvent"],
              message:
                "Cron outcome telemetry belongs to defineCronRoute or CronWorkContext.record.",
            },
            {
              name: "@/data/telemetry/log",
              importNames: ["logUsageEvent"],
              message:
                "Cron outcome telemetry belongs to defineCronRoute or CronWorkContext.record.",
            },
          ],
          patterns: srcImportPatterns,
        },
      ],
    },
  },
  {
    files: ["convex/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...vendorImportPatterns] }],
    },
  },
  {
    files: ["src/lib/upstash.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(srcImportPatterns, ...upstashRedisImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/lib/rate-limit.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(srcImportPatterns, ...upstashRatelimitImportPatterns),
        },
      ],
    },
  },
  {
    files: [
      "src/db/index.ts",
      "src/scripts/**/*.{ts,mts}",
      "src/db/__tests__/support/db-test-harness.ts",
      "src/db/advisory-lock.concurrency.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(srcImportPatterns, ...databaseDriverImportPatterns),
        },
      ],
    },
  },
  {
    files: [
      "src/platform/auth/**/*.{ts,tsx,mts}",
      "src/app/api/auth/**/route.{ts,tsx}",
      "src/app/(site)/industry/industry-characters.ts",
      "src/app/(site)/industry/industry-characters.test.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(srcImportPatterns, ...betterAuthImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/data/convex/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...convexReactImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/data/gsc/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(srcImportPatterns, ...googleAuthImportPatterns),
        },
      ],
    },
  },
  {
    files: [
      "src/platform/auth/auth-client.ts",
      "src/platform/auth/components/**/*.{ts,tsx,mts}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(clientImportPatterns, ...betterAuthImportPatterns),
        },
      ],
    },
  },
  {
    files: ["src/platform/auth/components/ConvexClientProvider.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...nextImageImportPaths],
          patterns: except(
            clientImportPatterns,
            ...betterAuthImportPatterns,
            ...convexReactImportPatterns,
          ),
        },
      ],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...baseSyntaxSelectors],
    },
  },
  {
    files: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...testSyntaxSelectors],
    },
  },
  {
    files: ["src/**/*.db.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...testSyntaxSelectors,
        ...directPostgresSelectors,
        ...postgresConnectionStringSelectors,
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx,mts}"],
    ignores: ["**/*.test.{ts,tsx}", "src/lib/env.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...productionSyntaxSelectors],
    },
  },
  {
    files: ["src/platform/esi/**/*.{ts,tsx,mts}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...esiHostSelectors, ...esiHeaderSelectors),
      ],
    },
  },
  {
    files: ["src/data/esi-store/**/*.{ts,tsx,mts}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...esiHeaderSelectors),
      ],
    },
  },
  {
    // anoik.is, not ESI: its ETag and Last-Modified drive the weekly conditional statics refresh.
    files: ["src/data/wh-statics/source.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...esiHeaderSelectors),
      ],
    },
  },
  {
    // Not EVE data: the linked-character list (per session), the ESI health scoreboard and the admin
    // statistics over our own usage records keep their own cache profiles.
    files: [
      "src/app/(site)/industry/industry-characters.ts",
      "src/composition/esi-health.ts",
      "src/data/telemetry/engagement.ts",
      "src/data/telemetry/queries.ts",
      "src/data/telemetry/sli-breakdown.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...cacheLifeSelectors),
      ],
    },
  },
  {
    files: ["src/lib/env.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...processEnvSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/tones.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...hexColorSelectors),
      ],
    },
  },
  {
    files: ["src/app/(site)/preview/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(
          productionSyntaxSelectors,
          ...hexColorSelectors,
          ...textSizeSelectors,
          ...roundedSizeSelectors,
        ),
      ],
    },
  },
  {
    files: ["src/app/**/opengraph-image.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...inlineStyleSelectors),
      ],
    },
  },
  {
    files: ["src/data/eve-data/type-images.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...imageVariantSelectors),
      ],
    },
  },
  {
    files: ["src/data/eve-data/type-images.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(testSyntaxSelectors, ...imageVariantSelectors),
      ],
    },
  },
  {
    files: ["convex/**/*.{ts,tsx}"],
    ignores: [
      "**/*.test.{ts,tsx}",
      "convex/lib/deploymentEnv.ts",
      "convex/auth.config.ts",
    ],
    rules: {
      "no-restricted-syntax": ["error", ...convexSyntaxSelectors],
    },
  },
  {
    files: ["convex/lib/deploymentEnv.ts", "convex/auth.config.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(convexSyntaxSelectors, ...processEnvSelectors),
      ],
    },
  },
  {
    files: ["src/lib/fetch-with-timeout.ts", "src/transport/api-client.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...bareFetchSelectors),
      ],
    },
  },
  {
    files: [
      "src/platform/auth/eve-sso-constants.ts",
      "src/platform/auth/eve-sso.ts",
      "src/proxy.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...ssoHostSelectors),
      ],
    },
  },
  {
    files: [
      "src/components/ui/banner.tsx",
      "src/components/ui/button.tsx",
      "src/components/ui/copy-button.tsx",
      "src/components/ui/pagination.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, rawButtonSelector, ...toneTokenSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/status-announcement.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, liveRegionSelector),
      ],
    },
  },
  {
    files: ["src/components/ui/collapsible.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, detailsSelector),
      ],
    },
  },
  {
    files: ["src/components/ui/confirm-dialog.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, liveRegionSelector),
      ],
    },
  },
  {
    files: ["src/components/ui/skeleton.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, liveRegionSelector, ...skeletonTokenSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/input.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, visibleInputSelector, textareaSelector),
      ],
    },
  },
  {
    files: ["src/components/ui/static-table.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, tableSelector),
      ],
    },
  },
  {
    files: [
      "src/components/ui/access-gate.tsx",
      "src/components/ui/checkbox.tsx",
      "src/components/ui/chip-toggle.tsx",
      "src/components/ui/dropdown-panel.ts",
      "src/components/ui/field.tsx",
      "src/components/ui/pill.tsx",
      "src/components/ui/switch.tsx",
      "src/components/ui/type-roles.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...toneTokenSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/empty-state.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...emptyStateTokenSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/progress-bar.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, ...progressTokenSelectors),
      ],
    },
  },
  {
    files: ["src/components/ui/loading-toast.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, loadingToastSelector),
      ],
    },
  },
  {
    files: ["src/components/composition/NavTools.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, nativeTitleSelector),
      ],
    },
  },
  {
    files: ["src/components/composition/account/LoginButton.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, rawButtonSelector),
      ],
    },
  },
  {
    files: ["src/components/ui/action-form.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, buttonTitleSelector),
      ],
    },
  },
  {
    files: [
      "src/features/wormhole-sites/components/SitesTable.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...except(productionSyntaxSelectors, detailsSelector),
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "convex/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.d.ts"],
    plugins: { tsdoc },
    rules: {
      "tsdoc/syntax": "error",
      "no-warning-comments": [
        "error",
        { terms: ["todo", "fixme"], location: "anywhere" },
      ],
    },
  },

  {
    files: ["src/**/*.{ts,tsx,mts}"],
    ignores: [
      "**/*.test.{ts,tsx}",
      "src/platform/auth/affiliation-store.ts",
      "src/composition/corp-access.ts",
      "src/composition/map-access-projection.ts",
    ],
    plugins: { "corp-access": { rules: { "boundary": corpAccessBoundary } } },
    rules: { "corp-access/boundary": "error" },
  },

  {
    files: ["src/**/*.{ts,tsx,mts}"],
    ignores: ["**/*.test.{ts,tsx}", "src/data/esi-store/**", "src/platform/esi/**"],
    plugins: { "esi-store": { rules: { "boundary": esiStoreBoundary } } },
    rules: { "esi-store/boundary": "error" },
  },

  {
    files: ["src/components/ui/*.tsx"],
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { "ui-reference": { rules: { listed: uiReferenceListed } } },
    rules: { "ui-reference/listed": "error" },
  },

  // Render code: components, hooks, view models and formatters. The two clock
  // primitives are outside it: request-now.ts suspends a prerender before it
  // reads, and use-now.ts is the client clock a hydrated component reads.
  {
    files: [
      "src/**/*.tsx",
      "src/**/use-*.ts",
      "src/{app,components,features,mapper}/**/*-view.ts",
      "src/components/**/*.ts",
      "src/features/*/components/**/*.ts",
      "src/lib/format/**/*.ts",
    ],
    ignores: ["**/*.test.{ts,tsx}", "**/__tests__/**", "src/lib/use-now.ts"],
    plugins: { "render-clock": { rules: { "no-read": renderClock } } },
    rules: { "render-clock/no-read": "error" },
  },

  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "docs/**",
    ".claude/**",
    "convex/_generated/**",
  ]),
]);

export default eslintConfig;
