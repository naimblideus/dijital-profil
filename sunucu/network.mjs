/* Network — naim.nextusservis.com/network
   Kişisel ilişki hafızası: tanıştığın insanların değer verdiği şeyleri, ilgi alanlarını, hedeflerini,
   önceliklerini ve hayatlarındaki önemli ayrıntıları hatırlar; bir sonraki görüşmeden önce önüne koyar.
   Yapay zekâ samimiyetin yerine geçmez: yalnız senin notlarını düzenli hafızaya çevirir.

   Akış: görüşmeden sonra sesle ya da yazıyla not bırakılır → not kişinin altına olduğu gibi düşer
   (`bekliyor`) → bilgisayardaki Claude (hat/network-akil.mjs, API anahtarı yok) notu okur, ayrıntıları
   başlıklara ayırır, "bir dahaki sefere sor" maddeleri çıkarır ve geri yazar. Bilgisayar kapalıysa not
   kaybolmaz, yalnız ayrıştırılması gecikir.

   GİZLİLİK: kişi verisi yalnız sunucu diskinde durur (PLAN_VERI/network.json). Depo herkese açık;
   buraya ve testlere gerçek kişi bilgisi girmez. "Özel" işaretli ayrıntı Telegram'a hiç gitmez.

   /plan ile aynı giriş. Ortam: PLAN_VERI, PLAN_ANAHTAR (bilgisayar), KAFA_ANAHTAR (iPhone kestirmesi, yalnız not ekler). */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { akilSunucuda } from './akil-durum.mjs';
import { planKurulduMu, planYetkili, kokenUyarMi, anahtarEsit, istanbulBugun, planKafaYetkili } from './plan.mjs';

const BURASI = path.dirname(fileURLToPath(import.meta.url));

export const ALANLAR = ['deger', 'ilgi', 'hedef', 'oncelik', 'hayat'];
export const YAKINLIKLAR = ['yakin', 'tanidik', 'yeni'];
const VARSAYILAN_RITIM = { yakin: 30, tanidik: 90, yeni: 45 };

const KIMLIK = /^[A-Za-z0-9_-]{6,40}$/;
const GUN = /^\d{4}-\d{2}-\d{2}$/;
const DOGUM = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISLEM_SINIRI = 32 * 1024;
const REHBER_SINIRI = 512 * 1024;
const KISI_SINIRI = 5000;
const MADDE_SINIRI = 60;            // kişi başına, alan başına
const NOT_SINIRI = 300;             // kişi başına
const KUTU_SINIRI = 200;
const KAFA_DAKIKA_SINIRI = 20;
const BUGUN_SINIRI = 8;

export function networkGovdeSiniri(yol) { return yol === '/api/network/rehber' ? REHBER_SINIRI : ISLEM_SINIRI; }

class NetworkHatasi extends Error {
  constructor(durum, sebep) { super(sebep); this.durum = durum; this.sebep = sebep; }
}

/* ======================= depolama ======================= */

let bellek = null;                 // { klasor, dosya, durum }
let zincir = Promise.resolve();
let kafaIzleri = [];

/** Testler için: yeniden başlatmayı taklit eder. */
export function networkBelleginiSifirla() { bellek = null; zincir = Promise.resolve(); kafaIzleri = []; }

function veriKlasoru() { return path.resolve(process.env.PLAN_VERI || path.join(BURASI, '..', 'veri')); }

function bos() { return { surum: 1, kisiler: [], kutu: [] }; }

function yukle() {
  const klasor = veriKlasoru();
  if (bellek && bellek.klasor === klasor) return bellek;
  fs.mkdirSync(klasor, { recursive: true });
  const dosya = path.join(klasor, 'network.json');
  let durum = bos();
  if (fs.existsSync(dosya)) {
    try {
      const v = JSON.parse(fs.readFileSync(dosya, 'utf8'));
      durum.kisiler = Array.isArray(v.kisiler) ? v.kisiler.filter((k) => k && typeof k.id === 'string' && KIMLIK.test(k.id)).map(kisiOnar) : [];
      durum.kutu = Array.isArray(v.kutu) ? v.kutu.filter((n) => n && typeof n.metin === 'string') : [];
    } catch (h) {
      console.error('[network] veri dosyası bozuk, saklandı:', String(h && h.message).slice(0, 120));
      try { fs.renameSync(dosya, path.join(klasor, `network.bozuk-${Date.now()}.json`)); } catch { /* yoksay */ }
    }
  }
  bellek = { klasor, dosya, durum };
  return bellek;
}

