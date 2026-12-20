export const LUNA_REGIONAL_HOSTS = [
  'luna.amazon.fr',
  'luna.amazon.de',
  'luna.amazon.co.uk',
  'luna.amazon.it',
  'luna.amazon.es',
  'luna.amazon.ca',
  'luna.amazon.nl',
  'luna.amazon.com.be',
  'luna.amazon.pl',
  'luna.amazon.se',
] as const;

export type LunaRegionalHost = (typeof LUNA_REGIONAL_HOSTS)[number];

export type BaseAccessGroup =
  | 'gog'
  | 'indieGala'
  | 'primeGaming'
  | 'microsoft'
  | 'legacyGames'
  | 'epicStore'
  | 'epicMobile'
  | 'steamApi';

export type AccessGroup = BaseAccessGroup | LunaRegionalHost;

export const BASE_GROUP_ORIGINS: Record<BaseAccessGroup, readonly string[]> = {
  gog: ['https://www.gog.com/*'],
  indieGala: ['https://freebies.indiegala.com/*', 'https://www.indiegala.com/*'],
  primeGaming: ['https://gaming.amazon.com/*', 'https://luna.amazon.com/*'],
  microsoft: [
    'https://account.microsoft.com/*',
    'https://www.microsoft.com/store/purchase/buynowui/*',
  ],
  legacyGames: ['https://legacygames.com/*', 'https://promo.legacygames.com/*'],
  epicStore: ['https://store.epicgames.com/*', 'https://www.epicgames.com/id/api/*'],
  epicMobile: ['https://egs-platform-service.store.epicgames.com/*'],
  steamApi: ['https://api.steampowered.com/*'],
};

export const ACCESS_GROUP_ORIGINS: Record<AccessGroup, readonly string[]> = {
  ...BASE_GROUP_ORIGINS,
  ...(Object.fromEntries(
    LUNA_REGIONAL_HOSTS.map((host) => [host, [`https://${host}/*`]]),
  ) as unknown as Record<LunaRegionalHost, readonly string[]>),
};

export const ALL_ACCESS_GROUPS = Object.keys(ACCESS_GROUP_ORIGINS) as AccessGroup[];

// Chrome MV3 treats static content-script match origins as granted ONLY when absent from optional_host_permissions.
export const MV2_ONLY_GROUPS: ReadonlySet<AccessGroup> = new Set<AccessGroup>(['epicStore']);

export type GatedToggleKey =
  | 'gogCheck'
  | 'indieGalaCheck'
  | 'indieGalaWheelCheck'
  | 'primeGamingCheck'
  | 'primeGamingClaimAmazonGames'
  | 'primeGamingClaimEpic'
  | 'primeGamingClaimGog'
  | 'primeGamingClaimWindows'
  | 'primeGamingClaimLegacy'
  | 'epicSalesCheck'
  | 'epicAndroidCheck'
  | 'epicIosCheck'
  | 'skipAiDisclosed';

export const TOGGLE_ACCESS_GROUPS: Record<GatedToggleKey, readonly AccessGroup[]> = {
  gogCheck: ['gog'],
  indieGalaCheck: ['indieGala'],
  indieGalaWheelCheck: ['indieGala'],
  primeGamingCheck: ['primeGaming'],
  primeGamingClaimAmazonGames: ['primeGaming'],
  primeGamingClaimEpic: ['primeGaming'],
  primeGamingClaimGog: ['primeGaming', 'gog'],
  primeGamingClaimWindows: ['primeGaming', 'microsoft'],
  primeGamingClaimLegacy: ['primeGaming', 'legacyGames'],
  epicSalesCheck: ['epicStore'],
  epicAndroidCheck: ['epicMobile'],
  epicIosCheck: ['epicMobile'],
  skipAiDisclosed: ['steamApi'],
};

export const PRIME_BUNDLE_GROUPS: readonly AccessGroup[] = [
  'primeGaming',
  'gog',
  'microsoft',
  'legacyGames',
];

export function isLunaRegionalHost(value: unknown): value is LunaRegionalHost {
  return typeof value === 'string' && (LUNA_REGIONAL_HOSTS as readonly string[]).includes(value);
}

export function lunaRegionalHostOf(url: string): LunaRegionalHost | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return isLunaRegionalHost(host) ? host : null;
  } catch {
    return null;
  }
}

export function hasAccessFor(toggle: GatedToggleKey, granted: ReadonlySet<AccessGroup>): boolean {
  return TOGGLE_ACCESS_GROUPS[toggle].every((group) => granted.has(group));
}

export function originsForRequest(toggle: GatedToggleKey): string[] {
  const needed = TOGGLE_ACCESS_GROUPS[toggle];
  const groups = needed.includes('primeGaming') ? PRIME_BUNDLE_GROUPS : needed;
  return [...new Set(groups.flatMap((group) => ACCESS_GROUP_ORIGINS[group]))];
}

