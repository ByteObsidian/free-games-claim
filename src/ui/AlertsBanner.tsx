import { StoreId } from '@/src/core/models.ts';
import { isLunaRegionalHost } from '@/src/core/permissions.ts';
import { EPIC_LOGIN_URL } from '@/src/stores/epic/catalog.ts';
import { GOG_LOGIN_URL } from '@/src/stores/gog/adapter.ts';
import { INDIEGALA_LOGIN_URL } from '@/src/stores/indiegala/adapter.ts';
import { primeLoginUrl } from '@/src/stores/prime/luna.ts';
import { STEAM_LOGIN_URL } from '@/src/stores/steam/catalog.ts';
import { useGrantedPermissions, useLiveStorageValue } from './hooks.ts';
import { VectorIcon } from './Icons.tsx';

export function storeSignInUrl(store: StoreId, regionalHost?: string | null): string {
  switch (store) {
    case StoreId.Epic:
      return EPIC_LOGIN_URL;
    case StoreId.Steam:
      return STEAM_LOGIN_URL;
    case StoreId.GOG:
      return GOG_LOGIN_URL;
    case StoreId.IndieGala:
      return INDIEGALA_LOGIN_URL;
    case StoreId.Prime:
      return primeLoginUrl(regionalHost);
  }
}

export function AlertsBanner() {
  const epicOn = useLiveStorageValue('epicCheck', true) !== false;
  const steamOn = useLiveStorageValue('steamCheck', true) !== false;
  const gogFlag = useLiveStorageValue('gogCheck', false) === true;
  const igFlag = useLiveStorageValue('indieGalaCheck', false) === true;
  const primeFlag = useLiveStorageValue('primeGamingCheck', false) === true;

  const epicLogin = useLiveStorageValue('epicLoggedIn', null);
  const steamLogin = useLiveStorageValue('steamLoggedIn', null);
  const gogLogin = useLiveStorageValue('gogLoggedIn', null);
  const igLogin = useLiveStorageValue('indieGalaLoggedIn', null);
  const primeLogin = useLiveStorageValue('primeGamingLoggedIn', null);
  const regionalHost = useLiveStorageValue('primeGamingRegionalHost', null);

  const { granted, isEffective, requestRegionalLuna } = useGrantedPermissions();

  const signedOut: StoreId[] = [];
  if (epicOn && epicLogin === false) signedOut.push(StoreId.Epic);
  if (steamOn && steamLogin === false) signedOut.push(StoreId.Steam);
  if (isEffective('gogCheck', gogFlag) && gogLogin === false) signedOut.push(StoreId.GOG);
  if (isEffective('indieGalaCheck', igFlag) && igLogin === false) signedOut.push(StoreId.IndieGala);
  if (isEffective('primeGamingCheck', primeFlag) && primeLogin === false) {
    signedOut.push(StoreId.Prime);
  }

  const missingRegional =
    isEffective('primeGamingCheck', primeFlag) &&
    isLunaRegionalHost(regionalHost) &&
    !granted.has(regionalHost)
      ? regionalHost
      : null;

  if (signedOut.length === 0 && !missingRegional) return null;

  return (
    <ul className="alerts-banner">
      {signedOut.map((store) => (
        <li key={store}>
          <VectorIcon name="warning" className="alert-icon" />
          <span>
            <strong translate="no">{store}</strong> is signed out, so its giveaways cannot be claimed.{' '}
            <a
              href={storeSignInUrl(store, regionalHost)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Log in
            </a>
          </span>
        </li>
      ))}
      {missingRegional && (
        <li>
          <VectorIcon name="warning" className="alert-icon" />
          <span>
            Amazon redirects Prime Gaming to <strong translate="no">{missingRegional}</strong>.{' '}
            <button
              type="button"
              className="inline-action-btn"
              onClick={() => void requestRegionalLuna(missingRegional)}
            >
              Allow access
            </button>
          </span>
        </li>
      )}
    </ul>
  );
}