/** Oku-değiştir-yaz sıralı ve atomik. Hiçbir şey değişmediyse diske dokunulmaz. */
function degistir(fn) {
  const is = zincir.then(async () => {
    const b = yukle();
    const once = JSON.stringify(b.durum);
    const kopya = JSON.parse(once);
    const sonuc = await fn(kopya, b);
    const sonra = JSON.stringify(kopya);
    if (sonra !== once) {
      await fsp.writeFile(b.dosya + '.gecici', sonra, 'utf8');
      await fsp.rename(b.dosya + '.gecici', b.dosya);
      b.durum = kopya;
    }
    return sonuc;
  });
  zincir = is.catch(() => {});
  return is;
}

/* ======================= yardımcılar ======================= */

const yeniId = () => crypto.randomBytes(8).toString('base64url');
const kisa = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const uzun = (s, n) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, n) : '');

/** Arama ve eşleştirme için: Türkçe küçült, harfleri sadeleştir ("Şükrü" = "sukru"). */
export function sade(s) {
  return String(s || '').toLocaleLowerCase('tr-TR')
    .replace(/[çÇ]/g, 'c').replace(/[ğĞ]/g, 'g').replace(/[ıİ]/g, 'i').replace(/[öÖ]/g, 'o').replace(/[şŞ]/g, 's').replace(/[üÜ]/g, 'u')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Telefonu karşılaştırılabilir yapar: yalnız rakam, Türkiye için son 10 hane. */
function telefonAnahtari(t) {
  const r = String(t || '').replace(/\D/g, '');
  return r.length >= 10 ? r.slice(-10) : '';
}

function gunEkle(gun, n) {
  const d = new Date(gun + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const gunFarki = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400e3);
const gecerliGun = (s) => typeof s === 'string' && GUN.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));

function bosHafiza() { return Object.fromEntries(ALANLAR.map((a) => [a, []])); }

/** Diskten gelen kaydı eksiksiz şekle sokar (eski sürümler, elle düzenleme). */
function kisiOnar(k) {
  const h = k.hafiza && typeof k.hafiza === 'object' ? k.hafiza : {};
  return {
    id: k.id, ad: kisa(k.ad, 120) || 'Adsız', sirket: kisa(k.sirket, 120), unvan: kisa(k.unvan, 120), sektor: kisa(k.sektor, 80),
    telefon: kisa(k.telefon, 40), eposta: kisa(k.eposta, 120), nerede: kisa(k.nerede, 300),
    yakinlik: YAKINLIKLAR.includes(k.yakinlik) ? k.yakinlik : 'yeni',
    ritim: Number.isInteger(k.ritim) && k.ritim >= 0 && k.ritim <= 730 ? k.ritim : null,
    dogum: typeof k.dogum === 'string' && DOGUM.test(k.dogum) ? k.dogum : null,
    sonTemas: gecerliGun(k.sonTemas) ? k.sonTemas : null,
    hafiza: Object.fromEntries(ALANLAR.map((a) => [a, Array.isArray(h[a]) ? h[a].filter((m) => m && typeof m.metin === 'string') : []])),
    sorulacak: Array.isArray(k.sorulacak) ? k.sorulacak.filter((s) => s && typeof s.metin === 'string') : [],
    notlar: Array.isArray(k.notlar) ? k.notlar.filter((n) => n && typeof n.metin === 'string') : [],
    olusturuldu: typeof k.olusturuldu === 'string' ? k.olusturuldu : new Date().toISOString()
  };
}

