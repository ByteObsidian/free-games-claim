import { describe, expect, it } from 'vitest';
import {
  epicProductKey,
  epicRetryCooldownMs,
  isEpicAccountAuthenticated,
  optimizeCardArtUrl,
  parseEpicMobileDiscover,
  parseEpicPromotionsPayload,
  parseEpicSalesPage,
  probeEpicSession,
} from '@/src/stores/epic/catalog.ts';
import { collectSameOriginFrames } from '@/src/core/dom.ts';
import {
  checkoutFrameDocs,
  classifyEpicProductPage,
  classifyPriceCell,
  confirmStillFreeBeforeClick,
  detectEpicPurchaseComplete,
  evaluateCheckoutOrder,
  findUnsafePostClickCheckoutReason,
} from '@/src/stores/epic/checkout.ts';
import { parseGogHomepageGiveaway, sendGogClaimRequest } from '@/src/stores/gog/adapter.ts';
import {
  extractIndieGalaProductUuid,
  parseIndieGalaFreebiesHtml,
  parseIndieGalaLibraryGifts,
} from '@/src/stores/indiegala/adapter.ts';
import { PRIME_REDEEM_CODE_REGEX } from '@/src/stores/prime/claimsDom.ts';
import {
  detectPrimeExternalStore,
  extractLunaCsrfToken,
  parsePrimeFreeGamesGraphql,
} from '@/src/stores/prime/luna.ts';
import { buildRedeemHandoffUrl, readRedeemHandoffParams } from '@/src/stores/redeemers/handoff.ts';
import {
  evaluateLegacyLandingPage,
  normalizeLegacyEmail,
} from '@/src/stores/redeemers/legacy.ts';
import {
  classifySteamKeyDom,
  extractFreeSubIdFromProductDom,
} from '@/src/stores/steam/actions.ts';
import {
  evaluateSkipRules,
  parseSteamAiDisclosures,
  parseSteamSearchHtml,
} from '@/src/stores/steam/catalog.ts';
import { StoreId } from '@/src/core/models.ts';

function docFromHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('Epic Games catalog, multi-language page states, and zero-price checkout guard', () => {
  it('parses current and upcoming promotions, strips /home slugs, and resizes CDN images', () => {
    const parsed = parseEpicPromotionsPayload({
      data: {
        Catalog: {
          searchStore: {
            elements: [
              {
                title: 'Control',
                productSlug: 'control/home',
                keyImages: [{ type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/control.jpg' }],
                price: { totalPrice: { discountPrice: 0, originalPrice: 2999 } },
                promotions: {
                  promotionalOffers: [
                    {
                      promotionalOffers: [
                        { startDate: '2026-12-18T16:00:00Z', endDate: '2026-12-25T16:00:00Z' },
                      ],
                    },
                  ],
                },
              },
              {
                title: 'Outer Wilds',
                catalogNs: { mappings: [{ pageSlug: 'outer-wilds' }] },
                price: { totalPrice: { discountPrice: 2499, originalPrice: 2499 } },
                promotions: {
                  upcomingPromotionalOffers: [
                    {
                      promotionalOffers: [
                        {
                          startDate: '2026-12-25T16:00:00Z',
                          endDate: '2027-01-01T16:00:00Z',
                          discountSetting: { discountPercentage: 0 },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    });

    expect(parsed.current).toHaveLength(1);
    expect(parsed.current[0].link).toBe('https://store.epicgames.com/en-US/p/control');
    expect(epicProductKey(parsed.current[0].link)).toBe('p/control');
    expect(optimizeCardArtUrl(parsed.current[0].img)).toBe(
      'https://cdn1.epicgames.com/control.jpg?resize=1&w=640&quality=high',
    );
    expect(parsed.upcoming).toHaveLength(1);
    expect(parsed.upcoming[0].future).toBe(true);
  });

  it('probes Epic session via id/api/account safely across 200 JSON and 401 responses', async () => {
    expect(isEpicAccountAuthenticated({ id: 'abc123', displayName: 'Player' })).toBe(true);
    expect(isEpicAccountAuthenticated({ account: { accountId: 'xyz' } })).toBe(true);
    expect(isEpicAccountAuthenticated({})).toBe(false);
    expect(
      await probeEpicSession(
        async () => new Response(JSON.stringify({ id: 'abc123', displayName: 'Player' }), { status: 200 }),
      ),
    ).toBe(true);
    expect(await probeEpicSession(async () => new Response('', { status: 401 }))).toBe(false);
  });

  it('filters 100%-off GraphQL sales to paid base games/bundles, excluding mobile slugs and marking country blacklists', () => {
    const sales = parseEpicSalesPage(
      {
        data: {
          Catalog: {
            searchStore: {
              paging: { total: 3 },
              elements: [
                {
                  title: 'Publisher Sale Game',
                  offerType: 'BASE_GAME',
                  countriesBlacklist: ['DE', 'BR'],
                  offerMappings: [{ pageSlug: 'pub-sale' }],
                  price: { totalPrice: { discountPrice: 0, originalPrice: 1999 } },
                },
                {
                  title: 'Free To Play Title',
                  offerType: 'BASE_GAME',
                  offerMappings: [{ pageSlug: 'f2p-game' }],
                  price: { totalPrice: { discountPrice: 0, originalPrice: 0 } },
                },
                {
                  title: 'Mobile Bleed',
                  offerType: 'BASE_GAME',
                  offerMappings: [{ pageSlug: 'mobile-game-android-1a2b3c' }],
                  price: { totalPrice: { discountPrice: 0, originalPrice: 499 } },
                },
              ],
            },
          },
        },
      },
      'de',
    );

    expect(sales.offers).toHaveLength(1);
    expect(sales.offers[0].title).toBe('Publisher Sale Game');
    expect(sales.offers[0].unavailable).toBe(true);
  });

  it('parses Epic mobile discover freeGame offers and shortens retry interval within 24h of expiry', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const mobile = parseEpicMobileDiscover(
      {
        data: [
          {
            type: 'freeGame',
            offers: [
              {
                content: {
                  title: 'Bloons TD 6',
                  mapping: { slug: 'bloons-td-6-android-abcdef' },
                  purchase: [
                    {
                      purchaseType: 'Claim',
                      purchaseStateEffectiveDate: '2026-12-18T16:00:00Z',
                      discount: { discountEndDate: '2026-12-25T16:00:00Z' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      'android',
      now,
    );
    expect(mobile).toHaveLength(1);
    expect(mobile[0].title).toBe('Bloons TD 6 (Android)');
    expect(
      epicRetryCooldownMs({ endDate: '2026-12-20T20:00:00Z' }, now.getTime()),
    ).toBe(3 * 60 * 60 * 1000);
  });

  it('detects translated Epic buy buttons and distinguishes region gates from temporary error gates', () => {
    const turkishGet = docFromHtml(
      '<egs-navigation isloggedin="true"></egs-navigation><button data-testid="purchase-cta-button">Al</button>',
    );
    expect(classifyEpicProductPage(turkishGet).kind).toBe('get');

    const ptRegionGate = docFromHtml(
      '<egs-navigation isloggedin="true"></egs-navigation><section data-testid="content-gate"><p>Este conteúdo está indisponível no momento em sua plataforma ou região.</p></section>',
    );
    expect(classifyEpicProductPage(ptRegionGate).kind).toBe('unavailable');

    const ptErrorGate = docFromHtml(
      '<egs-navigation isloggedin="true"></egs-navigation><section data-testid="content-gate"><p>Este conteúdo está indisponível no momento.</p></section>',
    );
    expect(classifyEpicProductPage(ptErrorGate).kind).toBe('pageError');
  });

  it('enforces the zero-price checkout guard: accepts 0.00 free orders, ignores IP addresses outside Total rows, and blocks paid totals or Pay Now buttons', () => {
    expect(classifyPriceCell('€0.00')).toBe('free');
    expect(classifyPriceCell('TRY 0,00')).toBe('free');
    expect(classifyPriceCell('€3.99')).toBe('paid');
    expect(classifyPriceCell('IP Address: 203.0.113.73')).toBeNull();

    const freeTurkishCheckout = docFromHtml(`
      <div><span>IP Address: 203.0.113.73</span></div>
      <div><span>Total</span><span>TRY 0,00</span></div>
      <button>Kütüphaneye ekle</button>
    `);
    const freeReading = evaluateCheckoutOrder([freeTurkishCheckout]);
    expect(freeReading.kind).toBe('free');

    const paidCheckoutWithDisabledPayNow = docFromHtml(`
      <div><span>Total</span><span>€3.99</span></div>
      <button disabled>Pay Now</button>
    `);
    const paidReading = evaluateCheckoutOrder([paidCheckoutWithDisabledPayNow]);
    expect(paidReading.kind).toBe('notYet');
    if (paidReading.kind === 'notYet') {
      expect(paidReading.paidLabel).toBe('pay now');
      expect(paidReading.paidTotal).toBe('€3.99');
    }
  });

  it('allows Place Order only with a confirmed zero Total row and blocks unverified or non-zero totals', () => {
    const freePlaceOrderDoc = docFromHtml(`
      <div><span>Order Total</span><span>$0.00</span></div>
      <button>Place Order</button>
    `);
    const freeReading = evaluateCheckoutOrder([freePlaceOrderDoc]);
    expect(freeReading.kind).toBe('free');
    if (freeReading.kind === 'free') {
      expect(freeReading.via).toBe('conditionalOrder');
      expect(confirmStillFreeBeforeClick([freePlaceOrderDoc], freeReading.button)).toBe(true);
    }

    const disabledPlaceOrderStillZero = docFromHtml(`
      <div><span>Total</span><span>$0.00</span></div>
      <button disabled>Place Order</button>
    `);
    expect(findUnsafePostClickCheckoutReason([disabledPlaceOrderStillZero])).toBeNull();

    const unverifiedPlaceOrderDoc = docFromHtml(`
      <div><span>Summary loading...</span></div>
      <button>Place Order</button>
    `);
    const unverifiedReading = evaluateCheckoutOrder([unverifiedPlaceOrderDoc]);
    expect(unverifiedReading.kind).toBe('notYet');
    if (unverifiedReading.kind === 'notYet') {
      expect(unverifiedReading.paidLabel).toBe('place order');
      expect(unverifiedReading.confirmedZeroTotal).toBe(false);
    }
    expect(findUnsafePostClickCheckoutReason([unverifiedPlaceOrderDoc])).toBe(
      'unverified-order-button',
    );

    const mixedTotalsDoc = docFromHtml(`
      <div><span>Total</span><span>$0.00</span></div>
      <div><span>Order Total</span><span>$9.99</span></div>
      <button>Place Order</button>
    `);
    expect(evaluateCheckoutOrder([mixedTotalsDoc]).kind).toBe('notYet');
    expect(findUnsafePostClickCheckoutReason([mixedTotalsDoc])).toBe('paid-total');

    const zeroTotalWithPayNow = docFromHtml(`
      <div><span>Total</span><span>$0.00</span></div>
      <button>Pay Now</button>
      <button>Place Order</button>
    `);
    expect(evaluateCheckoutOrder([zeroTotalWithPayNow]).kind).toBe('notYet');
    expect(findUnsafePostClickCheckoutReason([zeroTotalWithPayNow])).toBe('paid-button');
  });

  it('handles top-level /purchase checkout docs, disabled Get buttons, shadow-root frames, and innerText-only completion', () => {
    const disabledGet = docFromHtml(
      '<egs-navigation isloggedin="true"></egs-navigation><button data-testid="purchase-cta-button" disabled>Get</button>',
    );
    expect(classifyEpicProductPage(disabledGet).kind).toBe('loading');

    const productDoc = docFromHtml('<div>Product</div>');
    Object.defineProperty(productDoc, 'location', {
      value: { protocol: 'https:', pathname: '/en-US/p/control' },
    });
    expect(checkoutFrameDocs([productDoc], productDoc)).toEqual([]);

    const topPurchaseDoc = docFromHtml('<div><span>Total</span><span>$0.00</span></div>');
    Object.defineProperty(topPurchaseDoc, 'location', {
      value: { protocol: 'https:', pathname: '/en-US/purchase' },
    });
    expect(checkoutFrameDocs([topPurchaseDoc], topPurchaseDoc)).toEqual([topPurchaseDoc]);

    const scriptOnlyDoc = docFromHtml(
      '<script>window.msgs = "Thank you for your order";</script><div>Processing...</div>',
    );
    Object.defineProperty(scriptOnlyDoc.body, 'innerText', {
      value: 'Processing...',
      configurable: true,
    });
    expect(detectEpicPurchaseComplete(scriptOnlyDoc, [scriptOnlyDoc], 0)).toBeNull();

    const confirmedDoc = docFromHtml('<div>Thank you for your order!</div>');
    Object.defineProperty(confirmedDoc.body, 'innerText', {
      value: 'Thank you for your order!',
      configurable: true,
    });
    expect(detectEpicPurchaseComplete(confirmedDoc, [confirmedDoc], 0)).toBe('confirmed');

    const hostDoc = docFromHtml('<div id="host"></div>');
    const host = hostDoc.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    const innerFrame = hostDoc.createElement('iframe');
    const innerDoc = docFromHtml('<div>Shadow frame</div>');
    Object.defineProperty(innerFrame, 'contentDocument', { value: innerDoc });
    shadow.appendChild(innerFrame);
    expect(collectSameOriginFrames(hostDoc)).toEqual([innerDoc]);
  });
});

describe('Steam search, skip filters, free-license extraction, and key activation', () => {
  it('excludes priced search rows while keeping free-to-keep rows and extracting tags/country', () => {
    const parsed = parseSteamSearchHtml(`
      <div id="global_actions"><span id="account_pulldown">User</span></div>
      <div id="application_config" data-config='{"COUNTRY":"DE"}'></div>
      <div id="search_result_container">
        <a class="search_result_row" href="https://store.steampowered.com/app/400/Portal/?snr=1" data-ds-tagids="[1664,9]" data-ds-descids="[2]">
          <span class="title">Portal</span>
          <div data-price-final="0"></div>
        </a>
        <a class="search_result_row" href="https://store.steampowered.com/app/24010/Train_Sim/" data-ds-tagids="[599]">
          <span class="title">Train Simulator Classic</span>
          <div data-price-final="2999"></div>
        </a>
      </div>
    `);

    expect(parsed.loggedIn).toBe(true);
    expect(parsed.country).toBe('DE');
    expect(parsed.games).toHaveLength(1);
    expect(parsed.games[0].link).toBe('https://store.steampowered.com/app/400/Portal/');
    expect(parsed.games[0].traits?.tagIds).toEqual([1664, 9]);
  });

  it('evaluates Steam AI disclosure, mature content, rating, and tag skip rules without skipping unknown traits', () => {
    const disclosures = parseSteamAiDisclosures({
      response: {
        store_items: [
          {
            success: 1,
            appid: 100,
            extra_details: { content_survey_ai_notes: 'AI generated art assets.' },
          },
        ],
      },
    });
    expect(disclosures.get(100)).toBe(true);

    expect(
      evaluateSkipRules(
        {
          platform: StoreId.Steam,
          traits: { aiDisclosure: true, contentDescriptorIds: [], tagIds: [] },
        },
        { aiDisclosed: true, mature: false, minPositivePercent: null, tags: [] },
      ),
    ).toEqual({ rule: 'ai' });

    expect(
      evaluateSkipRules(
        { platform: StoreId.Steam, traits: undefined },
        { aiDisclosed: true, mature: true, minPositivePercent: 80, tags: ['horror'] },
      ),
    ).toBeNull();
  });

  it('extracts -100% addToCart subId and classifies Steam key activation outcomes', () => {
    const prodDoc = docFromHtml(`
      <div class="game_area_purchase_game">
        <div class="game_purchase_action_bg"><div class="discount_pct">-100%</div></div>
        <div class="btn_addtocart"><a href="javascript:addToCart(98765);">Add to Account</a></div>
      </div>
    `);
    expect(extractFreeSubIdFromProductDom(prodDoc)).toEqual({ kind: 'found', subId: 98765 });

    const ownedKeyDoc = docFromHtml(
      '<div id="error_display">This Steam account already owns the product(s) associated with this activation code.</div>',
    );
    expect(classifySteamKeyDom(ownedKeyDoc)?.outcome).toBe('owned');
  });
});

describe('GOG, IndieGala, Prime Gaming / Luna, and Code Redeemers', () => {
  it('parses GOG store-state giveaways and uses GET for /giveaway/claim', async () => {
    const endDate = new Date(Date.now() + 86_400_000).toISOString();
    const gogHtml = `
      <script id="gogcom-store-state" type="application/json">
        ${JSON.stringify({
          '/v1/pages/home': {
            body: { sections: [{ sectionType: 'GIVEAWAY_SECTION', sectionId: 'give-1' }] },
          },
          '/v1/sections/give-1': {
            body: {
              properties: {
                endDate,
                product: { slug: 'dredge', title: 'DREDGE', coverHorizontal: 'https://images.gog.com/dredge.jpg' },
              },
            },
          },
        })}
      </script>
    `;
    const giveaway = parseGogHomepageGiveaway(gogHtml);
    expect(giveaway?.title).toBe('DREDGE');
    expect(giveaway?.link).toBe('https://www.gog.com/en/game/dredge');

    let usedMethod = '';
    const res = await sendGogClaimRequest(async (_url, init) => {
      usedMethod = init?.method ?? 'GET';
      return new Response('{}', { status: 200 });
    });
    expect(usedMethod).toBe('GET');
    expect(res).toBe('claimed');
  });

  it('parses IndieGala freebies, product UUIDs, and library gift items', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const ig = parseIndieGalaFreebiesHtml(`
      <div class="header-top-user"><span>Player</span></div>
      <div class="products-col-inner">
        <a class="fit-click" href="https://freebies.indiegala.com/syberia"></a>
        <div class="product-title">Syberia</div>
        <img data-img-src="https://www.indiegala.com/imgs/devs/freebies/products/${uuid}/main.jpg" />
      </div>
    `);
    expect(ig.loggedIn).toBe(true);
    expect(ig.games).toHaveLength(1);
    expect(extractIndieGalaProductUuid(ig.games[0].img)).toBe(uuid);

    const gifts = parseIndieGalaLibraryGifts(`
      <div class="profile-private-page-library-tab-gameplay">
        <div class="profile-private-page-library-gift-item">
          <a href="/gift-bundle/999">Gift</a>
          <div class="profile-private-page-library-gift-title-item"><i class="fa-unlock"></i><span>pass123</span></div>
        </div>
      </div>
    `);
    expect(gifts).toEqual([{ url: 'https://www.indiegala.com/gift-bundle/999', password: 'pass123' }]);
  });

  it('parses Luna CSRF + PrimeFreeGames GraphQL, external stores, and code handoffs', () => {
    expect(
      extractLunaCsrfToken('<input type="hidden" name="csrf-key" value="tok_abc123" />'),
    ).toBe('tok_abc123');

    const lookup = parsePrimeFreeGamesGraphql(
      {
        data: {
          currentUser: { isSignedIn: true, isAmazonPrime: true, isTwitchPrime: false },
          games: {
            items: [
              {
                assets: {
                  title: 'BioShock Remastered',
                  externalClaimLink: 'https://gaming.amazon.com/bioshock-gog/dp/amzn1.pg.item.1',
                },
                offers: [
                  {
                    offerSelfConnection: {
                      eligibility: { offerState: 'LIVE', isClaimed: false, canClaim: true },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
      'https://luna.amazon.de',
    );

    expect(lookup.status).toBe('ready');
    expect(lookup.candidates[0].externalStore).toBe('GOG');
    expect(lookup.candidates[0].offer.link).toBe(
      'https://luna.amazon.de/claims/bioshock-gog/dp/amzn1.pg.item.1',
    );
    expect(detectPrimeExternalStore(lookup.candidates[0].offer.link)).toBe('GOG');

    expect('7K2Q1-MX4D2-PN8R3-W3ZT4-9ABCDCopy code'.match(PRIME_REDEEM_CODE_REGEX)?.[0]).toBe(
      '7K2Q1-MX4D2-PN8R3-W3ZT4-9ABCD',
    );

    const handoffUrl = buildRedeemHandoffUrl('https://www.gog.com/en/redeem', 'ABC123DEF456', 'BioShock');
    expect(readRedeemHandoffParams(new URL(handoffUrl).search, 'Fallback')).toEqual({
      code: 'ABC123DEF456',
      title: 'BioShock',
    });

    expect(normalizeLegacyEmail(' player@example.com ')).toBe('player@example.com');
    expect(normalizeLegacyEmail('not-an-email')).toBeNull();
    expect(
      evaluateLegacyLandingPage(
        'https://legacygames.com/amazon-luna-x-legacy-games-deal',
        docFromHtml('<h2>Thanks for redeeming your Amazon Luna code!</h2>'),
      ),
    ).toEqual({ status: 'redeemed' });
  });
});
