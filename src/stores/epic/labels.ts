export function normalizeStoreText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

function labelSet(entries: readonly string[]): ReadonlySet<string> {
  return new Set(entries.map(normalizeStoreText));
}

function phraseList(entries: readonly string[]): readonly string[] {
  return entries.map(normalizeStoreText);
}

export const EPIC_LABELS = {
  get: labelSet([
    'Get',
    'اقتناء',
    'Holen',
    'Obtener',
    'Obtenir',
    'Ottieni',
    '入手',
    '받기',
    'Zdobądź',
    'Obter',
    'Получить',
    'ดาวน์โหลด',
    'Al',
    '获取',
    '獲取',
  ]),
  owned: labelSet([
    'In Library',
    'في المكتبة',
    'In der Bibliothek',
    'In Bibliothek',
    'En la biblioteca',
    'En biblioteca',
    'Dans la bibliothèque',
    'Nella libreria',
    'ライブラリに所有',
    '라이브러리에 있음',
    'W bibliotece',
    'Na Biblioteca',
    'В библиотеке',
    'ในไลบรารี',
    'Kütüphanede',
    '已在库中',
    '在收藏庫中',
  ]),
  loading: labelSet([
    'Loading',
    'جارٍ التحميل',
    'Wird geladen',
    'Cargando',
    'Chargement',
    'Caricamento in corso',
    'ロード中',
    '불러오는 중',
    'Ładowanie',
    'Carregando',
    'Загрузка',
    'กำลังโหลด',
    'Yükleniyor',
    '正在载入',
    '正在載入',
  ]),
  buyNow: labelSet([
    'Buy Now',
    'اشترِ الآن',
    'Jetzt kaufen',
    'Comprar ahora',
    'Cómpralo ya',
    'Acheter',
    'Compra ora',
    '今すぐ購入',
    '지금 구매',
    'Kup teraz',
    'Compre agora',
    'Купить сейчас',
    'ซื้อเลยตอนนี้',
    'Hemen Kap',
    '立即购买',
    '立即購買',
  ]),
  deviceUnsupported: phraseList([
    'not supported',
    'not compatible',
    'الجهاز غير مدعوم',
    'هذا المنتج غير متوافق مع جهازك الحالي',
    'Gerät wird nicht unterstützt',
    'Dieses Produkt ist mit deinem aktuellen Gerät nicht kompatibel',
    'Dispositivo no compatible',
    'Este producto no es compatible con tu dispositivo actual',
    'Appareil non compatible',
    "Ce produit n'est pas compatible avec votre appareil",
    'Dispositivo non supportato',
    'Questo prodotto non è compatibile col dispositivo che stai utilizzando',
    'デバイスはサポートされていません',
    'この製品はご利用のデバイスに対応していません',
    '지원되지 않는 기기',
    '이 제품은 해당 기기와 호환되지 않습니다',
    'Urządzenie nie jest obsługiwane',
    'Ten produkt nie jest kompatybilny z używanym przez Ciebie urządzeniem',
    'Dispositivo incompatível',
    'Este produto não é compatível com seu dispositivo atual',
    'Устройство не поддерживается',
    'Этот продукт несовместим с вашим текущим устройством',
    'อุปกรณ์ไม่รองรับ',
    'อุปกรณ์ปัจจุบันของคุณไม่รองรับผลิตภัณฑ์นี้',
    'Cihaz desteklenmiyor',
    'Bu ürün mevcut cihazınla uyumlu değil',
    '设备不受支持',
    '此产品与您当前的设备不兼容',
    '裝置不支援',
    '此產品與你目前的裝置不相容',
  ]),
  continueButton: labelSet([
    'Continue',
    'متابعة',
    'Weiter',
    'Continuar',
    'Continuer',
    'Continua',
    '続ける',
    '계속',
    'Kontynuuj',
    'Продолжить',
    'ดำเนินการต่อ',
    'Devam Et',
    '继续',
    '繼續',
  ]),
  freeOrder: labelSet([
    'Add to Library',
    'أضف إلى المكتبة',
    'Zur Bibliothek hinzufügen',
    'Añadir a la biblioteca',
    'Agregar a la biblioteca',
    'Ajouter à la bibliothèque',
    'Aggiungi alla libreria',
    'ライブラリに追加',
    '라이브러리에 추가',
    'Dodaj do biblioteki',
    'Adicionar à Biblioteca',
    'Добавить в библиотеку',
    'เพิ่มไปยังไลบรารี',
    'Kütüphaneye Ekle',
    '添加到库',
    '新增至收藏庫',
  ]),
  conditionalOrder: labelSet([
    'place order',
    'place your order',
    'complete order',
  ]),
  hardPaidOrder: labelSet([
    'pay now',
    'purchase',
    'complete purchase',
    'confirm purchase',
  ]),
  paidOrder: labelSet([
    'place order',
    'place your order',
    'complete order',
    'pay now',
    'purchase',
    'complete purchase',
    'confirm purchase',
  ]),
  consent: labelSet(['i accept']),
  total: labelSet(['total', 'order total', 'total:', 'order total:']),
  donePhrases: phraseList([
    'thanks for your order',
    'thank you for your order',
    'thank you for buying',
    'order has been placed',
    'your order is complete',
    'a receipt has been emailed',
    "it's all yours",
    'it’s all yours',
    'has been added to your library',
  ]),
  regionGate: phraseList([
    'unavailable in your platform or region',
    'unavailable in your region',
    'هذا المحتوى غير متوفر حاليًا لمنصتك أو في منطقتك',
    'Dieser Inhalt ist für deine Plattform oder in deiner Region derzeit nicht verfügbar',
    'Este contenido no se encuentra actualmente disponible en tu plataforma o región',
    'Este contenido no está disponible actualmente en tu plataforma o región',
    'Ce contenu est actuellement indisponible sur votre plateforme ou dans votre région',
    'Questo contenuto non è attualmente disponibile sulla tua piattaforma o nella tua regione',
    'このコンテンツはお客様のプラットフォームまたは地域では現在ご利用になれません',
    '본 게임의 대한민국 출시 절차를 확인 또는 준비 중입니다',
    'Produkt jest obecnie niedostępny na Twojej platformie lub w Twoim regionie',
    'Este conteúdo está indisponível no momento em sua plataforma ou região',
    'Этот контент в настоящее время недоступен на вашей платформе или в вашем регионе',
    'ขณะนี้เนื้อหานี้ไม่พร้อมให้บริการบนแพลตฟอร์มหรือในภูมิภาคของคุณ',
    'Bu içerik şu anda platformunda veya bölgende mevcut değil',
    '当前在您所在平台或地区不可用',
    '此內容目前並未在你所使用的平台或你所在的地區中開放',
  ]),
  errorGate: labelSet([
    'This content is currently unavailable.',
    'هذا المحتوى غير متوفر حاليًا.',
    'Dieser Inhalt ist derzeit nicht verfügbar.',
    'Este contenido no se encuentra actualmente disponible.',
    'Este contenido no está disponible en este momento.',
    'Ce contenu est actuellement indisponible.',
    'Questo contenuto non è attualmente disponibile.',
    'このコンテンツは現在ご利用になれません。',
    '이 콘텐츠는 현재 이용할 수 없습니다.',
    'Zawartość jest obecnie niedostępna.',
    'Este conteúdo está indisponível no momento.',
    'Этот контент в настоящее время недоступен.',
    'เนื้อหานี้ไม่พร้อมใช้งานในขณะนี้',
    'Bu içerik şu anda mevcut değil.',
    '此内容当前不可用。',
    '此內容目前無法使用。',
  ]),
} as const;