function kisiBul(d, id) {
  const k = d.kisiler.find((x) => x.id === id);
  if (!k) throw new NetworkHatasi(404, 'kisi');
  return k;
}

const ritimGunu = (k) => (k.ritim ?? VARSAYILAN_RITIM[k.yakinlik] ?? 60);

/** Doğum gününe kaç gün var (0 = bugün). */
function dogumaKalan(dogum, bugun) {
  if (!dogum) return null;
  const yil = Number(bugun.slice(0, 4));
  for (const y of [yil, yil + 1]) {
    let g = `${y}-${dogum}`;
    if (Number.isNaN(Date.parse(g + 'T12:00:00Z')) || new Date(g + 'T12:00:00Z').toISOString().slice(0, 10) !== g) g = `${y}-03-01`;   // 29 Şubat
    const fark = gunFarki(bugun, g);
    if (fark >= 0) return fark;
  }
  return null;
}

/** Bugün kime dokunmalı: vadesi gelen soru, yaklaşan doğum günü, ritmi geçen yakınlar. */
export function bugunListesi(kisiler, bugun) {
  const liste = [];
  for (const k of kisiler) {
    const sebepler = [];
    let agirlik = 0;
    const sor = k.sorulacak.filter((s) => !s.tamam && s.gun && s.gun <= bugun);
    if (sor.length) { sebepler.push(sor.length === 1 ? 'sorulacak 1 şey var' : `sorulacak ${sor.length} şey var`); agirlik += 300; }
    const dk = dogumaKalan(k.dogum, bugun);
    if (dk !== null && dk <= 7) { sebepler.push(dk === 0 ? 'bugün doğum günü' : dk === 1 ? 'yarın doğum günü' : `${dk} gün sonra doğum günü`); agirlik += 400 - dk * 10; }
    const ritim = ritimGunu(k);
    if (ritim > 0 && k.sonTemas) {
      const gecen = gunFarki(k.sonTemas, bugun);
      if (gecen >= ritim) { sebepler.push(`${gecen} gündür konuşmadınız`); agirlik += 100 + Math.min(150, gecen - ritim) + (k.yakinlik === 'yakin' ? 60 : 0); }
    } else if (ritim > 0 && !k.sonTemas && k.yakinlik === 'yakin') {
      sebepler.push('son görüşme kayıtlı değil'); agirlik += 80;
    }
    if (sebepler.length) liste.push({ id: k.id, ad: k.ad, sirket: k.sirket, sebep: sebepler.join(' · '), agirlik });
  }
  return liste.sort((a, b) => b.agirlik - a.agirlik || a.ad.localeCompare(b.ad, 'tr')).slice(0, BUGUN_SINIRI).map(({ agirlik, ...x }) => x);
}

/** Aynı ayrıntı iki kez yazılmaz. */
function maddeEkle(k, alan, metin, ozel, kaynak) {
  const m = kisa(metin, 400);
  if (!m || !ALANLAR.includes(alan)) return false;
  const liste = k.hafiza[alan];
  if (liste.some((x) => sade(x.metin) === sade(m))) return false;
  if (liste.length >= MADDE_SINIRI) liste.shift();
  liste.push({ id: yeniId(), metin: m, ozel: ozel === true, kaynak, zaman: new Date().toISOString() });
  return true;
}

function sorulacakEkle(k, metin, gun) {
  const m = kisa(metin, 300);
  if (!m) return false;
  if (k.sorulacak.some((s) => !s.tamam && sade(s.metin) === sade(m))) return false;
  k.sorulacak = k.sorulacak.filter((s) => !s.tamam || s.tamamZaman > new Date(Date.now() - 90 * 86400e3).toISOString()).slice(-80);
  k.sorulacak.push({ id: yeniId(), metin: m, gun: gecerliGun(gun) ? gun : null, tamam: false });
  return true;
}

function yeniKisi(v) {
  return kisiOnar({ ...v, id: yeniId(), hafiza: bosHafiza(), sorulacak: [], notlar: [], olusturuldu: new Date().toISOString() });
}

