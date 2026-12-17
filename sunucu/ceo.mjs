/* CEO — naim.nextusservis.com/ceo
   Şirketin tek komuta ekranı: kim ne yapıyor, ne gecikti, hangi birim boşta, dijital çalışanlar (Usta Akıl,
   bilgisayardaki hatlar, Claude oturumları) ne durumda, Claude Code ne kadar kullanılıyor.

   İki kaynak:
     1. Nexus Merkez (CRM) — MCP anahtarıyla, sunucudan sunucuya (merkez-mcp.mjs): ekip, birimler, görevler,
        Usta Akıl karnesi, ekibin YZ oturumları, satış ve ürün nabzı. 90 sn önbellek.
     2. Bilgisayar — hat/ceo-yerel.mjs (Plan Aklı içinde) birkaç dakikada bir gönderir: Claude Code kullanımı
        (gün/model/proje başına token), masaüstü oturumları, Windows'taki Nextus hatlarının durumu.
        PLAN_VERI/ceo-yerel.json'da durur.

   Yönetim: bekleyen işi birine ver (gorev_ver), teslimi geri çevir (gorev_ilerle), ekip Telegram'ına yaz
   (telegram_yaz). Öneri onayı ve doğrulama Merkez'in işi: ekran oraya bağlantı verir.
   Sayılar yalnız kaynaklardan gelir; ekran tahmin üretmez.

   /plan ile aynı giriş. Ortam: MERKEZ_MCP_ANAHTAR (+ NEXUS_CRM_URL ya da MERKEZ_MCP_URL), PLAN_ANAHTAR (bilgisayar). */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planKurulduMu, planYetkili, kokenUyarMi, anahtarEsit } from './plan.mjs';
import { merkezArac, merkezAyarli } from './merkez-mcp.mjs';
import { crmKoku } from './crm.mjs';

const BURASI = path.dirname(fileURLToPath(import.meta.url));

export const BIRIMLER = {
  1: 'Lead Üretimi', 2: 'Saha Satışı', 3: 'Müşteri Kurulumu', 4: 'İçerik ve Marka',
  5: 'Kurumsal İlişkiler', 6: 'Operasyon ve Veri', 7: 'Topluluk ve Etkinlik'
};
const GUN_MS = 86400e3;
const ONBELLEK_MS = 90_000;
const YEREL_SESSIZ_MS = 30 * 60_000;
const BAYAT_GUN = 7;
const ISLEM_SINIRI = 16 * 1024;
const YEREL_SINIRI = 256 * 1024;
const GUN = /^\d{4}-\d{2}-\d{2}$/;
const HAT_DURUMLARI = new Set(['calisiyor', 'hazir', 'kapali', 'bilinmiyor']);

export function ceoGovdeSiniri(yol) { return yol === '/api/ceo/yerel' ? YEREL_SINIRI : ISLEM_SINIRI; }

class CeoHatasi extends Error {
  constructor(durum, sebep, mesaj) { super(sebep); this.durum = durum; this.sebep = sebep; this.mesaj = mesaj; }
}

/* ======================= bellek ======================= */

let onbellek = null;       // { zaman, veri }
let yukleniyor = null;     // aynı anda iki çekim olmasın
let yerelBellek;           // undefined = diskten okunmadı · null = hiç gelmedi

/** Testler için: yeniden başlatmayı taklit eder. */
export function ceoBelleginiSifirla() { onbellek = null; yukleniyor = null; yerelBellek = undefined; }

function veriKlasoru() { return path.resolve(process.env.PLAN_VERI || path.join(BURASI, '..', 'veri')); }
const yerelDosya = () => path.join(veriKlasoru(), 'ceo-yerel.json');

function yerelOku() {
  if (yerelBellek !== undefined) return yerelBellek;
  try { yerelBellek = yerelTemizle(JSON.parse(fs.readFileSync(yerelDosya(), 'utf8')), true); }
  catch { yerelBellek = null; }
  return yerelBellek;
}

async function yerelYaz(v) {
  fs.mkdirSync(veriKlasoru(), { recursive: true });
  const dosya = yerelDosya();
  await fsp.writeFile(dosya + '.gecici', JSON.stringify(v), 'utf8');
  await fsp.rename(dosya + '.gecici', dosya);
  yerelBellek = v;
}

/* ======================= yardımcılar ======================= */

