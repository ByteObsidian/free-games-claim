import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { StoreId, type GameOffer } from '@/src/core/models.ts';
import {
  ACCESS_GROUP_ORIGINS,
  ALL_ACCESS_GROUPS,
  hasAccessFor,
  originsForRequest,
  type AccessGroup,
  type GatedToggleKey,
  type LunaRegionalHost,
} from '@/src/core/permissions.ts';
import {
  readStorage,
  removeStorage,
  subscribeStorage,
  writeStorage,
  type StorageSchema,
} from '@/src/core/storage.ts';
import { decorateEpicClaimStates, optimizeCardArtUrl } from '@/src/stores/epic/catalog.ts';

export function useLiveStorageValue<K extends keyof StorageSchema & string>(
  key: K,
  fallback: StorageSchema[K],
): StorageSchema[K] {
  const [value, setValue] = useState<StorageSchema[K]>(fallback);
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  const changedMeanwhileRef = useRef(false);

  useEffect(() => {
    let active = true;
    changedMeanwhileRef.current = false;

    const unsub = subscribeStorage(key, (next) => {
      if (!active) return;
      changedMeanwhileRef.current = true;
      setValue((next !== undefined ? next : fallbackRef.current) as StorageSchema[K]);
    });

    readStorage(key, fallbackRef.current)
      .then((initial) => {
        if (active && !changedMeanwhileRef.current) {
          setValue(initial);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unsub();
    };
  }, [key]);

  return value;
}

export function useStoredSetting<K extends keyof StorageSchema & string>(
  key: K,
  fallback: StorageSchema[K],
): [StorageSchema[K], (next: StorageSchema[K]) => void] {
  const [value, setValue] = useState<StorageSchema[K]>(fallback);
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  const touchedRef = useRef(false);

  useEffect(() => {
    let active = true;
    touchedRef.current = false;

    const unsub = subscribeStorage(key, (next) => {
      if (!active) return;
      touchedRef.current = true;
      setValue((next !== undefined ? next : fallbackRef.current) as StorageSchema[K]);
    });

    readStorage(key, fallbackRef.current)
      .then((initial) => {
        if (active && !touchedRef.current) {
          setValue(initial);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unsub();
    };
  }, [key]);

  const update = useCallback(
    (next: StorageSchema[K]) => {
      touchedRef.current = true;
      setValue(next);
      void writeStorage(key, next);
    },
    [key],
  );

  return [value, update];
}

export function useGrantedPermissions() {
  const [granted, setGranted] = useState<Set<AccessGroup>>(() => new Set(['epicStore']));
  const [failedToggle, setFailedToggle] = useState<GatedToggleKey | null>(null);

  const refresh = useCallback(() => {
    void (async () => {
      const next = new Set<AccessGroup>();
      await Promise.all(
        ALL_ACCESS_GROUPS.map(async (group) => {
          try {
            const ok = await browser.permissions.contains({
              origins: [...ACCESS_GROUP_ORIGINS[group]],
            });
            if (ok) next.add(group);
          } catch {
            if (group === 'epicStore') next.add(group);
          }
        }),
      );
      setGranted(next);
    })();
  }, []);

  useEffect(() => {
    refresh();
    browser.permissions?.onAdded?.addListener(refresh);
    browser.permissions?.onRemoved?.addListener(refresh);
    return () => {
      browser.permissions?.onAdded?.removeListener(refresh);
      browser.permissions?.onRemoved?.removeListener(refresh);
    };
  }, [refresh]);

  const isEffective = useCallback(
    (toggle: GatedToggleKey, storedFlag: boolean): boolean =>
      Boolean(storedFlag && hasAccessFor(toggle, granted)),
    [granted],
  );

  const toggleWithPermission = useCallback(
    async (
      toggle: GatedToggleKey,
      nextChecked: boolean,
      setter: (val: boolean) => void,
    ): Promise<void> => {
      setFailedToggle(null);
      if (!nextChecked) {
        setter(false);
        return;
      }
      if (hasAccessFor(toggle, granted)) {
        setter(true);
        return;
      }
      // Record the pending toggle without awaiting before permissions.request()
      // so browsers never drop transient user gesture activation.
      const savePending = writeStorage('pendingAccessRequest', {
        toggle,
        requestedAt: Date.now(),
      }).catch(() => undefined);
      try {
        const approved = await browser.permissions.request({
          origins: originsForRequest(toggle),
        });
        await savePending;
        if (approved) {
          await removeStorage('pendingAccessRequest').catch(() => undefined);
          refresh();
          setter(true);
        } else {
          await removeStorage('pendingAccessRequest').catch(() => undefined);
          setFailedToggle(toggle);
        }
      } catch {
        await savePending;
        await removeStorage('pendingAccessRequest').catch(() => undefined);
        setFailedToggle(toggle);
      }
    },
    [granted, refresh],
  );

  const requestRegionalLuna = useCallback(
    async (host: LunaRegionalHost) => {
      try {
        const ok = await browser.permissions.request({
          origins: [`https://${host}/*`],
        });
        if (ok) refresh();
      } catch {
        // User dismissed prompt
      }
    },
    [refresh],
  );

  return {
    granted,
    failedToggle,
    isEffective,
    toggleWithPermission,
    requestRegionalLuna,
  };
}

const EMPTY_GAMES: GameOffer[] = [];
const EMPTY_KEYS: string[] = [];

export function useAggregatedOffers(): GameOffer[] {
  const epicCheck = useLiveStorageValue('epicCheck', true);
  const steamCheck = useLiveStorageValue('steamCheck', true);
  const gogCheck = useLiveStorageValue('gogCheck', false);
  const indieGalaCheck = useLiveStorageValue('indieGalaCheck', false);
  const primeCheck = useLiveStorageValue('primeGamingCheck', false);

  const epicRaw = useLiveStorageValue('epicGames', EMPTY_GAMES);
  const epicClaimed = useLiveStorageValue('epicClaimed', EMPTY_KEYS);
  const epicUnavailable = useLiveStorageValue('epicUnavailable', EMPTY_KEYS);
  const steamGames = useLiveStorageValue('steamGames', EMPTY_GAMES);
  const gogGames = useLiveStorageValue('gogGames', EMPTY_GAMES);
  const indieGalaGames = useLiveStorageValue('indieGalaGames', EMPTY_GAMES);
  const primeGames = useLiveStorageValue('primeGamingGames', EMPTY_GAMES);
  const { isEffective } = useGrantedPermissions();

  return useMemo(() => {
    const combined: GameOffer[] = [];
    if (epicCheck !== false) {
      combined.push(
        ...decorateEpicClaimStates(
          epicRaw ?? [],
          new Set(epicClaimed ?? []),
          new Set(epicUnavailable ?? []),
        ),
      );
    }
    if (isEffective('primeGamingCheck', primeCheck === true)) {
      combined.push(...(primeGames ?? []));
    }
    if (steamCheck !== false) {
      combined.push(...(steamGames ?? []));
    }
    if (isEffective('gogCheck', gogCheck === true)) {
      combined.push(...(gogGames ?? []));
    }
    if (isEffective('indieGalaCheck', indieGalaCheck === true)) {
      combined.push(...(indieGalaGames ?? []));
    }
    return combined;
  }, [
    epicCheck,
    steamCheck,
    gogCheck,
    indieGalaCheck,
    primeCheck,
    epicRaw,
    epicClaimed,
    epicUnavailable,
    steamGames,
    gogGames,
    indieGalaGames,
    primeGames,
    isEffective,
  ]);
}

const SEEN_GAMES_LIMIT = 300;
const offerIdentity = (g: GameOffer) => `${g.platform}|${g.link}|${g.title}`;

export function useNewOfferTracker(offers: readonly GameOffer[]) {
  const [initialSeen, setInitialSeen] = useState<Set<string> | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    readStorage('seenGames', null)
      .then((stored) => {
        if (!active) return;
        loadedRef.current = true;
        if (Array.isArray(stored)) {
          setInitialSeen(new Set(stored));
        } else {
          setInitialSeen(null);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loadedRef.current || offers.length === 0) return;
    void readStorage('seenGames', null).then((stored) => {
      const prev = Array.isArray(stored) ? stored : [];
      const prevSet = new Set(prev);
      const additions = offers
        .filter((g) => !g.future)
        .map(offerIdentity)
        .filter((k) => !prevSet.has(k));
      if (stored === null || additions.length > 0) {
        void writeStorage('seenGames', [...additions, ...prev].slice(0, SEEN_GAMES_LIMIT));
      }
    });
  }, [offers]);

  return useMemo(() => {
    const isNew = (g: GameOffer): boolean =>
      Boolean(initialSeen && !g.future && !initialSeen.has(offerIdentity(g)));
    const count = initialSeen ? offers.filter(isNew).length : 0;
    return { isNew, count };
  }, [offers, initialSeen]);
}

export function usePreloadCardArt(offers: readonly GameOffer[]): void {
  useEffect(() => {
    for (const offer of offers.slice(0, 12)) {
      const url = optimizeCardArtUrl(offer.img);
      if (url && !url.startsWith('/')) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
  }, [offers]);
}

export function usePickableStores(): ReadonlySet<StoreId> {
  const epicCheck = useLiveStorageValue('epicCheck', true);
  const steamCheck = useLiveStorageValue('steamCheck', true);
  const gogCheck = useLiveStorageValue('gogCheck', false);
  const indieGalaCheck = useLiveStorageValue('indieGalaCheck', false);
  const { isEffective } = useGrantedPermissions();

  return useMemo(() => {
    const set = new Set<StoreId>();
    if (epicCheck !== false) set.add(StoreId.Epic);
    if (steamCheck !== false) set.add(StoreId.Steam);
    if (isEffective('gogCheck', gogCheck === true)) set.add(StoreId.GOG);
    if (isEffective('indieGalaCheck', indieGalaCheck === true)) set.add(StoreId.IndieGala);
    return set;
  }, [epicCheck, steamCheck, gogCheck, indieGalaCheck, isEffective]);
}