/* ======================= uçlar ======================= */

async function durum() {
  await zincir;
  const d = yukle().durum;
  const bugun = istanbulBugun();
  return cevap(200, {
    bugun, liste: bugunListesi(d.kisiler, bugun),
    kisiler: d.kisiler,                        // hepsi: kişisel kullanım, yalnız girişli sahibi görür
    kutu: d.kutu,
    bekleyen: d.kisiler.reduce((t, k) => t + k.notlar.filter((n) => n.bekliyor).length, 0) + d.kutu.filter((n) => n.bekliyor).length
  });
}

function kisiAlanlari(v, eski = {}) {
  const al = (ad, n) => (v[ad] === undefined ? eski[ad] : kisa(v[ad], n));
  const sonuc = {
    ad: al('ad', 120), sirket: al('sirket', 120), unvan: al('unvan', 120), sektor: al('sektor', 80),
    telefon: al('telefon', 40), eposta: al('eposta', 120), nerede: al('nerede', 300),
    yakinlik: v.yakinlik === undefined ? eski.yakinlik : v.yakinlik,
    ritim: v.ritim === undefined ? eski.ritim : (v.ritim === null || v.ritim === '' ? null : Number(v.ritim)),
    dogum: v.dogum === undefined ? eski.dogum : (v.dogum || null),
    sonTemas: v.sonTemas === undefined ? eski.sonTemas : (v.sonTemas || null)
  };
  if (!sonuc.ad) throw new NetworkHatasi(400, 'ad');
  if (sonuc.yakinlik !== undefined && !YAKINLIKLAR.includes(sonuc.yakinlik)) throw new NetworkHatasi(400, 'yakinlik');
  if (sonuc.ritim !== null && sonuc.ritim !== undefined && !(Number.isInteger(sonuc.ritim) && sonuc.ritim >= 0 && sonuc.ritim <= 730)) throw new NetworkHatasi(400, 'ritim');
  if (sonuc.dogum && !DOGUM.test(sonuc.dogum)) throw new NetworkHatasi(400, 'dogum');
  if (sonuc.sonTemas && !gecerliGun(sonuc.sonTemas)) throw new NetworkHatasi(400, 'sonTemas');
  return sonuc;
}

/** Yeni kişi ya da var olanın bilgileri. */
async function kisiKaydet(ctx) {
  const v = jsonGovde(ctx);
  const k = await degistir((d) => {
    if (v.id) {
      const k = kisiBul(d, v.id);
      Object.assign(k, kisiAlanlari(v, k));
      return k;
    }
    if (d.kisiler.length >= KISI_SINIRI) throw new NetworkHatasi(409, 'dolu');
    const k = yeniKisi(kisiAlanlari(v));
    d.kisiler.push(k);
    return k;
  });
  return cevap(200, { tamam: true, kisi: k });
}

async function kisiSil(ctx) {
  const v = jsonGovde(ctx);
  await degistir((d) => { kisiBul(d, v.id); d.kisiler = d.kisiler.filter((k) => k.id !== v.id); });
  return cevap(200, { tamam: true });
}

async function madde(ctx) {
  const v = jsonGovde(ctx);
  if (!ALANLAR.includes(v.alan)) throw new NetworkHatasi(400, 'alan');
  const k = await degistir((d) => {
    const k = kisiBul(d, v.kisiId);
    if (v.sil) k.hafiza[v.alan] = k.hafiza[v.alan].filter((m) => m.id !== v.sil);
    else if (v.ozelId) { const m = k.hafiza[v.alan].find((x) => x.id === v.ozelId); if (m) m.ozel = !m.ozel; }
    else if (!maddeEkle(k, v.alan, v.metin, v.ozel, 'el')) throw new NetworkHatasi(400, 'metin');
    return k;
  });
  return cevap(200, { tamam: true, kisi: k });
}