const kisa = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const sayi = (x) => (Number.isFinite(x) && x >= 0 ? Math.round(x) : 0);
const tamSayi = (x) => (Number.isInteger(x) ? x : null);
function iso(x) {
  const t = typeof x === 'string' || typeof x === 'number' ? Date.parse(x) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Şirket belgesinden "## Bu gece …" bölümü (Usta Akıl'ın gece özeti), düz satırlar. */
export function buGeceBolumu(md) {
  if (typeof md !== 'string') return null;
  const m = md.match(/^##\s*(Bu gece[^\n]*)\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/m);
  if (!m) return null;
  return {
    baslik: kisa(m[1], 120),
    satirlar: m[2].split('\n').map((s) => s.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean).slice(0, 14).map((s) => s.slice(0, 400))
  };
}

/* ======================= Merkez ======================= */

const CAGRILAR = [
  ['baglam', 'baglam_ozet', {}],
  ['projeler', 'proje_listele', {}],
  ['yapiliyor', 'gorev_listele', { durum: 'YAPILIYOR', limit: 100 }],
  ['verildi', 'gorev_listele', { durum: 'VERILDI', limit: 100 }],
  ['teslim', 'gorev_listele', { durum: 'TESLIM', limit: 100 }],
  ['backlog', 'gorev_listele', { durum: 'BACKLOG', limit: 100 }],
  ['oneri', 'gorev_listele', { durum: 'ONERI', limit: 100 }],
  ['satis', 'satis_ozet', { gun: 7 }],
  ['urun', 'urun_durumu', { gun: 7 }],
  ['yz', 'ai_oturum_listele', { limit: 60 }]
];

/** Araçları 3'er 3'er çağırır (Merkez aynı IP'den çok eşzamanlı isteği 429'la keser). */
async function merkezCek() {
  const sonuc = {};
  const hatalar = [];
  let i = 0;
  const isci = async () => {
    while (i < CAGRILAR.length) {
      const [k, ad, args] = CAGRILAR[i++];
      const r = await merkezArac(ad, args);
      if (r.ok) sonuc[k] = r.v;
      else hatalar.push({ arac: ad, hata: r.hata || 'hata' });
    }
  };
  await Promise.all([isci(), isci(), isci()]);
  return { sonuc, hatalar };
}

function gorevOnar(g, simdi) {
  const teslim = iso(g.teslimTarihi);
  const guncelleme = iso(g.guncelleme);
  const acik = g.durum === 'VERILDI' || g.durum === 'YAPILIYOR';
  const gecikti = acik && teslim !== null && Date.parse(teslim) < simdi;
  return {
    id: tamSayi(g.id),
    baslik: kisa(g.baslik, 300),
    durum: String(g.durum || ''),
    proje: kisa(g.projeKod, 80) || null,
    teknik: g.hat === 0,
    kimId: kisa(g.kimId, 64) || null,
    kimAd: kisa(g.kimAd, 120) || null,
    dogrulayanId: kisa(g.dogrulayanId, 64) || null,
    dogrulayanAd: kisa(g.dogrulayanAd, 120) || null,
    onerilenAd: kisa(g.onerilenKimAd, 120) || null,
    oncelik: tamSayi(g.oncelik) ?? 2,
    teslim,
    tahminDk: tamSayi(g.tahminDk),
    gercekDk: tamSayi(g.gercekDk),
    guncelleme,
    kaynak: kisa(g.kaynak, 20) || null,
    gecikti,
    gecikmeGun: gecikti ? Math.floor((simdi - Date.parse(teslim)) / GUN_MS) : null,
    bekleGun: guncelleme ? Math.max(0, Math.floor((simdi - Date.parse(guncelleme)) / GUN_MS)) : null
  };
}

function kisiOnar(k) {
  const e = k.egitim && typeof k.egitim === 'object' ? k.egitim : null;
  return {
    id: kisa(k.kimId, 64),
    ad: kisa(k.ad, 120) || 'Adsız',
    rol: kisa(k.rol, 20) || null,
    birim: Number.isInteger(k.birim) && BIRIMLER[k.birim] ? k.birim : null,
    urun: kisa(k.urunKod, 80) || null,
    lider: k.lider === true,
    molada: iso(k.moladaDonus),
    saat: Number.isInteger(k.haftalikSaat) ? k.haftalikSaat : null,
    egitim: e ? { rol: kisa(e.rol, 20), siradaki: kisa(e.siradaki, 80) || null, bitti: e.bitti === true, aramaAcik: e.aramaAcik === true } : null,
    // görevlerden doldurulur
    acik: 0, yapiliyor: 0, geciken: 0, teslimde: 0, dogrulayacak: 0, sonHareket: null
  };
}

const ADIM_ADLARI = {
  TELEGRAM: "Telegram'ı bağlamadı", DINLEME: 'Dinleme', EZBER: 'Ezber', PROVA: 'Prova', CANLI_PROVA: 'Canlı prova',
  GERCEK_ARAMA: 'Gerçek arama', SATIS_EHLIYETI: 'Satış ehliyeti', URUN_DEMO: 'Ürün demosu', ILK_TARAMALAR: 'İlk taramalar', ILK_IS: 'İlk iş'
};
export function adimAdi(kod) {
  if (!kod) return 'Yol bitti';
  if (kod.startsWith('DERS:')) return 'Ders: ' + kod.slice(5).replace(/-/g, ' ');
  return ADIM_ADLARI[kod] || kod;
}

/** Kişileri birimlere (1–7) ve teknik ürün ekiplerine toplar. */
export function birimleriKur(kisiler, projeAdi) {
  const gruplar = new Map();
  for (const k of kisiler) {
    if (k.rol === 'YONETICI') continue;
    let id, ad, tur, no = null;
    if (k.birim) { id = 'b' + k.birim; ad = BIRIMLER[k.birim]; tur = 'birim'; no = k.birim; }
    else if (k.rol === 'TEKNIK') { id = 't-' + (k.urun || 'genel'); ad = projeAdi(k.urun) || 'Ürünsüz'; tur = 'teknik'; }
    else { id = 'diger'; ad = 'Birimsiz'; tur = 'diger'; }
    if (!gruplar.has(id)) {
      gruplar.set(id, { id, ad, tur, no, urun: tur === 'teknik' ? k.urun : null, lider: null, kisiler: [], kisi: 0, molada: 0,
        acik: 0, geciken: 0, teslimde: 0, bosta: 0, saat: 0, egitimBitti: 0, adimlar: {} });
    }
    const g = gruplar.get(id);
    g.kisiler.push(k.id);
    g.kisi++;
    if (k.lider) g.lider = k.ad;
    if (k.molada) g.molada++;
    g.acik += k.acik;
    g.geciken += k.geciken;
    g.teslimde += k.teslimde;
    if (!k.molada && k.acik === 0) g.bosta++;
    g.saat += k.saat || 0;
    if (k.egitim && (k.egitim.bitti || !k.egitim.siradaki)) g.egitimBitti++;
    else if (k.egitim) { const a = adimAdi(k.egitim.siradaki); g.adimlar[a] = (g.adimlar[a] || 0) + 1; }
  }
  const sira = { birim: 0, teknik: 1, diger: 2 };
  return [...gruplar.values()]
    .map((g) => ({ ...g, adimlar: Object.entries(g.adimlar).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([ad, n]) => ({ ad, n })) }))
    .sort((a, b) => sira[a.tur] - sira[b.tur] || (a.no ?? 99) - (b.no ?? 99) || b.kisi - a.kisi || a.ad.localeCompare(b.ad, 'tr'));
}

function satisOnar(s) {
  if (!s || typeof s !== 'object') return null;
  const a = s.aktivite || {};
  return {
    gun: sayi(s.donem && s.donem.gun) || 7,
    firsat: (Array.isArray(s.acikFirsat) ? s.acikFirsat : []).slice(0, 20).map((f) => ({
      urun: kisa(f.urunKod, 80), ad: kisa(f.urunAd, 80) || kisa(f.urunKod, 80), toplam: sayi(f.toplam),
      asamalar: Object.fromEntries(Object.entries(f.asamalar || {}).slice(0, 12).map(([k, v]) => [kisa(k, 30), sayi(v)]))
    })),
    aktivite: {
      toplam: sayi(a.toplam), icerik: sayi(a.icerik),
      tur: Object.fromEntries(Object.entries(a.turBasi || {}).slice(0, 16).map(([k, v]) => [kisa(k, 30), sayi(v)])),
      kisi: (Array.isArray(a.kisiBasi) ? a.kisiBasi : []).slice(0, 40).map((k) => ({ ad: kisa(k.ad || k.kisiAd, 120), sayi: sayi(k.sayi ?? k.toplam) }))
    },
    randevu: sayi(s.randevuOnumuzdeki7Gun),
    kazanilan: sayi(s.kapanan && s.kapanan.kazanilan),
    kaybedilen: sayi(s.kapanan && s.kapanan.kaybedilen)
  };
}

function urunOnar(u) {
  if (!u || typeof u !== 'object') return null;
  const nabiz = Object.entries(u.nabiz || {}).slice(0, 20).map(([kod, n]) => ({ urun: kisa(kod, 80), durum: kisa(n && n.durum, 20), son: iso(n && n.sonCanli) }));
  const urunler = (Array.isArray(u.urunler) ? u.urunler : []).slice(0, 20).map((x) => ({
    urun: kisa(x.urunKod, 80), ad: kisa(x.urunAd, 80), firma: sayi(x.firmaSayisi), dikkat: sayi(x.dikkatSayisi), sorun: sayi(x.acikUrunSorunu),
    dikkatli: (Array.isArray(x.firmalar) ? x.firmalar : []).filter((f) => f && f.dikkat).slice(0, 6).map((f) => {
      const s = Array.isArray(f.sinyaller) && f.sinyaller[0] ? f.sinyaller[0] : {};
      return { firma: kisa(f.firmaAd, 80), asama: kisa(f.asama, 30), sinyal: kisa(s.baslik, 160) || kisa(s.tur, 30), tarih: iso(s.tarih || f.sonSinyal) };
    })
  }));
  return { nabiz, urunler };
}

function yzOnar(y, simdi) {
  const liste = (y && Array.isArray(y.oturumlar) ? y.oturumlar : []).slice(0, 60).map((o) => ({
    id: tamSayi(o.id), kisi: kisa(o.kisiAd, 120) || '—', arac: kisa(o.arac, 20), kanal: kisa(o.kanal, 20),
    baslik: kisa(o.baslik, 200), mesaj: sayi(o.mesajSayisi), durum: kisa(o.durum, 20), proje: kisa(o.projeKod, 80) || null,
    tarih: iso(o.olusturma)
  }));
  const hafta = simdi - 7 * GUN_MS;
  const kisiBasi = new Map();
  for (const o of liste) {
    if (!o.tarih || Date.parse(o.tarih) < hafta) continue;
    const k = kisiBasi.get(o.kisi) || { kisi: o.kisi, oturum: 0, araclar: {} };
    k.oturum++;
    k.araclar[o.arac] = (k.araclar[o.arac] || 0) + 1;
    kisiBasi.set(o.kisi, k);
  }
  return {
    liste: liste.slice(0, 20),
    okunmadi: liste.filter((o) => o.durum === 'YENI').length,
    hafta: [...kisiBasi.values()].sort((a, b) => b.oturum - a.oturum).slice(0, 20)
  };
}

/** Merkez sonuçlarını ekranın tek modeline çevirir. */
export function merkezModeli({ sonuc, hatalar }, simdi = Date.now()) {
  const b = sonuc.baglam || {};
  const projeler = (sonuc.projeler && Array.isArray(sonuc.projeler.projeler) ? sonuc.projeler.projeler : [])
    .map((p) => ({ kod: kisa(p.kod, 80), ad: kisa(p.ad, 80), urun: kisa(p.urunKod, 80) || null, acik: sayi(p.acikGorev) }));
  const projeAdi = (kod) => {
    if (!kod) return null;
    const p = projeler.find((x) => x.kod === kod || x.urun === kod);
    return p ? p.ad : kod;
  };

  const gorevler = [];
  const gorulen = new Set();
  for (const k of ['yapiliyor', 'verildi', 'teslim', 'backlog', 'oneri']) {
    for (const g of (sonuc[k] && Array.isArray(sonuc[k].gorevler) ? sonuc[k].gorevler : [])) {
      const x = gorevOnar(g, simdi);
      if (x.id === null || gorulen.has(x.id)) continue;
      gorulen.add(x.id);
      gorevler.push(x);
    }
  }

  const kisiler = ((b.acikGorev && Array.isArray(b.acikGorev.kisiBasi)) ? b.acikGorev.kisiBasi : [])
    .filter((k) => k && typeof k.kimId === 'string' && k.kimId)
    .map(kisiOnar);
  const kisiHaritasi = new Map(kisiler.map((k) => [k.id, k]));
  for (const g of gorevler) {
    const k = g.kimId && kisiHaritasi.get(g.kimId);
    if (k && (g.durum === 'VERILDI' || g.durum === 'YAPILIYOR')) {
      k.acik++;
      if (g.durum === 'YAPILIYOR') k.yapiliyor++;
      if (g.gecikti) k.geciken++;
    }
    if (k && g.durum === 'TESLIM') k.teslimde++;
    if (k && g.guncelleme && g.durum !== 'ONERI' && (!k.sonHareket || g.guncelleme > k.sonHareket)) k.sonHareket = g.guncelleme;
    const d = g.dogrulayanId && kisiHaritasi.get(g.dogrulayanId);
    if (d && g.durum === 'TESLIM') d.dogrulayacak++;
  }

  const durumBasi = (b.acikGorev && b.acikGorev.durumBasi) || {};
  const kurucuAdi = process.env.NEXUS_CRM_KISI || 'Mehmet Naim';
  const yoneticiler = kisiler.filter((k) => k.rol === 'YONETICI');
  const kurucu = yoneticiler.find((k) => k.ad === kurucuAdi) || yoneticiler[0] || null;

  const karne = b.akilKarnesi && typeof b.akilKarnesi === 'object' ? {
    gun: sayi(b.akilKarnesi.gun), oneri: sayi(b.akilKarnesi.oneri), onaylanan: sayi(b.akilKarnesi.onaylanan),
    iptal: sayi(b.akilKarnesi.iptal), bekleyen: sayi(b.akilKarnesi.bekleyen),
    kabulYuzde: Number.isFinite(b.akilKarnesi.kabulYuzde) ? b.akilKarnesi.kabulYuzde : null
  } : null;

  const gb = b.geriBildirim || {};
  return {
    durum: sonuc.baglam ? 'tamam' : (hatalar.find((h) => h.arac === 'baglam_ozet') || {}).hata === 'anahtar' ? 'anahtar' : 'hata',
    zaman: new Date(simdi).toISOString(),
    hatalar: hatalar.slice(0, 12),
    kurucuId: kurucu ? kurucu.id : null,
    sprint: b.sprint && typeof b.sprint === 'object' ? { ad: kisa(b.sprint.ad || b.sprint.baslik, 120) || null, gun: tamSayi(b.sprint.gun), toplamGun: tamSayi(b.sprint.toplamGun) } : null,
    sayilar: {
      acik: sayi(b.acikGorev && b.acikGorev.toplam),
      oneri: sayi(durumBasi.ONERI), backlog: sayi(durumBasi.BACKLOG), verildi: sayi(durumBasi.VERILDI),
      yapiliyor: sayi(durumBasi.YAPILIYOR), teslim: sayi(durumBasi.TESLIM),
      geciken: gorevler.filter((g) => g.gecikti).length,
      atanmamis: sayi(((b.acikGorev && b.acikGorev.kisiBasi) || []).filter((k) => k && !k.kimId).reduce((t, k) => t + (k.sayi || 0), 0)),
      geriBildirimYeni: sayi(gb.YENI), geriBildirimBekleniyor: sayi(gb.BEKLENIYOR), geriBildirimOneride: sayi(gb.ONERIDE),
      islenmemisSohbet: sayi(b.islenmemisSohbet),
      onaySiparis: sayi(b.onayBekleyen && b.onayBekleyen.siparis), onaySatinAlma: sayi(b.onayBekleyen && b.onayBekleyen.satinAlma)
    },
    projeler,
    projeBasi: ((b.acikGorev && Array.isArray(b.acikGorev.projeBasi)) ? b.acikGorev.projeBasi : [])
      .map((p) => ({ kod: kisa(p.projeKod, 80) || null, ad: projeAdi(p.projeKod) || 'Projesiz', sayi: sayi(p.sayi) })),
    kisiler,
    birimler: birimleriKur(kisiler, projeAdi),
    gorevler,
    karne,
    buGece: buGeceBolumu(b.sirketBelgesi && b.sirketBelgesi.md),
    sirketGuncelleme: iso(b.sirketBelgesi && b.sirketBelgesi.guncelleme),
    hazirlik: b.hazirlik && typeof b.hazirlik === 'object' ? {
      hazir: sayi(b.hazirlik.hazir), toplam: sayi(b.hazirlik.toplam),
      once: b.hazirlik.once ? { ad: kisa(b.hazirlik.once.ad, 120), cumle: kisa(b.hazirlik.once.cumle, 300) } : null
    } : null,
    surumNotlari: (Array.isArray(b.sonSurumNotlari) ? b.sonSurumNotlari : []).slice(0, 5)
      .map((s) => ({ proje: kisa(s.projeKod, 80), baslik: kisa(s.baslik, 200), tarih: iso(s.tarih) })),
    satis: satisOnar(sonuc.satis),
    urun: urunOnar(sonuc.urun),
    yz: yzOnar(sonuc.yz, simdi)
  };
}

async function merkezDurumu(tazele) {
  if (!merkezAyarli()) return { durum: 'kapali' };
  const simdi = Date.now();
  if (!tazele && onbellek && simdi - onbellek.zaman < ONBELLEK_MS) return onbellek.veri;
  if (yukleniyor) return yukleniyor;
  yukleniyor = merkezCek().then((ham) => {
    const veri = merkezModeli(ham);
    if (veri.durum === 'tamam') onbellek = { zaman: Date.now(), veri };
    else if (onbellek) return { ...onbellek.veri, bayat: true, hatalar: veri.hatalar };   // son iyi görüntü kalsın
    return veri;
  }).finally(() => { yukleniyor = null; });
  return yukleniyor;
}

/* ======================= bilgisayar ======================= */

/** Bilgisayardan gelen görüntüyü sınırlar; ne geldiyse değil, ne beklendiyse o saklanır. */
export function yerelTemizle(v, diskten = false) {
  if (!v || typeof v !== 'object') return null;
  const c = v.claude && typeof v.claude === 'object' ? v.claude : {};
  const o = c.oturum && typeof c.oturum === 'object' ? c.oturum : {};
  return {
    zaman: diskten ? iso(v.zaman) : new Date().toISOString(),
    makine: kisa(v.makine, 60) || null,
    claude: {
      gunler: (Array.isArray(c.gunler) ? c.gunler : []).filter((g) => g && GUN.test(g.gun)).slice(-62).map((g) => ({
        gun: g.gun, giris: sayi(g.giris), cikis: sayi(g.cikis), yazma: sayi(g.yazma), okuma: sayi(g.okuma), mesaj: sayi(g.mesaj), oturum: sayi(g.oturum)
      })),
      modeller: (Array.isArray(c.modeller) ? c.modeller : []).slice(0, 12).map((m) => ({
        model: kisa(m.model, 60), giris: sayi(m.giris), cikis: sayi(m.cikis), yazma: sayi(m.yazma), okuma: sayi(m.okuma), mesaj: sayi(m.mesaj)
      })),
      projeler: (Array.isArray(c.projeler) ? c.projeler : []).slice(0, 30).map((p) => ({
        ad: kisa(p.ad, 80), giris: sayi(p.giris), cikis: sayi(p.cikis), mesaj: sayi(p.mesaj), oturum: sayi(p.oturum), son: iso(p.son)
      })),
      oturum: { calisiyor: sayi(o.calisiyor), bekliyor: sayi(o.bekliyor), pr: sayi(o.pr), okunmadi: sayi(o.okunmadi), toplam: sayi(o.toplam) },
      bekleyenler: (Array.isArray(c.bekleyenler) ? c.bekleyenler : []).slice(0, 12).map((b) => ({ baslik: kisa(b.baslik, 140), durum: kisa(b.durum, 20) }))
    },
    hatlar: (Array.isArray(v.hatlar) ? v.hatlar : []).slice(0, 40).map((h) => ({
      ad: kisa(h.ad, 80), durum: HAT_DURUMLARI.has(h.durum) ? h.durum : 'bilinmiyor',
      son: iso(h.son), sonuc: Number.isInteger(h.sonuc) ? h.sonuc : null, sonraki: iso(h.sonraki)
    })).filter((h) => h.ad)
  };
}

/* ======================= darboğazlar ======================= */

/** "Şimdi bak" listesi: her madde bir sayıya dayanır; en kritik önce. */
export function darbogazlar(m, yerel, adresler, simdi = Date.now()) {
  const l = [];
  const ekle = (seviye, id, baslik, ayrinti, eylem) => l.push({ seviye, id, baslik, ayrinti: ayrinti || null, eylem: eylem || null });
  const merkezLinki = adresler.merkez ? { tur: 'baglanti', ad: "Merkez'de aç", adres: adresler.merkez } : null;

  if (!m || m.durum === 'kapali') {
    ekle(3, 'merkez-kapali', 'Merkez bağlı değil', "Sunucuda MERKEZ_MCP_ANAHTAR yok. Merkez → Anahtarlar'dan kendi adına YONETICI anahtarı aç, Coolify'a ekle.");
  } else if (m.durum === 'anahtar') {
    ekle(3, 'merkez-anahtar', 'Merkez anahtarı reddedildi', 'MERKEZ_MCP_ANAHTAR geçersiz ya da iptal edilmiş. Yeni anahtar aç ve sunucuya yaz.');
  } else if (m.durum !== 'tamam') {
    ekle(3, 'merkez-hata', "Merkez'e ulaşılamadı", 'Sayılar son başarılı çekimden ya da hiç yok. Biraz sonra Yenile.');
  }

  if (m && m.durum === 'tamam') {
    const s = m.sayilar;
    if (s.oneri >= 10) {
      ekle(s.backlog === 0 ? 3 : 2, 'oneri-kuyrugu', `${s.oneri} öneri onayını bekliyor`,
        s.backlog === 0
          ? 'Verilecek iş (bekleyen) kalmadı: ekip yeni iş alamıyor. Onayladığın öneri bekleyen işe düşer, buradan kişiye verilir.'
          : `${s.backlog} iş de kişiye verilmeyi bekliyor.`,
        merkezLinki && { ...merkezLinki, ad: "Merkez'de onayla" });
    } else if (s.backlog > 0) {
      ekle(2, 'backlog', `${s.backlog} iş kişiye verilmeyi bekliyor`, 'Onaylanmış ama kimseye verilmemiş işler.', { tur: 'sekme', sekme: 'isler', filtre: 'BACKLOG' });
    }

    const ekip = m.kisiler.filter((k) => k.birim && k.rol !== 'YONETICI');
    const bosta = ekip.filter((k) => !k.molada && k.acik === 0);
    if (bosta.length >= 3) {
      const birimBasi = m.birimler.filter((b) => b.tur === 'birim' && b.bosta > 0).sort((a, b) => b.bosta - a.bosta).slice(0, 3)
        .map((b) => `${b.ad} ${b.bosta}/${b.kisi}`).join(' · ');
      ekle(bosta.length * 2 > ekip.length ? 3 : 2, 'bosta', `Satış ve operasyonda ${bosta.length} kişinin açık işi yok`,
        `${ekip.length} kişilik 7 birimde ${bosta.length} kişi boşta. En çok: ${birimBasi}.`, { tur: 'sekme', sekme: 'ekip' });
    }

    const geciken = m.gorevler.filter((g) => g.gecikti).sort((a, b) => b.gecikmeGun - a.gecikmeGun);
    if (geciken.length) {
      const e = geciken[0];
      ekle(geciken.length >= 5 ? 3 : 2, 'geciken', `${geciken.length} iş teslim tarihini geçti`,
        `En eskisi ${e.gecikmeGun} gün: #${e.id} ${e.baslik}${e.kimAd ? ' (' + e.kimAd + ')' : ''}.`,
        { tur: 'sekme', sekme: 'isler', filtre: 'geciken' });
    }

    const teslimler = m.gorevler.filter((g) => g.durum === 'TESLIM');
    const benim = teslimler.filter((g) => m.kurucuId && g.dogrulayanId === m.kurucuId);
    if (benim.length) {
      const enEski = Math.max(...benim.map((g) => g.bekleGun || 0));
      ekle(enEski >= 3 ? 3 : 2, 'dogrula', `${benim.length} teslim doğrulamanı bekliyor`,
        `En eskisi ${enEski} gündür bekliyor. Doğrulama Merkez'de; geri çevirmek buradan da olur.`,
        { tur: 'sekme', sekme: 'isler', filtre: 'TESLIM' });
    }
    const liderde = teslimler.length - benim.length;
    if (liderde > 0) ekle(1, 'dogrula-lider', `${liderde} teslim birim liderinin doğrulamasında`, null, { tur: 'sekme', sekme: 'isler', filtre: 'TESLIM' });

    const bayat = m.gorevler.filter((g) => g.durum === 'YAPILIYOR' && (g.bekleGun || 0) >= BAYAT_GUN);
    if (bayat.length) {
      ekle(2, 'bayat', `${bayat.length} iş ${BAYAT_GUN}+ gündür "yapılıyor"da kıpırdamıyor`,
        'Kişiye sor ya da geri al: ilerlemeyen iş başka işi de tutar.', { tur: 'sekme', sekme: 'isler', filtre: 'bayat' });
    }

    const telegramsiz = m.kisiler.filter((k) => k.rol !== 'YONETICI' && k.egitim && k.egitim.siradaki === 'TELEGRAM');
    if (telegramsiz.length >= 3) {
      ekle(2, 'telegram', `${telegramsiz.length} kişi Telegram'ı bağlamadı`,
        'Görev bildirimi ve teslim hatırlatması alamıyorlar; eğitim yolunun ilk adımında duruyorlar.', { tur: 'sekme', sekme: 'ekip' });
    }

    const sat = m.satis;
    const satisci = ekip.filter((k) => k.rol === 'SATIS' || k.rol === 'SAHA').length;
    if (sat && satisci > 0 && sat.aktivite.toplam === 0) {
      const firsat = sat.firsat.reduce((t, f) => t + f.toplam, 0);
      ekle(3, 'satis-sessiz', `Son ${sat.gun} günde CRM'de hiç satış aktivitesi yok`,
        `${satisci} kişilik satış/saha ekibi, ${firsat} açık fırsat; 0 arama, ziyaret, demo. Önümüzdeki 7 günde ${sat.randevu} randevu.`,
        { tur: 'sekme', sekme: 'satis' });
    }

    if (m.urun) {
      for (const n of m.urun.nabiz) {
        if (n.durum && n.durum !== 'CANLI') ekle(3, 'nabiz-' + n.urun, `${m.projeler.find((p) => p.urun === n.urun)?.ad || n.urun} yanıt vermiyor`, `Nabız: ${n.durum}.`, { tur: 'sekme', sekme: 'satis' });
      }
      for (const u of m.urun.urunler) {
        for (const f of u.dikkatli.slice(0, 2)) ekle(2, 'dikkat-' + u.urun + '-' + f.firma, `${u.ad}: ${f.firma}`, f.sinyal || null, { tur: 'sekme', sekme: 'satis' });
      }
    }

    if (m.hazirlik && m.hazirlik.toplam && m.hazirlik.hazir < m.hazirlik.toplam && m.hazirlik.once) {
      ekle(1, 'hazirlik', `Şirket hazırlığı ${m.hazirlik.hazir}/${m.hazirlik.toplam} · sıradaki: ${m.hazirlik.once.ad}`, m.hazirlik.once.cumle, merkezLinki);
    }
    if (s.geriBildirimYeni) ekle(1, 'geri-bildirim', `${s.geriBildirimYeni} yeni geri bildirim sentezlenmeyi bekliyor`, null, merkezLinki);
    if (s.onaySiparis || s.onaySatinAlma) ekle(2, 'onay', `${s.onaySiparis} sipariş, ${s.onaySatinAlma} satın alma onayını bekliyor`, null, merkezLinki);
  }

  if (!yerel) {
    ekle(1, 'yerel-yok', 'Bilgisayar henüz veri göndermedi', "Plan Aklı yeni sürümle yeniden başlayınca Claude kullanımı ve PC hatları buraya düşer.");
  } else {
    const yas = simdi - Date.parse(yerel.zaman);
    if (yas > YEREL_SESSIZ_MS) {
      ekle(2, 'yerel-sessiz', `Bilgisayar ${sureMetni(yas)} sessiz`, 'Plan Aklı çalışmıyor ya da bilgisayar kapalı: PC hatları ve Claude kullanımı güncel değil.');
    }
    for (const h of yerel.hatlar) {
      if (h.durum === 'hazir' && h.sonuc !== null && h.sonuc !== 0 && !HAT_NORMAL_KODLAR.has(h.sonuc)) {
        ekle(2, 'hat-' + h.ad, `${h.ad} son çalışmada hata verdi`, `Çıkış kodu ${h.sonuc}${h.son ? ' · ' + new Date(h.son).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }) : ''}.`, { tur: 'sekme', sekme: 'ajanlar' });
      }
    }
    if (yerel.claude.oturum.bekliyor) {
      ekle(1, 'claude-bekliyor', `${yerel.claude.oturum.bekliyor} Claude oturumu cevabını bekliyor`, null, { tur: 'sekme', sekme: 'ajanlar' });
    }
  }
  return l.map((x, i) => ({ ...x, _i: i })).sort((a, b) => b.seviye - a.seviye || a._i - b._i).slice(0, 14).map(({ _i, ...x }) => x);
}

// Görev Zamanlayıcı: 0x41301 çalışıyor, 0x41303 hiç çalışmadı, 0x41306 kullanıcı durdurdu. Çalışan ve kapalı hat
// hata sayılmaz (sürekli çalışan hat yeniden tetiklenince 0x800710E0 yazar).
const HAT_NORMAL_KODLAR = new Set([0x41301, 0x41303, 0x41306, 0x41325]);

function sureMetni(ms) {
  const dk = Math.round(ms / 60_000);
  if (dk < 90) return dk + ' dakikadır';
  const sa = Math.round(dk / 60);
  if (sa < 48) return sa + ' saattir';
  return Math.round(sa / 24) + ' gündür';
}

/* ======================= uçlar ======================= */

function adresler() {
  const k = crmKoku();
  return { crm: k || null, merkez: k ? k + '/merkez' : null, benim: k ? k + '/merkez/benim' : null };
}

async function durum(ctx) {
  const tazele = new URL(ctx.yol + (ctx.sorgu || ''), 'http://yerel').searchParams.get('tazele') === '1';
  const m = await merkezDurumu(tazele);
  const yerel = yerelOku();
  const a = adresler();
  return cevap(200, { zaman: new Date().toISOString(), merkez: m, yerel, darbogaz: darbogazlar(m, yerel, a), adresler: a });
}

function jsonGovde(ctx) {
  if (!ctx.govde || !ctx.govde.length) return {};
  let v;
  try { v = JSON.parse(ctx.govde.toString('utf8')); } catch { throw new CeoHatasi(400, 'json'); }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

const KIMLIK = /^[A-Za-z0-9_-]{6,64}$/;
function gorevId(x) { if (!Number.isInteger(x) || x < 1 || x > 2147483647) throw new CeoHatasi(400, 'id'); return x; }

/** Merkez sonucunu ekrana çevirir; reddi kişinin anlayacağı metinle döndürür. */
async function merkezIslem(arac, args) {
  if (!merkezAyarli()) throw new CeoHatasi(503, 'merkez-kapali');
  const r = await merkezArac(arac, args);
  if (!r.ok) {
    if (r.durum === 200) throw new CeoHatasi(422, 'merkez', r.hata);
    throw new CeoHatasi(502, 'merkez-ulasilamadi', r.hata);
  }
  onbellek = null;
  return r.v;
}

async function gorevVer(ctx) {
  const v = jsonGovde(ctx);
  const id = gorevId(v.id);
  if (typeof v.kimId !== 'string' || !KIMLIK.test(v.kimId)) throw new CeoHatasi(400, 'kim');
  if (typeof v.dogrulayanId !== 'string' || !KIMLIK.test(v.dogrulayanId)) throw new CeoHatasi(400, 'dogrulayan');
  if (v.kimId === v.dogrulayanId) throw new CeoHatasi(400, 'ayni-kisi', 'Yapan ve doğrulayan farklı kişi olmalı.');
  const args = { id, kimId: v.kimId, dogrulayanId: v.dogrulayanId };
  if (v.teslimTarihi !== undefined && v.teslimTarihi !== null && v.teslimTarihi !== '') {
    if (typeof v.teslimTarihi !== 'string' || !GUN.test(v.teslimTarihi)) throw new CeoHatasi(400, 'teslim');
    args.teslimTarihi = v.teslimTarihi + 'T23:59:00+03:00';
  }
  await merkezIslem('gorev_ver', args);
  return cevap(200, { ok: true });
}

async function geriCevir(ctx) {
  const v = jsonGovde(ctx);
  const id = gorevId(v.id);
  const not = kisa(v.not, 1000);
  if (not.length < 3) throw new CeoHatasi(400, 'not', 'Neden geri çevirdiğini yaz.');
  await merkezIslem('gorev_ilerle', { id, hedef: 'YAPILIYOR', not });
  return cevap(200, { ok: true });
}

async function telegram(ctx) {
  const v = jsonGovde(ctx);
  const metin = typeof v.metin === 'string' ? v.metin.replace(/\r\n?/g, '\n').trim() : '';
  if (metin.length < 2 || metin.length > 1000) throw new CeoHatasi(400, 'metin');
  await merkezIslem('telegram_yaz', { metin });
  return cevap(200, { ok: true });
}

async function yerelAl(ctx) {
  const v = yerelTemizle(jsonGovde(ctx));
  if (!v) throw new CeoHatasi(400, 'yerel');
  await yerelYaz(v);
  return cevap(200, { ok: true, zaman: v.zaman });
}

function cevap(durum, veri) {
  return { durum, basliklar: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, govde: JSON.stringify(veri) };
}

function makineMi(basliklar) {
  const k = String(process.env.PLAN_ANAHTAR || '');
  const yetki = String(basliklar.authorization || '');
  return k.length >= 24 && /^Bearer\s+/i.test(yetki) && anahtarEsit(yetki.replace(/^Bearer\s+/i, '').trim(), k);
}

// [yöntem, işleyici, kim]: 'sahip' = plan oturumu · 'makine' = yalnız PLAN_ANAHTAR (bilgisayar)
const ROTALAR = {
  '/api/ceo/durum': ['GET', durum, 'sahip'],
  '/api/ceo/gorev-ver': ['POST', gorevVer, 'sahip'],
  '/api/ceo/geri-cevir': ['POST', geriCevir, 'sahip'],
  '/api/ceo/telegram': ['POST', telegram, 'sahip'],
  '/api/ceo/yerel': ['POST', yerelAl, 'makine']
};

const DEPOLAMA_HATALARI = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'ENOSPC', 'EISDIR']);

/** @param {{ yontem: string, yol: string, sorgu?: string, basliklar: Record<string,string>, govde?: Buffer }} ctx */
export async function ceoIstegi(ctx) {
  if (!planKurulduMu()) return cevap(503, { sebep: 'kurulmadi' });
  if (ctx.yontem === 'POST') {
    if (!String(ctx.basliklar['content-type'] || '').toLowerCase().startsWith('application/json')) return cevap(415, { sebep: 'tur' });
    if (ctx.basliklar.origin && !kokenUyarMi(ctx.basliklar.origin, ctx.basliklar)) return cevap(403, { sebep: 'koken' });
  }
  try {
    const rota = ROTALAR[ctx.yol];
    if (!rota) return cevap(404, { sebep: 'yok' });
    if (rota[0] !== ctx.yontem) return cevap(405, { sebep: 'yontem' });
    if (rota[2] === 'sahip' && !planYetkili(ctx.basliklar)) return cevap(401, { sebep: 'oturum' });
    if (rota[2] === 'makine' && !makineMi(ctx.basliklar)) return cevap(401, { sebep: 'anahtar' });
    return await rota[1](ctx);
  } catch (h) {
    if (h instanceof CeoHatasi) return cevap(h.durum, { sebep: h.sebep, mesaj: h.mesaj || null });
    if (h && DEPOLAMA_HATALARI.has(h.code)) {
      console.error('[ceo] depolama:', h.code);
      yerelBellek = undefined;
      return cevap(503, { sebep: 'depolama' });
    }
    throw h;
  }
}