const HARD_PAID_BUTTON_REGEX = /^(?:pay(?: now| .*\d)?|(?:complete |confirm )?purchase)$/;
const CONDITIONAL_ORDER_REGEX = /^(?:place (?:your )?order|complete order)$/;
const PAID_BUTTON_REGEX =
  /^(?:place (?:your )?order|complete order|pay(?: now| .*\d)?|(?:complete |confirm )?purchase)$/;

export function matchesExactLabel(set: ReadonlySet<string>, candidate: string): boolean {
  const normalized = normalizeStoreText(candidate);
  return normalized !== '' && set.has(normalized);
}

export function includesAnyPhrase(phrases: readonly string[], haystack: string): boolean {
  const normalized = normalizeStoreText(haystack);
  if (!normalized) return false;
  return phrases.some((phrase) => normalized.includes(phrase));
}

export function isHardPaidCheckoutButtonLabel(raw: string): boolean {
  const normalized = normalizeStoreText(raw);
  if (!normalized) return false;
  return EPIC_LABELS.hardPaidOrder.has(normalized) || HARD_PAID_BUTTON_REGEX.test(normalized);
}

export function isConditionalOrderButtonLabel(raw: string): boolean {
  const normalized = normalizeStoreText(raw);
  if (!normalized) return false;
  return EPIC_LABELS.conditionalOrder.has(normalized) || CONDITIONAL_ORDER_REGEX.test(normalized);
}

export function isPaidCheckoutButtonLabel(raw: string): boolean {
  const normalized = normalizeStoreText(raw);
  if (!normalized) return false;
  return EPIC_LABELS.paidOrder.has(normalized) || PAID_BUTTON_REGEX.test(normalized);
}