async function sorulacak(ctx) {
  const v = jsonGovde(ctx);
  const k = await degistir((d) => {
    const k = kisiBul(d, v.kisiId);
    if (v.tamam) {
      const s = k.sorulacak.find((x) => x.id === v.tamam);
      if (s && !s.tamam) { s.tamam = true; s.tamamZaman = new Date().toISOString(); }
    } else if (v.sil) {
      k.sorulacak = k.sorulacak.filter((x) => x.id !== v.sil);
    } else if (!sorulacakEkle(k, v.metin, v.gun || null)) throw new NetworkHatasi(400, 'metin');
    return k;
  });
  return cevap(200, { tamam: true, kisi: k });
}

/** "Bugün görüştük": son temas bugün olur. */
async function temas(ctx) {
  const v = jsonGovde(ctx);
  const gun = v.gun && gecerliGun(v.gun) ? v.gun : istanbulBugun();
  const k = await degistir((d) => { const k = kisiBul(d, v.kisiId); if (!k.sonTemas || gun > k.sonTemas) k.sonTemas = gun; return k; });
  return cevap(200, { tamam: true, kisi: k });
}

/** Not: kişisi biliniyorsa onun altına, bilinmiyorsa kutuya. Her durumda `bekliyor`: Claude ayrıştıracak. */
async function notEkle(ctx, kestirme) {
  const v = jsonGovde(ctx);
  const metin = uzun(v.metin, 4000);
  if (!metin) throw new NetworkHatasi(400, 'metin');
  if (kestirme) {
    const simdi = Date.now();
    kafaIzleri = kafaIzleri.filter((t) => simdi - t < 60e3);
    if (kafaIzleri.length >= KAFA_DAKIKA_SINIRI) throw new NetworkHatasi(429, 'cok-fazla');
    kafaIzleri.push(simdi);
  }
  const bugun = istanbulBugun();
  const sonuc = await degistir((d) => {
    const not = { id: yeniId(), metin, zaman: new Date().toISOString(), bekliyor: true };
    if (v.kisiId && !kestirme) {
      const k = kisiBul(d, v.kisiId);
      k.notlar.push(not);
      if (k.notlar.length > NOT_SINIRI) k.notlar = k.notlar.slice(-NOT_SINIRI);
      if (v.temas !== false && (!k.sonTemas || bugun > k.sonTemas)) k.sonTemas = bugun;
      return { kisi: k };
    }
    if (d.kutu.length >= KUTU_SINIRI) throw new NetworkHatasi(409, 'kutu-dolu');
    d.kutu.push({ ...not, temas: v.temas !== false });
    return { kutu: true };
  });
  return cevap(200, { tamam: true, ...sonuc });
}

async function notSil(ctx) {
  const v = jsonGovde(ctx);
  await degistir((d) => {
    if (v.kisiId) { const k = kisiBul(d, v.kisiId); k.notlar = k.notlar.filter((n) => n.id !== v.id); }
    else d.kutu = d.kutu.filter((n) => n.id !== v.id);
  });
  return cevap(200, { tamam: true });
}

/** Rehber (iPhone'dan .vcf) içe aktarma: aynı telefon ya da aynı ad varsa yalnız boş alanlar doldurulur. */
async function rehber(ctx) {
  const v = jsonGovde(ctx);
  if (!Array.isArray(v.kisiler) || v.kisiler.length > 3000) throw new NetworkHatasi(400, 'kisiler');
  const ozet = await degistir((d) => {
    let eklenen = 0, guncellenen = 0, atlanan = 0;
    const telefonla = new Map(d.kisiler.filter((k) => telefonAnahtari(k.telefon)).map((k) => [telefonAnahtari(k.telefon), k]));
    const adla = new Map(d.kisiler.map((k) => [sade(k.ad), k]));
    for (const ham of v.kisiler) {
      const ad = kisa(ham && ham.ad, 120);
      if (!ad) { atlanan++; continue; }
      const t = { ad, sirket: kisa(ham.sirket, 120), unvan: kisa(ham.unvan, 120), telefon: kisa(ham.telefon, 40), eposta: kisa(ham.eposta, 120),
        dogum: typeof ham.dogum === 'string' && DOGUM.test(ham.dogum) ? ham.dogum : null };
      const var_ = telefonla.get(telefonAnahtari(t.telefon)) || adla.get(sade(ad));
      if (var_) {
        let degisti = false;
        for (const a of ['sirket', 'unvan', 'telefon', 'eposta', 'dogum']) if (!var_[a] && t[a]) { var_[a] = t[a]; degisti = true; }
        if (degisti) guncellenen++; else atlanan++;
        continue;
      }
      if (d.kisiler.length >= KISI_SINIRI) { atlanan++; continue; }
      const k = yeniKisi({ ...t, yakinlik: 'yeni' });
      d.kisiler.push(k);
      adla.set(sade(ad), k);
      if (telefonAnahtari(t.telefon)) telefonla.set(telefonAnahtari(t.telefon), k);
      eklenen++;
    }
    return { eklenen, guncellenen, atlanan };
  });
  return cevap(200, { tamam: true, ...ozet });
}

