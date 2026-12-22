/* Haftanın en etkili işleri (Pareto): birikmiş açık işlerin yaklaşık %20'si, en çok 7'si.
   Haftada bir kendiliğinden (haftanın ilk turunda) ya da ekrandan "Yenile" denince hazırlanır. Seçimi Claude yapar
   (hat/pareto-akil.mjs, "Kafama at" ile aynı işçi); bu dosya yalnız yığını çıkarır ve gelen cevabı denetler.

   Hiçbir iş taşınmaz, silinmez, sınıfı değişmez: özet yalnız bir ÖNERİ listesidir.
   d.pareto        = { hafta: Pazartesi, zaman: ISO, toplam: yığındaki iş sayısı, sec: [{ id, neden }] }
   d.paretoIstendi = ISO | null — elle yenileme istendi, cevap bekleniyor */

export const PARETO_EN_AZ_YIGIN = 5;             // bundan az açık işte özet gereksiz
const EN_COK_GONDERILEN = 200;
const GOREV_ID = /^[ep]-[0-9a-f]{10,12}$/;
const GUN = /^\d{4}-\d{2}-\d{2}$/;

const tek = (x, n) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Yığın: bugün ve öncesinden kalan bütün açık işler. Eskiler de girer (ekrandaki "geçmişten kalan" 14 günde kesilir). */
export function yigin(d, bugun) {
  return d.gorevler.filter((g) => !g.bitti && !g.bekliyor && g.gun <= bugun);
}

/** İşlerin %20'si; en az 3, en çok 7 (daha uzun liste yine yığın olur). */
export const paretoAdedi = (n) => Math.min(7, Math.max(3, Math.round(n * 0.2)));

export function paretoGerekli(d, bugun, hafta) {
  if (yigin(d, bugun).length < PARETO_EN_AZ_YIGIN) return false;
  return Boolean(d.paretoIstendi) || !d.pareto || d.pareto.hafta !== hafta;
}

/** Claude'a gidecek iş; gerekmiyorsa null. */
export function paretoIsi(d, bugun, hafta) {
  if (!paretoGerekli(d, bugun, hafta)) return null;
  const y = yigin(d, bugun);
  const bekledi = (g) => Math.max(0, Math.round((Date.parse(bugun) - Date.parse(GUN.test(g.gunIlk) ? g.gunIlk : g.gun)) / 864e5));
  const h = (d.hedefHaftalar || []).find((x) => x.bas === hafta);
  // Sınır aşılırsa önce önemliler, sonra yeniler kalır.
  const onem = { 1: 0, 2: 1, 3: 2, 4: 4 };
  const liste = y.slice().sort((a, b) => (onem[a.kadran] ?? 3) - (onem[b.kadran] ?? 3) || b.gun.localeCompare(a.gun)).slice(0, EN_COK_GONDERILEN);
  return {
    toplam: y.length, adet: paretoAdedi(y.length), hedefler: h ? h.hedefler.slice() : [],
    isler: liste.map((g) => ({ id: g.id, baslik: tek(g.baslik, 300), not: tek(g.not, 160), alan: g.alan || null, kadran: g.kadran || null, bekledi: bekledi(g) }))
  };
}

/** Claude'un seçimi: yalnız yığında gerçekten duran işler, tekrarsız, gerekçesi kısa. Geçerli seçim yoksa null. */
export function paretoTemizle(ham, d, bugun, hafta, zaman = new Date().toISOString()) {
  if (!Array.isArray(ham)) return null;
  const y = yigin(d, bugun);
  const acik = new Set(y.map((g) => g.id));
  const sec = [];
  for (const s of ham) {
    if (!s || !acik.has(s.id) || sec.some((x) => x.id === s.id)) continue;
    sec.push({ id: s.id, neden: tek(s.neden, 160) });
    if (sec.length >= paretoAdedi(y.length)) break;
  }
  return sec.length ? { hafta, zaman, toplam: y.length, sec } : null;
}

/** Diskten okunan kaydı denetler. */
export function paretoGecerli(v) {
  if (!v || typeof v !== 'object' || !GUN.test(v.hafta) || !Array.isArray(v.sec)) return null;
  const sec = v.sec.filter((s) => s && typeof s.id === 'string' && GOREV_ID.test(s.id)).map((s) => ({ id: s.id, neden: tek(s.neden, 160) })).slice(0, 7);
  if (!sec.length) return null;
  return {
    hafta: v.hafta, zaman: typeof v.zaman === 'string' && !Number.isNaN(Date.parse(v.zaman)) ? v.zaman : null,
    toplam: Number.isInteger(v.toplam) && v.toplam >= sec.length ? v.toplam : sec.length, sec
  };
}

/** Telegram ve ekran için: seçilenlerden hâlâ açık duranlar, sırasıyla. */
export function paretoAcik(d) {
  if (!d.pareto) return [];
  return d.pareto.sec.map((s) => ({ ...s, g: d.gorevler.find((x) => x.id === s.id) }))
    .filter((s) => s.g && !s.g.bitti).map((s) => ({ id: s.id, neden: s.neden, baslik: s.g.baslik }));
}