export function hostsForToggle(toggle: GatedToggleKey): string[] {
  return [
    ...new Set(
      TOGGLE_ACCESS_GROUPS[toggle].flatMap((group) =>
        ACCESS_GROUP_ORIGINS[group].map((pattern) => new URL(pattern.replace('*', '')).hostname),
      ),
    ),
  ];
}

export interface RuntimeScriptSpec {
  id: string;
  group: AccessGroup;
  js: string[];
  matches: string[];
  allFrames: boolean;
  includeRegionalLuna?: boolean;
}

export const RUNTIME_SCRIPT_SPECS: readonly RuntimeScriptSpec[] = [
  {
    id: 'fgc-gog',
    group: 'gog',
    js: ['content-scripts/gog.js'],
    matches: ['https://www.gog.com/*'],
    allFrames: false,
  },
  {
    id: 'fgc-indiegala',
    group: 'indieGala',
    js: ['content-scripts/indiegala.js'],
    matches: ['https://freebies.indiegala.com/*'],
    allFrames: false,
  },
  {
    id: 'fgc-indiegala-wheel',
    group: 'indieGala',
    js: ['content-scripts/indiegalaWheel.js'],
    matches: ['https://www.indiegala.com/*'],
    allFrames: false,
  },
  {
    id: 'fgc-primegaming',
    group: 'primeGaming',
    js: ['content-scripts/primegaming.js'],
    matches: ['https://gaming.amazon.com/*', 'https://luna.amazon.com/*'],
    allFrames: false,
    includeRegionalLuna: true,
  },
  {
    id: 'fgc-microsoft',
    group: 'microsoft',
    js: ['content-scripts/microsoft.js'],
    matches: [
      'https://account.microsoft.com/billing/redeem*',
      'https://www.microsoft.com/store/purchase/buynowui/*',
    ],
    allFrames: true,
  },
  {
    id: 'fgc-legacygames',
    group: 'legacyGames',
    js: ['content-scripts/legacygames.js'],
    matches: [
      'https://promo.legacygames.com/*',
      'https://legacygames.com/amazon-luna-x-legacy-games-*',
    ],
    allFrames: false,
  },
];

export const RUNTIME_CONTENT_MATCHES: readonly string[] = [
  ...new Set(RUNTIME_SCRIPT_SPECS.flatMap((spec) => spec.matches)),
];

export const ALL_STORE_HOST_ORIGINS: readonly string[] = [
  ...new Set(Object.values(ACCESS_GROUP_ORIGINS).flat()),
];

export const ALL_OPTIONAL_ORIGINS: readonly string[] = ALL_STORE_HOST_ORIGINS;

export const MV3_OPTIONAL_ORIGINS: readonly string[] = [];

export interface ManifestPermissionSlice {
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  [key: string]: unknown;
}

export function applyStoreHostPermissions<T extends ManifestPermissionSlice>(
  manifest: T,
  manifestVersion: 2 | 3,
): T & ManifestPermissionSlice {
  const stripSet = new Set<string>([...ALL_STORE_HOST_ORIGINS, ...RUNTIME_CONTENT_MATCHES]);

  if (manifestVersion === 3) {
    const baseHosts = (manifest.host_permissions ?? []).filter((entry) => !stripSet.has(entry));
    const optionalHosts = (manifest.optional_host_permissions ?? []).filter(
      (entry) => !stripSet.has(entry),
    );
    const { optional_host_permissions: _omitted, ...rest } = manifest;
    return {
      ...rest,
      host_permissions: [...new Set([...baseHosts, ...ALL_STORE_HOST_ORIGINS])],
      ...(optionalHosts.length > 0 ? { optional_host_permissions: optionalHosts } : {}),
    } as T & ManifestPermissionSlice;
  }

  const basePerms = (manifest.permissions ?? []).filter((entry) => !stripSet.has(entry));
  const optionalPerms = (manifest.optional_permissions ?? []).filter(
    (entry) => !stripSet.has(entry),
  );
  return {
    ...manifest,
    permissions: [...new Set([...basePerms, ...ALL_STORE_HOST_ORIGINS])],
    optional_permissions: optionalPerms,
  };
}

export function runtimeScriptForUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'www.gog.com') return 'content-scripts/gog.js';
    if (host === 'freebies.indiegala.com') return 'content-scripts/indiegala.js';
    if (host === 'www.indiegala.com') return 'content-scripts/indiegalaWheel.js';
    if (host === 'gaming.amazon.com' || host === 'luna.amazon.com' || isLunaRegionalHost(host)) {
      return 'content-scripts/primegaming.js';
    }
    if (host === 'account.microsoft.com' || host === 'www.microsoft.com') {
      return 'content-scripts/microsoft.js';
    }
    if (host === 'promo.legacygames.com' || host === 'legacygames.com') {
      return 'content-scripts/legacygames.js';
    }
    return null;
  } catch {
    return null;
  }
}