/* ---------- bilgisayardaki Claude ile sıra ---------- */

/** Bekleyen notlar, ayrıştırma için gereken bağlamla. Kutudaki not için aday adlar da gider. */
async function kuyrukOku() {
  await zincir;
  const d = yukle().durum;
  const bekleyen = [];
  for (const k of d.kisiler) {
    for (const n of k.notlar) {
      if (!n.bekliyor) continue;
      bekleyen.push({
        id: n.id, metin: n.metin, gun: istanbulBugun(new Date(n.zaman)),
        kisi: { id: k.id, ad: k.ad, sirket: k.sirket, unvan: k.unvan, dogum: k.dogum,
          bilinen: ALANLAR.flatMap((a) => k.hafiza[a].map((m) => m.metin)).slice(-80),
          acik: k.sorulacak.filter((s) => !s.tamam).map((s) => s.metin) }
      });
    }
  }
  for (const n of d.kutu) if (n.bekliyor) bekleyen.push({ id: n.id, metin: n.metin, gun: istanbulBugun(new Date(n.zaman)), kisi: null });
  return cevap(200, {
    bugun: istanbulBugun(),
    sunucuda: akilSunucuda(),
    bekleyen: bekleyen.slice(0, 10),
    adaylar: bekleyen.some((b) => !b.kisi) ? d.kisiler.map((k) => ({ id: k.id, ad: k.ad, sirket: k.sirket })).slice(0, 1500) : []
  });
}

/** Claude'un ayrıştırdığı notu işler. Uydurma alan yok: yalnız bilinen başlıklar, kısa metinler. */
export function ayristirmaTemizle(v) {
  const h = v && v.hafiza && typeof v.hafiza === 'object' ? v.hafiza : {};
  const hafiza = {};
  for (const a of ALANLAR) {
    hafiza[a] = (Array.isArray(h[a]) ? h[a] : []).slice(0, 12).map((m) => (typeof m === 'string' ? { metin: m, ozel: false } : m))
      .filter((m) => m && typeof m.metin === 'string' && kisa(m.metin, 400)).map((m) => ({ metin: kisa(m.metin, 400), ozel: m.ozel === true }));
  }
  const sorulacak = (Array.isArray(v && v.sorulacak) ? v.sorulacak : []).slice(0, 6)
    .filter((s) => s && typeof s.metin === 'string' && kisa(s.metin, 300)).map((s) => ({ metin: kisa(s.metin, 300), gun: gecerliGun(s.gun) ? s.gun : null }));
  const bilgi = {};
  const b = v && v.bilgi && typeof v.bilgi === 'object' ? v.bilgi : {};
  for (const [a, n] of [['sirket', 120], ['unvan', 120], ['sektor', 80]]) if (kisa(b[a], n)) bilgi[a] = kisa(b[a], n);
  if (typeof b.dogum === 'string' && DOGUM.test(b.dogum)) bilgi.dogum = b.dogum;
  let kisi = null;
  if (v && v.kisiId && typeof v.kisiId === 'string' && KIMLIK.test(v.kisiId)) kisi = { id: v.kisiId };
  else if (v && v.yeni && kisa(v.yeni.ad, 120)) kisi = { yeni: { ad: kisa(v.yeni.ad, 120), sirket: kisa(v.yeni.sirket, 120) } };
  return { kisi, hafiza, sorulacak, bilgi };
}

