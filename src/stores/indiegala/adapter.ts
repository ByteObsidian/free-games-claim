import { parse as parseHtml } from 'node-html-parser';
import {
  ensureStoreResponse,
  NetworkFailureError,
  requestWithRetry,
} from '@/src/core/http.ts';
import { StoreId, type GameOffer, type WheelPrizeRecord } from '@/src/core/models.ts';

export const INDIEGALA_FREEBIES_URL = 'https://freebies.indiegala.com/';
export const INDIEGALA_WHEEL_URL = 'https://www.indiegala.com/';
export const INDIEGALA_LIBRARY_URL = 'https://www.indiegala.com/library';
export const INDIEGALA_LOGIN_URL = 'https://www.indiegala.com/login';

const PRODUCT_UUID_REGEX = /\/imgs\/devs\/freebies\/products\/([0-9a-f-]{36})\//i;

export function extractIndieGalaSlug(url: string): string {
  try {
    const parsed = new URL(url, INDIEGALA_FREEBIES_URL);
    if (parsed.origin !== 'https://freebies.indiegala.com') return '';
    const cleaned = parsed.pathname.replace(/^\/+|\/+$/g, '');
    return cleaned && !cleaned.includes('/') ? cleaned : '';
  } catch {
    return '';
  }
}

export function extractIndieGalaProductUuid(source: string): string | null {
  const match = source.match(PRODUCT_UUID_REGEX);
  return match ? match[1] : null;
}

export function readIndieGalaLoginFromDom(doc: Document): boolean | null {
  const host = doc.location?.hostname ?? '';
  if (host === 'freebies.indiegala.com') {
    const userHeader = doc.querySelector('.header-top-user');
    if (!userHeader) return null;
    return !userHeader.querySelector('.header-top-notlogged');
  }
  if (host === 'www.indiegala.com') {
    return doc.querySelector('#main-menu-user > .logged') ? true : null;
  }
  return null;
}

export function parseIndieGalaFreebiesHtml(html: string): {
  games: GameOffer[];
  loggedIn: boolean | null;
} {
  const root = parseHtml(html);
  const userHeader = root.querySelector('.header-top-user');
  const loggedIn = userHeader ? !userHeader.querySelector('.header-top-notlogged') : null;

  const games: GameOffer[] = [];
  for (const card of root.querySelectorAll('.products-col-inner')) {
    const linkEl = card.querySelector('a.fit-click');
    const href = linkEl?.getAttribute('href') ?? '';
    const slug = extractIndieGalaSlug(href);
    const title = card.querySelector('.product-title')?.text.trim() ?? '';
    if (!slug || !title) continue;

    const rawImg = card.querySelector('img')?.getAttribute('data-img-src') ?? '';
    const img = rawImg
      ? new URL(rawImg, INDIEGALA_FREEBIES_URL).toString()
      : '/icon/128.png';

    games.push({
      title,
      platform: StoreId.IndieGala,
      link: `https://freebies.indiegala.com/${slug}`,
      img,
    });
  }

  return { games, loggedIn };
}

export async function fetchIndieGalaCatalog(
  fetchImpl: typeof fetch = fetch,
): Promise<{ games: GameOffer[]; loggedIn: boolean | null }> {
  const res = await requestWithRetry(INDIEGALA_FREEBIES_URL, {
    credentials: 'include',
    fetchImpl,
  });
  // IndieGala serves HTTP 404 during site maintenance outages
  if (res.status === 404) {
    throw new NetworkFailureError('IndieGala freebies page returned 404 (site unavailable)');
  }
  ensureStoreResponse(res, 'IndieGala freebies');
  return parseIndieGalaFreebiesHtml(await res.text());
}

export function decorateIndieGalaClaimed(
  games: readonly GameOffer[],
  claimedSlugs: ReadonlySet<string>,
): GameOffer[] {
  return games.map((g) =>
    claimedSlugs.has(extractIndieGalaSlug(g.link)) ? { ...g, claimed: true } : g,
  );
}

export async function sendIndieGalaClaimAjax(
  productId: string,
  slug: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'claimed' | 'already-claimed' | 'signed-out' | 'unauthorized' | 'failed'> {
  try {
    const url = `https://freebies.indiegala.com/developers/ajax/add-to-library/${productId}/${slug}/freebies`;
    const res = await fetchImpl(url, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRFToken': csrfToken,
        'X-CSRF-Token': csrfToken,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    if (!res.ok) return 'failed';

    const payload = (await res.json()) as { status?: string };
    if (payload.status === 'ok') return 'claimed';
    if (payload.status === 'added') return 'already-claimed';
    if (payload.status === 'login') return 'signed-out';
    return 'failed';
  } catch {
    return 'failed';
  }
}

export function readWheelSpinPrize(doc: Document, now: Date = new Date()): WheelPrizeRecord | null {
  const container = doc.querySelector('.fortune-wheel-results');
  if (!container) return null;
  const label = container.querySelector('h4 span:last-child')?.textContent?.trim() ?? '';
  if (!label) return null;
  const text = container.querySelector('p')?.textContent?.trim() ?? '';
  return { label, text, wonAt: now.toISOString() };
}

export function isWheelPrizeSettled(doc: Document): boolean {
  const container = doc.querySelector('.fortune-wheel-results');
  return Boolean(container && !container.classList.contains('display-none'));
}

export function isSteamKeyWheelPrize(label: string): boolean {
  return /steam\s*key/i.test(label);
}

export interface IndieGalaLibraryGift {
  url: string;
  password: string | null;
}

export function parseIndieGalaLibraryGifts(html: string): IndieGalaLibraryGift[] | null {
  const root = parseHtml(html);
  const gameplayTab = root.querySelector('.profile-private-page-library-tab-gameplay');
  if (!gameplayTab) return null;

  const gifts: IndieGalaLibraryGift[] = [];
  for (const item of gameplayTab.querySelectorAll('.profile-private-page-library-gift-item')) {
    const href = item.querySelector('a[href*="/gift-bundle/"]')?.getAttribute('href');
    if (!href) continue;
    const url = new URL(href, 'https://www.indiegala.com').toString();

    let password: string | null = null;
    for (const titleItem of item.querySelectorAll('.profile-private-page-library-gift-title-item')) {
      if (titleItem.querySelector('.fa-unlock')) {
        password = titleItem.querySelector('span')?.text.trim() || null;
        break;
      }
    }
    gifts.push({ url, password });
  }
  return gifts;
}

export async function fetchIndieGalaLibraryGifts(
  fetchImpl: typeof fetch = fetch,
): Promise<IndieGalaLibraryGift[] | null> {
  try {
    const res = await requestWithRetry(INDIEGALA_LIBRARY_URL, {
      credentials: 'include',
      fetchImpl,
    });
    if (!res.ok) return null;
    return parseIndieGalaLibraryGifts(await res.text());
  } catch {
    return null;
  }
}

export function readGiftBundleSerialKeys(
  doc: Document,
): Array<{ title: string; key: string | null; isSteam: boolean }> {
  const results: Array<{ title: string; key: string | null; isSteam: boolean }> = [];
  for (const box of doc.querySelectorAll('.profile-private-page-library-key-cont')) {
    const titleEl = box.querySelector('.profile-private-page-library-title-row-full');
    const title =
      (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim() || 'IndieGala Gift';
    const serialInput = box.querySelector<HTMLInputElement>(
      'input.profile-private-page-library-key-serial',
    );
    const key = serialInput?.value.trim() || null;
    const isSteam = box.querySelector('.fa-steam') !== null;
    results.push({ title, key, isSteam });
  }
  return results;
}
