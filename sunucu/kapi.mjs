/* Uygulama kapısı — hangi telefon uygulaması ne zaman engellenir?
   Web uygulaması telefondaki uygulamaları göremez; iPhone otomasyonu "X açıldı" diye sorar, burası karar verir.

     kapali  hiç engellenmez
     odak    yalnız derin odak sürerken
     ders    odakta + günün dersi bitene kadar

   Durumda (plan.json) `kapilar` olarak durur:
     { kip: { id: kip }, ozel: [{ id, ad }], izin: { id: ISO }, sorulan: { id: gün } } */

export const KAPI_KIPLERI = ['kapali', 'odak', 'ders'];
const OZEL_SINIRI = 20;

export const KAPI_UYGULAMALARI = [
  { id: 'instagram', ad: 'Instagram' },
  { id: 'youtube', ad: 'YouTube' },
  { id: 'twitter', ad: 'X (Twitter)' },
  { id: 'tiktok', ad: 'TikTok' },
  { id: 'whatsapp', ad: 'WhatsApp' },
  { id: 'facebook', ad: 'Facebook' },
  { id: 'telegram', ad: 'Telegram' },
  { id: 'linkedin', ad: 'LinkedIn' },
  { id: 'reddit', ad: 'Reddit' },
  { id: 'netflix', ad: 'Netflix' }
];
const HAZIR = new Set(KAPI_UYGULAMALARI.map((u) => u.id));

/** "YouTube", "youtube " ve "YOUTUBE" aynı kimliğe iner; "x" Twitter'dır. */
export function kapiKimligi(ad) {
  const id = String(ad ?? '').replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 24);
  return id === 'x' ? 'twitter' : id;
}

export function bosKapilar() {
  // Instagram kapısı bu listeden önce de vardı: aynı davranışla açık başlar.
  return { kip: { instagram: 'ders' }, ozel: [], izin: {}, sorulan: {} };
}

/** Diskten gelen kaydı süzer; tanınmayan her şey atılır. */
export function kapilariTemizle(v) {
  const k = bosKapilar();
  if (!v || typeof v !== 'object') return k;
  for (const o of Array.isArray(v.ozel) ? v.ozel : []) {
    if (!o || typeof o.ad !== 'string' || !o.ad.trim() || typeof o.id !== 'string') continue;
    if (o.id !== kapiKimligi(o.id) || !o.id || bilinen(k, o.id) || k.ozel.length >= OZEL_SINIRI) continue;
    k.ozel.push({ id: o.id, ad: o.ad.slice(0, 40) });
  }
  const al = (ad, uygun) => {
    for (const [id, x] of Object.entries(v[ad] && typeof v[ad] === 'object' ? v[ad] : {})) {
      if (bilinen(k, id) && uygun(x)) k[ad][id] = x;
    }
  };
  al('kip', (x) => KAPI_KIPLERI.includes(x));
  al('izin', (x) => typeof x === 'string' && !Number.isNaN(Date.parse(x)));
  al('sorulan', (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x));
  return k;
}

export function bilinen(k, id) { return HAZIR.has(id) || k.ozel.some((o) => o.id === id); }
export function kapiKipi(k, id) { return bilinen(k, id) ? k.kip[id] || 'kapali' : 'kapali'; }
export function kapiIzinli(k, id, simdi = Date.now()) { return Boolean(k.izin[id] && Date.parse(k.izin[id]) > simdi); }

/** Ekrandaki liste: sorulan = telefonun bu uygulamayı en son sorduğu gün (null: otomasyon henüz kurulmadı). */
export function kapiListesi(k) {
  return [...KAPI_UYGULAMALARI, ...k.ozel].map((u) => ({
    id: u.id, ad: u.ad, kip: kapiKipi(k, u.id), sorulan: k.sorulan[u.id] || null, ozel: !HAZIR.has(u.id)
  }));
}

/** Listeye uygulama ekler. Dönen: kimlik ya da hata sebebi { sebep }. */
export function kapiEkle(k, ad) {
  const temiz = typeof ad === 'string' ? ad.replace(/\s+/g, ' ').trim() : '';
  const id = kapiKimligi(temiz);
  if (!id || temiz.length > 40) return { sebep: 'ad' };
  if (bilinen(k, id)) return { sebep: 'var' };
  if (k.ozel.length >= OZEL_SINIRI) return { sebep: 'dolu' };
  k.ozel.push({ id, ad: temiz });
  k.kip[id] = 'odak';
  return { id };
}

export function kapiSil(k, id) {
  if (!k.ozel.some((o) => o.id === id)) return false;
  k.ozel = k.ozel.filter((o) => o.id !== id);
  for (const ad of ['kip', 'izin', 'sorulan']) delete k[ad][id];
  return true;
}