async function kuyrukYaz(ctx) {
  const v = jsonGovde(ctx);
  if (typeof v.id !== 'string' || !KIMLIK.test(v.id)) throw new NetworkHatasi(400, 'id');
  const a = ayristirmaTemizle(v);
  const sonuc = await degistir((d) => {
    let k = d.kisiler.find((x) => x.notlar.some((n) => n.id === v.id));
    let not = k && k.notlar.find((n) => n.id === v.id);
    if (!k) {
      const kutudaki = d.kutu.find((n) => n.id === v.id);
      if (!kutudaki) throw new NetworkHatasi(404, 'not');
      if (!kutudaki.bekliyor) return { zaten: true };
      if (a.kisi && a.kisi.id) k = d.kisiler.find((x) => x.id === a.kisi.id) || null;
      else if (a.kisi && a.kisi.yeni) {
        k = d.kisiler.find((x) => sade(x.ad) === sade(a.kisi.yeni.ad)) || null;
        if (!k && d.kisiler.length < KISI_SINIRI) { k = yeniKisi({ ...a.kisi.yeni, yakinlik: 'yeni' }); d.kisiler.push(k); }
      }
      if (!k) { kutudaki.bekliyor = false; kutudaki.eslesmedi = true; return { kutuda: true }; }    // kim olduğu anlaşılmadı: kutuda kalır, elle bağlanır
      d.kutu = d.kutu.filter((n) => n.id !== v.id);
      not = { id: kutudaki.id, metin: kutudaki.metin, zaman: kutudaki.zaman, bekliyor: true };
      k.notlar.push(not);
      const gun = istanbulBugun(new Date(kutudaki.zaman));
      if (kutudaki.temas !== false && (!k.sonTemas || gun > k.sonTemas)) k.sonTemas = gun;
    }
    if (!not.bekliyor) return { zaten: true };
    delete not.bekliyor;
    let eklenen = 0;
    for (const alan of ALANLAR) for (const m of a.hafiza[alan]) if (maddeEkle(k, alan, m.metin, m.ozel, 'not')) eklenen++;
    for (const s of a.sorulacak) if (sorulacakEkle(k, s.metin, s.gun)) eklenen++;
    for (const [alan, deger] of Object.entries(a.bilgi)) if (!k[alan]) k[alan] = deger;
    return { kisiId: k.id, eklenen };
  });
  return cevap(200, { tamam: true, ...sonuc });
}

/** Kutudaki notu elle bir kişiye bağlar (Claude çıkaramadıysa ya da kapalıysa). */
async function kutuBagla(ctx) {
  const v = jsonGovde(ctx);
  const k = await degistir((d) => {
    const n = d.kutu.find((x) => x.id === v.id);
    if (!n) throw new NetworkHatasi(404, 'not');
    const k = kisiBul(d, v.kisiId);
    d.kutu = d.kutu.filter((x) => x.id !== v.id);
    k.notlar.push({ id: n.id, metin: n.metin, zaman: n.zaman, bekliyor: true });
    const gun = istanbulBugun(new Date(n.zaman));
    if (n.temas !== false && (!k.sonTemas || gun > k.sonTemas)) k.sonTemas = gun;
    return k;
  });
  return cevap(200, { tamam: true, kisi: k });
}

/* ---------- sabah mesajı ---------- */

/** Telegram'a gidecek satırlar: yalnız ad ve sebep. Hafıza ayrıntısı (özel ya da değil) gitmez. */
export async function networkSabahSatirlari() {
  if (!planKurulduMu()) return [];
  try {
    await zincir;
    const liste = bugunListesi(yukle().durum.kisiler, istanbulBugun()).slice(0, 4);
    if (!liste.length) return [];
    return ['', 'Network, bugün dokun:', ...liste.map((x) => `• ${x.ad}: ${x.sebep}`)];
  } catch { return []; }
}

/* ======================= HTTP ======================= */

function cevap(durum, veri) {
  return { durum, basliklar: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, govde: JSON.stringify(veri) };
}

function jsonGovde(ctx) {
  if (!ctx.govde || !ctx.govde.length) return {};
  let v;
  try { v = JSON.parse(ctx.govde.toString('utf8')); } catch { throw new NetworkHatasi(400, 'json'); }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function makineMi(basliklar) {
  const k = String(process.env.PLAN_ANAHTAR || '');
  const yetki = String(basliklar.authorization || '');
  return k.length >= 24 && /^Bearer\s+/i.test(yetki) && anahtarEsit(yetki.replace(/^Bearer\s+/i, '').trim(), k);
}

// [yöntem, işleyici, kim]: 'sahip' = oturum · 'makine' = yalnız PLAN_ANAHTAR · 'not' = oturum ya da iPhone kestirmesi
const ROTALAR = {
  '/api/network/durum': ['GET', durum, 'sahip'],
  '/api/network/kisi': ['POST', kisiKaydet, 'sahip'],
  '/api/network/sil': ['POST', kisiSil, 'sahip'],
  '/api/network/madde': ['POST', madde, 'sahip'],
  '/api/network/sorulacak': ['POST', sorulacak, 'sahip'],
  '/api/network/temas': ['POST', temas, 'sahip'],
  '/api/network/not': ['POST', notEkle, 'not'],
  '/api/network/not-sil': ['POST', notSil, 'sahip'],
  '/api/network/kutu-bagla': ['POST', kutuBagla, 'sahip'],
  '/api/network/rehber': ['POST', rehber, 'sahip'],
  '/api/network/kuyruk': [['GET', 'POST'], null, 'makine']
};

const DEPOLAMA_HATALARI = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'ENOSPC', 'EISDIR']);

/** @param {{ yontem: string, yol: string, basliklar: Record<string,string>, govde?: Buffer, ip: string }} ctx */
export async function networkIstegi(ctx) {
  if (!planKurulduMu()) return cevap(503, { sebep: 'kurulmadi' });
  if (ctx.yontem === 'POST') {
    if (!String(ctx.basliklar['content-type'] || '').toLowerCase().startsWith('application/json')) return cevap(415, { sebep: 'tur' });
    if (ctx.basliklar.origin && !kokenUyarMi(ctx.basliklar.origin, ctx.basliklar)) return cevap(403, { sebep: 'koken' });
  }
  try {
    const rota = ROTALAR[ctx.yol];
    if (!rota) return cevap(404, { sebep: 'yok' });
    const yontemler = Array.isArray(rota[0]) ? rota[0] : [rota[0]];
    if (!yontemler.includes(ctx.yontem)) return cevap(405, { sebep: 'yontem' });
    if (rota[2] === 'sahip' && !planYetkili(ctx.basliklar)) return cevap(401, { sebep: 'oturum' });
    if (rota[2] === 'makine') {
      if (!makineMi(ctx.basliklar)) return cevap(401, { sebep: 'anahtar' });
      return ctx.yontem === 'GET' ? await kuyrukOku() : await kuyrukYaz(ctx);
    }
    if (rota[2] === 'not') {
      if (planYetkili(ctx.basliklar)) return await notEkle(ctx, false);
      if (planKafaYetkili(ctx.basliklar)) return await notEkle(ctx, true);
      return cevap(401, { sebep: 'oturum' });
    }
    return await rota[1](ctx);
  } catch (h) {
    if (h instanceof NetworkHatasi) return cevap(h.durum, { sebep: h.sebep });
    if (h && DEPOLAMA_HATALARI.has(h.code)) {
      console.error('[network] depolama:', h.code);
      bellek = null;
      return cevap(503, { sebep: 'depolama' });
    }
    throw h;
  }
}
