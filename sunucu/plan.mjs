/* DeepCore planı — naim.nextusservis.com/plan
   Tek kullanıcı. Veri sunucu diskinde durur, depoya ASLA girmez (depo herkese açık).

   Ortam:
     PLAN_SIFRE    giriş şifresi (en az 8 karakter). Yoksa plan KAPALIDIR (503) — şifresiz açılmaz.
     PLAN_ANAHTAR  yükleme betiğinin anahtarı (en az 24 karakter). Yoksa yükleme yalnız oturumla.
     PLAN_VERI     veri klasörü. Üretimde Coolify kalıcı birimi (/app/veri); değilse
                   her yeniden dağıtımda silinir — arayüz bunu "kalıcı değil" diye gösterir.
     KAFA_ANAHTAR  "Kafama at" kestirmesinin anahtarı (en az 24 karakter). Yalnız bugüne saatsiz
                   iş EKLER, hiçbir şey okuyamaz. Yoksa uç kapalıdır (503).

   Şifre uygulamadan da değişir (menü → Şifre): yenisi PLAN_VERI/sifre.json'da durur ve PLAN_SIFRE'nin
   yerine geçer. PLAN_SIFRE sonradan değiştirilirse o kazanır — şifre unutulunca kurtarma yolu budur.

   Şifre değişirse tüm oturumlar düşer (imza anahtarı şifreden türer). */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { planAyristir, gorevSatiri, gecerliGun, anahtar } from './plan-ayristir.mjs';
import { istanbulParcalari } from './takvim.mjs';
import { aynala, aynaAcikMi } from './plan-takvim.mjs';
import { isleriTemizle } from './akil.mjs';
import { KAPI_KIPLERI, bilinen, bosKapilar, kapiEkle, kapiIzinli, kapiKimligi, kapiKipi, kapiListesi, kapilariTemizle, kapiSil } from './kapi.mjs';
import { akilSunucuda, akilOzeti } from './akil-durum.mjs';
import { paretoIsi, paretoGerekli, paretoTemizle, paretoGecerli, paretoAcik, yigin, PARETO_EN_AZ_YIGIN } from './pareto.mjs';

const BURASI = path.dirname(fileURLToPath(import.meta.url));

const OTURUM_ADI = 'plan_oturum';
const OTURUM_OMRU = 180 * 24 * 3600e3;          // telefon bir kez girer, yarım yıl hatırlar
const YEDEK_SAYISI = 30;

const DENEME_KISI = 8;                          // aynı adresten 15 dakikada yanlış şifre
const DENEME_TOPLAM = 40;                       // herkesten 15 dakikada (adres değiştirmeye karşı)
const DENEME_PENCERE = 15 * 60e3;

const ISLEM_SINIRI = 16 * 1024;
const YUKLEME_SINIRI = 512 * 1024;

const GOREV_ID = /^[ep]-[0-9a-f]{10,12}$/;

// Ekran sürümü: yeni yayında değişir, telefon bunu görünce eski ekranı yeniler.
const SURUM = String(process.env.SOURCE_COMMIT || process.env.COOLIFY_CONTAINER_NAME || Date.now()).slice(0, 64);

/** Gövde sınırı yola göre: plan.md yüklemesi büyük olabilir, gerisi küçük. */
export function planGovdeSiniri(yol) {
  if (yol === '/api/plan/yukle') return YUKLEME_SINIRI;
  if (yol === '/api/plan/kuyruk' || yol === '/api/plan/kafa' || yol === '/api/plan/oturumlar') return 64 * 1024;   // uzun "kafamdakiler" dökümü
  return ISLEM_SINIRI;
}

const KAFA_EN_UZUN = 6000;                      // bir seferde döküm: ~1-2 sayfa konuşma

/** Uzun dökümün ekranda görünen kısa adı; tamamı `ham`da durur ve Claude'a o gider. */
function kafaBasligi(metin) {
  return metin.length <= 300 ? metin : metin.slice(0, 117).replace(/\s+\S*$/, '') + '…';
}

class PlanHatasi extends Error {
  constructor(durum, sebep) { super(sebep); this.durum = durum; this.sebep = sebep; }
}

/* ======================= depolama ======================= */

let bellek = null;                              // { klasor, dosya, durum, uyari, kalici }
let zincir = Promise.resolve();                 // yazmalar sıraya girer: telefon + bilgisayar çakışmaz
let denemeKayit = new Map();
let toplamDeneme = [];
let sifreBellek = null;                         // { klasor, kayit } — sifre.json'un bellekteki hâli

/** Testler için: bellekteki durumu ve deneme sayaçlarını sıfırlar (yeniden başlatmayı taklit eder). */
export function planBelleginiSifirla() {
  clearTimeout(aynaZaman);
  aynaZaman = null;
  aynaSuruyor = false;
  aynaTekrar = false;
  bellek = null;
  zincir = Promise.resolve();
  denemeKayit = new Map();
  toplamDeneme = [];
  kafaIzleri = [];
  sifreBellek = null;
}

function veriKlasoru() {
  return path.resolve(process.env.PLAN_VERI || path.join(BURASI, '..', 'veri'));
}

function bosDurum() {
  return {
    surum: 1, guncellendi: null, haftalar: [], gorevler: [], silinenler: [],
    seanslar: [], kapanislar: [], ayarlar: { haftalikDerinHedef: 20 },
    takvimAyna: {},     // görev kimliği → { e: Google etkinliği, i: imza } (plan-takvim.mjs)
    odak: null,         // { bas, bitis, baslik } — süren derin odak (Instagram kestirmesi sorar)
    hedefHaftalar: [],  // [{ bas: Pazartesi, hedefler: [≤3 metin], kuruldu: gün }] — "Haftayı kur"
    aliskanlik: {},     // gün → elle işaretlenen alışkanlıklar (hareket, derin); gerisi veriden hesaplanır
    kapilar: bosKapilar(),  // engelli uygulamalar: kip, "yine de aç" izni, telefon en son ne zaman sordu (kapi.mjs)
    saglik: {},         // gün → { su, kreatin, kalori, protein }
    alarmVerildi: {},   // gün → ['id@bas'] — alarm kestirmesine verilmiş bloklar (ikinci kez kurulmasın)
    pareto: null,       // haftanın en etkili işleri (pareto.mjs)
    paretoIstendi: null,
    oturumlar: null     // { zaman, liste: [{ id, baslik, durum, grup }] } — bilgisayardaki Claude oturumları (hat/plan-akil.mjs)
  };
}

/* ======================= alışkanlıklar =======================
   Beş alışkanlık; çoğu kendiliğinden işaretlenir:
     plan     Sabah planı      — o gün Bugünün 3'ünden en az biri seçili
     derin    90 dk derin iş   — o gün Odaklan ile ≥ 90 dk (ya da elle "sayaçsız yaptım")
     hareket  30 dk hareket    — yalnız elle
     kapanis  Günü kapat       — kapanış ritüeli yapıldı
     hafta    Haftalık gözden geçirme — bu hafta "Haftayı kur" kaydedildi ya da bu hafta önceden kuruldu
              (Pazar akşamı kurulan hafta, hem biten haftayı hem yeni haftayı işaretler)
   İstemcide (plan.js) aynı kural var; değişirse ikisi birlikte değişir. */
export const ALISKANLIKLAR = ['plan', 'derin', 'hareket', 'kapanis', 'hafta'];
const ELLE_ALISKANLIK = new Set(['derin', 'hareket']);
const DERIN_ESIK = 90;

/** Gün (YYYY-AA-GG) → o haftanın pazartesisi. */
export function haftaBasi(gun) {
  const t = new Date(gun + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/** Bir günde hangi alışkanlıklar yapıldı? */
export function gunAliskanliklari(d, gun) {
  const elle = new Set((d.aliskanlik && d.aliskanlik[gun]) || []);
  const hb = haftaBasi(gun);
  const derinDk = (d.seanslar || []).filter((s) => s.gun === gun && s.derin !== false).reduce((t, s) => t + s.dk, 0);
  return {
    plan: (d.gorevler || []).some((g) => g.gun === gun && g.ust),
    derin: derinDk >= DERIN_ESIK || elle.has('derin'),
    hareket: elle.has('hareket'),
    kapanis: (d.kapanislar || []).includes(gun),
    hafta: (d.hedefHaftalar || []).some((h) => h.kuruldu && h.kuruldu <= gun && (h.bas === hb || haftaBasi(h.kuruldu) === hb))
  };
}

const ODAK_EN_UZUN = 5 * 3600e3;                // unutulan odak en geç 5 saatte düşer
const KAPI_IZNI_DK = 10;                        // "Yine de geç" bu kadar dakika o uygulamayı serbest bırakır
export const SU_HEDEF = 8;                      // bardak (≈2 L)

/** Sağlık sayıları: tam sayı ve sınır içinde; değilse hata. Kestirmeler metin de gönderebilir. */
function sayi(v, ad, en) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.').trim()) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > en) throw new PlanHatasi(400, ad);
  return Math.round(n);
}
function saglikKaydi(d, gun) {
  const s = d.saglik[gun] || { su: 0, kreatin: false, kalori: 0, protein: 0 };
  d.saglik[gun] = s;
  return s;
}
/** Kestirmeden ya da ekrandan gelen sağlık değişikliği. Ekleme (su +1, kalori +650) ya da düz değer. */
function saglikUygula(d, gun, v) {
  const s = saglikKaydi(d, gun);
  if (v.su !== undefined) s.su = Math.max(0, Math.min(40, s.su + (v.su === true ? 1 : Math.round(Number(v.su)) || 0)));
  if (v.suYap !== undefined) s.su = sayi(v.suYap, 'su', 40);
  if (v.kreatin !== undefined) s.kreatin = v.kreatin === true || v.kreatin === 'true' || v.kreatin === 1 || v.kreatin === '1' || v.kreatin === 'evet';
  if (v.kalori !== undefined) s.kalori = Math.min(30000, s.kalori + sayi(v.kalori, 'kalori', 10000));
  if (v.protein !== undefined && v.protein !== '') s.protein = Math.min(3000, s.protein + sayi(v.protein, 'protein', 1000));
  if (v.kaloriYap !== undefined) s.kalori = sayi(v.kaloriYap, 'kalori', 30000);
  if (v.proteinYap !== undefined) s.protein = sayi(v.proteinYap, 'protein', 3000);
  if (!s.su && !s.kreatin && !s.kalori && !s.protein) delete d.saglik[gun];
  return d.saglik[gun] || { su: 0, kreatin: false, kalori: 0, protein: 0 };
}
export function saglikMetni(s) {
  const p = [`Su ${s.su}/${SU_HEDEF}`, s.kreatin ? 'kreatin ✓' : 'kreatin yok'];
  if (s.kalori) p.push(`${s.kalori} kcal${s.protein ? ` · ${s.protein} g protein` : ''}`);
  return p.join(' · ');
}
const ETKINLIK_ID = /^[A-Za-z0-9_-]{1,1024}$/;

const SEANS_ID = /^s-[0-9a-f]{10}$/;
const SAAT = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
function dakika(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }

/** Saat aralığı: ikisi birden null (saatsiz görev) ya da geçerli ve bit > bas. */
function saatAraligi(bas, bit) {
  if ((bas == null || bas === '') && (bit == null || bit === '')) return { bas: null, bit: null };
  if (typeof bas !== 'string' || !SAAT.test(bas) || bas === '24:00') throw new PlanHatasi(400, 'bas');
  if (typeof bit !== 'string' || !SAAT.test(bit)) throw new PlanHatasi(400, 'bit');
  if (dakika(bit) <= dakika(bas)) throw new PlanHatasi(400, 'aralik');
  return { bas, bit };
}

const SILINEN_SINIRI = 500;

/** Diskten gelen veriyi savunmacı biçimde temizler; bozuk satır tüm planı düşürmez. */
function gecerliDurum(v) {
  const d = bosDurum();
  if (!v || typeof v !== 'object') return d;
  d.guncellendi = typeof v.guncellendi === 'string' ? v.guncellendi : null;
  d.haftalar = Array.isArray(v.haftalar)
    ? v.haftalar.filter((h) => h && gecerliGun(h.bas) && gecerliGun(h.son)).slice(-12)
    : [];
  d.gorevler = Array.isArray(v.gorevler)
    ? v.gorevler.filter((g) => g && typeof g.id === 'string' && GOREV_ID.test(g.id)
        && gecerliGun(g.gun) && typeof g.baslik === 'string')
    : [];
  d.silinenler = Array.isArray(v.silinenler)
    ? v.silinenler.filter((id) => typeof id === 'string' && GOREV_ID.test(id)).slice(-SILINEN_SINIRI)
    : [];
  d.seanslar = Array.isArray(v.seanslar)
    ? v.seanslar.filter((s) => s && SEANS_ID.test(s.id) && gecerliGun(s.gun) && Number.isFinite(s.dk)).slice(-5000)
    : [];
  d.kapanislar = Array.isArray(v.kapanislar) ? v.kapanislar.filter(gecerliGun).slice(-1000) : [];
  const hedef = v.ayarlar && Number(v.ayarlar.haftalikDerinHedef);
  d.ayarlar = { haftalikDerinHedef: Number.isFinite(hedef) && hedef >= 0 && hedef <= 80 ? hedef : 20 };
  if (v.takvimAyna && typeof v.takvimAyna === 'object') {
    for (const [id, k] of Object.entries(v.takvimAyna)) {
      if (GOREV_ID.test(id) && k && typeof k.e === 'string' && ETKINLIK_ID.test(k.e) && typeof k.i === 'string') {
        d.takvimAyna[id] = { e: k.e, i: k.i };
      }
    }
  }
  if (v.odak && typeof v.odak.bitis === 'string' && !Number.isNaN(Date.parse(v.odak.bitis))) {
    d.odak = { bas: String(v.odak.bas || ''), bitis: v.odak.bitis, baslik: String(v.odak.baslik || '').slice(0, 300) };
  }
  d.hedefHaftalar = Array.isArray(v.hedefHaftalar)
    ? v.hedefHaftalar.filter((h) => h && gecerliGun(h.bas) && Array.isArray(h.hedefler))
      .map((h) => ({
        bas: h.bas,
        hedefler: h.hedefler.filter((x) => typeof x === 'string').map((x) => x.slice(0, 200)).slice(0, 3),
        kuruldu: gecerliGun(h.kuruldu) ? h.kuruldu : null
      })).slice(-60)
    : [];
  d.kapilar = kapilariTemizle(v.kapilar);
  if (v.saglik && typeof v.saglik === 'object' && !Array.isArray(v.saglik)) {
    const tam = (x, en) => (Number.isFinite(x) && x >= 0 && x <= en ? Math.round(x) : 0);
    for (const gun of Object.keys(v.saglik).filter(gecerliGun).sort().slice(-800)) {
      const s = v.saglik[gun];
      if (!s || typeof s !== 'object') continue;
      d.saglik[gun] = { su: tam(s.su, 40), kreatin: s.kreatin === true, kalori: tam(s.kalori, 30000), protein: tam(s.protein, 3000) };
    }
  }
  if (v.alarmVerildi && typeof v.alarmVerildi === 'object') {
    for (const gun of Object.keys(v.alarmVerildi).filter(gecerliGun).sort().slice(-3)) {
      const l = v.alarmVerildi[gun];
      if (Array.isArray(l)) d.alarmVerildi[gun] = l.filter((x) => typeof x === 'string').slice(-200);
    }
  }
  if (v.aliskanlik && typeof v.aliskanlik === 'object' && !Array.isArray(v.aliskanlik)) {
    for (const gun of Object.keys(v.aliskanlik).filter(gecerliGun).sort().slice(-400)) {
      const l = Array.isArray(v.aliskanlik[gun]) ? v.aliskanlik[gun].filter((a) => ELLE_ALISKANLIK.has(a)) : [];
      if (l.length) d.aliskanlik[gun] = [...new Set(l)];
    }
  }
  d.pareto = paretoGecerli(v.pareto);
  if (typeof v.paretoIstendi === 'string' && !Number.isNaN(Date.parse(v.paretoIstendi))) d.paretoIstendi = v.paretoIstendi;
  d.oturumlar = oturumlarTemizle(v.oturumlar);
  return d;
}

/* ======================= Claude oturumları =======================
   Bilgisayardaki görev (hat/plan-akil.mjs) birkaç dakikada bir masaüstü uygulamasındaki oturumların
   durumunu gönderir. Yalnız başlık + durum gelir; klasör, konuşma ya da içerik gelmez.
     bekliyor  oturum bir cevap ya da onay bekliyor      okunmadi  bitti ama sonucuna bakılmadı
     pr        açık bir PR'ı var                         */
export const OTURUM_DURUMLARI = ['bekliyor', 'okunmadi', 'pr'];
const OTURUM_ID = /^local_[0-9a-f-]{8,40}$/;

export function oturumlarTemizle(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.liste)) return null;
  const zaman = typeof v.zaman === 'string' && !Number.isNaN(Date.parse(v.zaman)) ? v.zaman : null;
  if (!zaman) return null;
  const tek = (x, n) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const liste = v.liste
    .filter((o) => o && typeof o.id === 'string' && OTURUM_ID.test(o.id) && OTURUM_DURUMLARI.includes(o.durum))
    .map((o) => ({ id: o.id, baslik: tek(o.baslik, 140) || 'Adsız oturum', durum: o.durum, grup: tek(o.grup, 60) || null }))
    .slice(0, 40);
  return { zaman, liste };
}

/** Bilgisayar 2 saattir göndermiyorsa liste eskidir (Telegram'a konmaz). */
export function oturumlarGuncelMi(o, simdi = Date.now()) {
  return Boolean(o && simdi - Date.parse(o.zaman) < 2 * 3600e3);
}

/** Odak sürüyor mu? Süresi geçmiş kayıt "sürmüyor" sayılır. */
function odakSuruyor(d, simdi = Date.now()) {
  return Boolean(d.odak && Date.parse(d.odak.bitis) > simdi);
}

/** Klasör ayrı bir dosya sisteminde mi? Coolify birimi bağlıysa evet; değilse veri her dağıtımda gider. */
function kaliciMi(klasor) {
  try { return fs.statSync(klasor).dev !== fs.statSync(path.dirname(klasor)).dev; }
  catch { return false; }
}

function yedekler(klasor) {
  try {
    return fs.readdirSync(path.join(klasor, 'yedek'))
      .filter((f) => /^plan-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
  } catch { return []; }
}

function yukle() {
  const klasor = veriKlasoru();
  if (bellek && bellek.klasor === klasor) return bellek;

  fs.mkdirSync(klasor, { recursive: true });
  const deneme = path.join(klasor, '.yazma-denemesi');
  fs.writeFileSync(deneme, 'x');               // yazılamıyorsa burada patlar → 503 depolama
  fs.unlinkSync(deneme);

  const dosya = path.join(klasor, 'plan.json');
  let durum = bosDurum();
  let uyari = null;
  if (fs.existsSync(dosya)) {
    try {
      durum = gecerliDurum(JSON.parse(fs.readFileSync(dosya, 'utf8')));
    } catch (h) {
      console.error('[plan] veri dosyası bozuk:', String(h && h.message).slice(0, 200));
      try { fs.renameSync(dosya, path.join(klasor, `plan.bozuk-${Date.now()}.json`)); } catch { /* yoksay */ }
      const son = yedekler(klasor).pop();
      if (son) {
        try {
          durum = gecerliDurum(JSON.parse(fs.readFileSync(path.join(klasor, 'yedek', son), 'utf8')));
          uyari = `Veri dosyası bozuktu; ${son.slice(5, 15)} yedeğinden açıldı.`;
        } catch { uyari = 'Veri dosyası ve son yedek bozuk; boş başlandı. Bozuk dosya saklandı.'; }
      } else {
        uyari = 'Veri dosyası bozuktu ve yedek yok; boş başlandı. Bozuk dosya saklandı.';
      }
    }
  }
  bellek = { klasor, dosya, durum, uyari, kalici: kaliciMi(klasor) };
  return bellek;
}

async function diskeYaz(b, durum) {
  // Günlük yedek: bugünün yedeği yoksa, üzerine yazmadan ÖNCE mevcut dosya kopyalanır.
  if (fs.existsSync(b.dosya)) {
    const klasor = path.join(b.klasor, 'yedek');
    const hedef = path.join(klasor, `plan-${new Date().toISOString().slice(0, 10)}.json`);
    if (!fs.existsSync(hedef)) {
      await fsp.mkdir(klasor, { recursive: true });
      await fsp.copyFile(b.dosya, hedef);
      const liste = yedekler(b.klasor);
      for (const eski of liste.slice(0, Math.max(0, liste.length - YEDEK_SAYISI))) {
        await fsp.unlink(path.join(klasor, eski)).catch(() => {});
      }
    }
  }
  // Atomik yazma: yarım kalan yazma eski dosyayı bozamaz.
  const gecici = b.dosya + '.gecici';
  await fsp.writeFile(gecici, JSON.stringify(durum), 'utf8');
  await fsp.rename(gecici, b.dosya);
}

/** Oku-değiştir-yaz tek parça ve sıralı: aynı anda iki cihazdan gelen değişiklik kaybolmaz.
    Önce kopya değiştirilir, diske yazılınca belleğe geçer — yazma düşerse bellek bozulmaz. */
function degistir(fn) {
  const is = zincir.then(async () => {
    const b = yukle();
    const kopya = structuredClone(b.durum);
    const sonuc = fn(kopya);
    kopya.guncellendi = new Date().toISOString();
    await diskeYaz(b, kopya);
    b.durum = kopya;
    return sonuc;
  });
  zincir = is.catch(() => {});
  return is;
}

/* ======================= kimlik ======================= */

const SIFRE_EN_AZ = 8;
const SIFRE_EN_COK = 128;

function ortamSifresi() {
  const s = process.env.PLAN_SIFRE || '';
  return s.length >= SIFRE_EN_AZ ? s : null;
}

function ortamIzi(s) {
  return crypto.createHash('sha256').update('dijital-profil/plan/ortam-sifresi/v1\0' + s).digest('hex');
}

/** Uygulamadan konan şifre: { sifre, ortam, degisti } ya da null. "ortam", değişiklik anındaki PLAN_SIFRE'nin izidir. */
function sifreKaydi() {
  const klasor = veriKlasoru();
  if (sifreBellek && sifreBellek.klasor === klasor) return sifreBellek.kayit;
  let kayit = null;
  try {
    const v = JSON.parse(fs.readFileSync(path.join(klasor, 'sifre.json'), 'utf8'));
    if (v && typeof v.sifre === 'string' && v.sifre.length >= SIFRE_EN_AZ && typeof v.ortam === 'string') kayit = v;
  } catch (h) {
    // İçerik günlüğe yazılmaz: JSON hata iletisi dosyadan parça taşıyabilir.
    if (h.code !== 'ENOENT') console.error('[plan] sifre.json okunamadı, PLAN_SIFRE geçerli:', h.code || h.name);
  }
  sifreBellek = { klasor, kayit };
  return kayit;
}

/** Geçerli şifre. PLAN_SIFRE yoksa plan kapalıdır; kayıt yalnız o günkü PLAN_SIFRE hâlâ aynıysa geçer. */
function sifre() {
  const o = ortamSifresi();
  if (!o) return null;
  const k = sifreKaydi();
  return k && k.ortam === ortamIzi(o) ? k.sifre : o;
}

function sifreYaz(yeni) {
  const klasor = veriKlasoru();
  const kayit = { sifre: yeni, ortam: ortamIzi(ortamSifresi()), degisti: new Date().toISOString() };
  fs.mkdirSync(klasor, { recursive: true });
  const dosya = path.join(klasor, 'sifre.json');
  fs.writeFileSync(dosya + '.gecici', JSON.stringify(kayit), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(dosya + '.gecici', dosya);
  sifreBellek = { klasor, kayit };
}

function makineAnahtari() {
  const s = process.env.PLAN_ANAHTAR || '';
  return s.length >= 24 ? s : null;
}

/** "Kafama at" kestirmesinin dar yetkili anahtarı: yalnız ekleyebilir. */
function kafaAnahtari() {
  const s = process.env.KAFA_ANAHTAR || '';
  return s.length >= 24 ? s : null;
}

function kafaYetkili(ctx) {
  const k = kafaAnahtari();
  const yetki = String(ctx.basliklar.authorization || '');
  return Boolean(k) && /^Bearer\s+/i.test(yetki) && esit(yetki.replace(/^Bearer\s+/i, '').trim(), k);
}

/** İstanbul'da bugünün tarihi (YYYY-AA-GG). */
export function istanbulBugun(simdi = new Date()) {
  const p = istanbulParcalari(simdi);
  return `${p.yil}-${String(p.ay + 1).padStart(2, '0')}-${String(p.gun).padStart(2, '0')}`;
}

// Anahtar sızarsa planı çöple doldurmasın: dakikada en çok bu kadar ekleme.
const KAFA_DAKIKA_SINIRI = 20;
let kafaIzleri = [];

/** Sabit süreli karşılaştırma; uzunluk farkı da sızmaz. */
function esit(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function imzala(govde, s) {
  const k = crypto.createHash('sha256').update('dijital-profil/plan/oturum/v1\0' + s).digest();
  return crypto.createHmac('sha256', k).update(govde).digest('base64url');
}

export function oturumUret(s, simdi = Date.now()) {
  const govde = 'v1.' + (simdi + OTURUM_OMRU);
  return govde + '.' + imzala(govde, s);
}

function oturumGecerliMi(deger, s, simdi = Date.now()) {
  const m = /^(v1\.(\d{10,16}))\.([A-Za-z0-9_-]{43})$/.exec(String(deger || ''));
  if (!m || Number(m[2]) <= simdi) return false;
  return esit(m[3], imzala(m[1], s));
}

function cerezOku(basliklar) {
  for (const p of String(basliklar.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === OTURUM_ADI) return p.slice(i + 1).trim();
  }
  return null;
}

function yetkili(ctx) {
  const s = sifre();
  if (!s) return false;
  const k = makineAnahtari();
  const yetki = String(ctx.basliklar.authorization || '');
  if (k && /^Bearer\s+/i.test(yetki) && esit(yetki.replace(/^Bearer\s+/i, '').trim(), k)) return true;
  return oturumGecerliMi(cerezOku(ctx.basliklar), s);
}

/** Yalnız giriş yapmış cihaz. Makine ve kestirme anahtarları şifreyi göremez, değiştiremez. */
function oturumlu(ctx) {
  const s = sifre();
  return Boolean(s) && oturumGecerliMi(cerezOku(ctx.basliklar), s);
}

function cerezBasligi(deger, ctx, omurMs) {
  const https = String(ctx.basliklar['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  const guvenli = process.env.NODE_ENV === 'production' || https;
  return `${OTURUM_ADI}=${deger}; Path=/; Max-Age=${Math.floor(omurMs / 1000)}; HttpOnly; SameSite=Strict${guvenli ? '; Secure' : ''}`;
}

/** Kilitliyse kalan dakikayı, değilse 0'ı döndürür. Yalnız YANLIŞ denemeler sayılır. */
function kilitDakikasi(ip) {
  const simdi = Date.now();
  toplamDeneme = toplamDeneme.filter((t) => simdi - t < DENEME_PENCERE);
  const izler = (denemeKayit.get(ip) || []).filter((t) => simdi - t < DENEME_PENCERE);
  if (izler.length) denemeKayit.set(ip, izler); else denemeKayit.delete(ip);
  const dolu = izler.length >= DENEME_KISI ? izler : toplamDeneme.length >= DENEME_TOPLAM ? toplamDeneme : null;
  if (!dolu) return 0;
  return Math.max(1, Math.ceil((DENEME_PENCERE - (simdi - Math.min(...dolu))) / 60e3));
}

function yanlisKaydet(ip) {
  const simdi = Date.now();
  if (denemeKayit.size > 5000) denemeKayit = new Map();
  const izler = denemeKayit.get(ip) || [];
  izler.push(simdi);
  denemeKayit.set(ip, izler);
  toplamDeneme.push(simdi);
}

/* ======================= takvim aynası ======================= */

let aynaZaman = null;
let aynaSuruyor = false;
let aynaTekrar = false;

/** Plan değişti: kısa bir beklemeyle takvimi güncelle (art arda değişiklikler tek tura iner). */
function aynaTetikle() {
  if (!aynaAcikMi()) return;
  clearTimeout(aynaZaman);
  aynaZaman = setTimeout(() => { planAynasiniCalistir().catch(() => {}); }, 1500);
  aynaZaman.unref?.();
}

/** Planın saatli işlerini Google Takvim'e yansıtır. Testler doğrudan çağırır. */
export async function planAynasiniCalistir(simdi = new Date()) {
  if (!aynaAcikMi()) return null;
  if (aynaSuruyor) { aynaTekrar = true; return null; }
  aynaSuruyor = true;
  try {
    await zincir;
    const b = yukle();
    const { kayit, sayilar } = await aynala(b.durum.gorevler, b.durum.takvimAyna || {}, simdi);
    const degisti = JSON.stringify(kayit) !== JSON.stringify(b.durum.takvimAyna || {});
    if (degisti) {
      // Bu arada silinen/eklenen görev olabilir: yalnız kaydı birleştir, görevlere dokunma.
      await degistir((d) => { d.takvimAyna = kayit; });
    }
    if (sayilar.hata) console.error('[plan] takvim aynası:', sayilar.hata, 'adım sonraki tura kaldı');
    return sayilar;
  } catch (h) {
    console.error('[plan] takvim aynası:', String((h && h.message) || h).slice(0, 160));
    return null;
  } finally {
    aynaSuruyor = false;
    if (aynaTekrar) { aynaTekrar = false; aynaTetikle(); }
  }
}

/** Sunucu açılınca: hemen bir tur, sonra 15 dakikada bir (kaçan adımlar için). */
export function planAynasiBaslat() {
  if (!aynaAcikMi()) return null;
  setTimeout(() => { planAynasiniCalistir().catch(() => {}); }, 8_000).unref();
  const t = setInterval(() => { planAynasiniCalistir().catch(() => {}); }, 15 * 60e3);
  t.unref();
  return t;
}

/** Bir günün görevleri (kopya) — Telegram hatırlatması okur, yazmaz. */
export async function planGorevleri(gun) {
  await zincir;
  const b = yukle();
  return b.durum.gorevler.filter((g) => g.gun === gun).map((g) => ({ ...g }));
}

/* ---------- Günün dersi (/ders) için dar kapılar: ders.mjs plan dosyasına kendisi dokunmaz ---------- */

/** Bugüne saatsiz iş ekler (dersten çıkan "bugün nerede uygulayacağım" satırı). Kimliğini döndürür. */
export async function planaIsEkle(baslik, not = '', kaynak = 'ders') {
  const temiz = String(baslik || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!temiz) throw new PlanHatasi(400, 'metin');
  const bugun = istanbulBugun();
  const id = await degistir((d) => {
    const g = {
      id: 'e-' + crypto.randomBytes(5).toString('hex'),
      gun: bugun, gunIlk: bugun, sira: sonSira(d, bugun) + 1,
      alan: null, baslik: temiz, dk: null, not: String(not || '').slice(0, 4000), bas: null, bit: null,
      bitti: false, bittiZaman: null, kaynak, olusturuldu: new Date().toISOString()
    };
    d.gorevler.push(g);
    return g.id;
  });
  aynaTetikle();
  return id;
}

/** Bugünün işini bitti/bitmedi yapar (CRM'deki DeepCore ekranı; crm-gorunum.mjs). Başka günün işine dokunmaz. */
export async function planIsaretle(id, bitti) {
  await degistir((d) => {
    if (gorevBul(d, id).gun !== istanbulBugun()) throw new PlanHatasi(404, 'gorev');
    return islemUygula(d, { islem: 'isaretle', id, bitti });
  });
  aynaTetikle();
}

/** Verilen işlerin bitiş zamanı: { kimlik: ISO | null }. Silinmiş iş sonuçta yer almaz. */
export async function planGorevDurumlari(idler) {
  await zincir;
  const istenen = new Set(idler);
  const sonuc = {};
  for (const g of yukle().durum.gorevler) if (istenen.has(g.id)) sonuc[g.id] = g.bitti ? (g.bittiZaman || g.olusturuldu) : null;
  return sonuc;
}

/** Telegram için: günün alışkanlıkları + o haftanın hedefleri (kopya, yalnız okur). */
export async function planGunOzeti(gun) {
  await zincir;
  const d = yukle().durum;
  const hb = haftaBasi(gun);
  const h = d.hedefHaftalar.find((x) => x.bas === hb);
  return {
    aliskanlik: gunAliskanliklari(d, gun), hedefler: h ? h.hedefler.slice() : [], saglik: d.saglik[gun] ? { ...d.saglik[gun] } : null,
    // Pazartesi sabahı: yeni haftanın en etkili işleri
    pareto: gun === hb && d.pareto && d.pareto.hafta === hb ? { toplam: d.pareto.toplam, isler: paretoAcik(d) } : null,
    oturumlar: oturumlarGuncelMi(d.oturumlar) ? d.oturumlar.liste.map((o) => ({ ...o })) : null
  };
}

/** Uygulama kapısı: { id, kip, izinli }. Uygulama adı verilmezse Instagram (ilk kurulan otomasyon ad göndermez).
    telefondan = kestirme anahtarıyla soruldu → "telefona bağlı" kaydı günde bir kez yazılır. */
export async function planKapi(ad, telefondan, simdi = Date.now()) {
  await zincir;
  const id = ad === null || ad === undefined ? 'instagram' : kapiKimligi(ad);
  const k = yukle().durum.kapilar;
  const sonuc = { id, kip: kapiKipi(k, id), izinli: kapiIzinli(k, id, simdi) };
  const gun = istanbulBugun(new Date(simdi));
  if (telefondan && bilinen(k, id) && k.sorulan[id] !== gun) {
    // Kayıt yalnız bilgi amaçlı: disk yazamazsa kapı yine karar verir.
    await degistir((d) => { d.kapilar.sorulan[id] = gun; }).catch((h) => console.error('[plan] kapı kaydı:', h.code || h.name));
  }
  return sonuc;
}

/** Bugünün saati gelip 10 dk geçmiş ama başlanmamış blokları (Telegram dürtmesi için).
    Odak sürüyorsa ya da blok saatinden beri bir odak seansı bittiyse "başladı" sayılır. */
export async function planBaslamayanBloklar(simdi = new Date(), gecikme = 10) {
  await zincir;
  const d = yukle().durum;
  if (odakSuruyor(d, simdi.getTime())) return [];
  const p = istanbulParcalari(simdi);
  const gun = istanbulBugun(simdi);
  const an = p.saat * 60 + p.dakika;
  return d.gorevler.filter((g) => {
    if (g.gun !== gun || g.bitti || !g.bas || !g.bit) return false;
    const bas = dakika(g.bas), bit = dakika(g.bit);
    if (an < bas + gecikme || an >= Math.min(bit, bas + 60)) return false;
    const basZaman = simdi.getTime() - (an - bas) * 60e3;
    return !d.seanslar.some((s) => s.gun === gun && (s.gorevId === g.id || Date.parse(s.bitti) >= basZaman));
  }).map((g) => ({ id: g.id, baslik: g.baslik, bas: g.bas, bit: g.bit }));
}

/** Derin odak sürüyor mu? */
export async function planOdakta() {
  await zincir;
  return odakSuruyor(yukle().durum);
}

/** Kestirme anahtarı (KAFA_ANAHTAR) ile mi gelindi? */
export function planKafaYetkili(basliklar) { return kafaYetkili({ basliklar }); }
export function planKafaKuruluMu() { return Boolean(kafaAnahtari()); }

/* Toplantı ekranı (/toplanti) AYNI girişi kullanır: ayrı şifre yok, aynı çerez, aynı makine anahtarı. */
export function planKurulduMu() { return Boolean(sifre()); }
export function planYetkili(basliklar) { return yetkili({ basliklar }); }
/** Makine anahtarı (Bearer PLAN_ANAHTAR) sabit süreli karşılaştırma için dışarı da açık. */
export function anahtarEsit(gelen, beklenen) { return Boolean(gelen && beklenen) && esit(gelen, beklenen); }

/** Başka siteden gelen istek mi? Origin varsa ana makineyle aynı olmalı. */
export function kokenUyarMi(koken, b) {
  let h;
  try { h = new URL(koken).host; } catch { return false; }
  const ileri = String(b['x-forwarded-host'] || '').split(',')[0].trim();
  return h === b.host || (ileri !== '' && h === ileri);
}

/* ======================= plan işlemleri ======================= */

function gunDogrula(s) { if (!gecerliGun(s)) throw new PlanHatasi(400, 'gun'); return s; }

function metin(s, ad, sinir) {
  if (typeof s !== 'string' || s.length > sinir) throw new PlanHatasi(400, ad);
  return s;
}

function hedefNo(n) {
  if (![1, 2, 3].includes(n)) throw new PlanHatasi(400, 'hedef');
  return n;
}

function gorevBul(d, id) {
  if (typeof id !== 'string' || !GOREV_ID.test(id)) throw new PlanHatasi(400, 'id');
  const g = d.gorevler.find((x) => x.id === id);
  if (!g) throw new PlanHatasi(404, 'gorev');
  return g;
}

function sonSira(d, gun) {
  return d.gorevler.reduce((m, g) => (g.gun === gun && Number.isFinite(g.sira) ? Math.max(m, g.sira) : m), -1);
}

function tasi(d, g, gun) {
  if (g.gun === gun) return;
  const sira = sonSira(d, gun) + 1;          // görev yeni güne geçmeden ÖNCE: kendi eski sırasını saymasın
  g.gun = gun;
  g.sira = sira;
}

function islemUygula(d, v) {
  const simdi = new Date().toISOString();
  switch (v.islem) {
    case 'isaretle': {
      const g = gorevBul(d, v.id);
      g.bitti = v.bitti === true;
      g.bittiZaman = g.bitti ? simdi : null;
      return { gorev: g };
    }
    case 'ekle': {
      const gun = gunDogrula(v.gun);
      const gs = gorevSatiri(metin(v.metin, 'metin', 600));
      if (!gs.baslik) throw new PlanHatasi(400, 'metin');
      const g = {
        id: 'e-' + crypto.randomBytes(5).toString('hex'),
        gun, gunIlk: gun, sira: sonSira(d, gun) + 1,
        alan: gs.alan, baslik: gs.baslik.slice(0, 300), dk: gs.dk, not: gs.not.slice(0, 4000),
        bas: gs.bas || null, bit: gs.bit || null,
        bitti: false, bittiZaman: null, kaynak: 'elle', olusturuldu: simdi
      };
      if (v.hedef != null) g.hedef = hedefNo(v.hedef);
      d.gorevler.push(g);
      return { gorev: g };
    }
    case 'tasi': {
      const g = gorevBul(d, v.id);
      tasi(d, g, gunDogrula(v.gun));
      return { gorev: g };
    }
    case 'tasiCok': {                                   // "geçmişten kalanı bugüne al"
      const gun = gunDogrula(v.gun);
      if (!Array.isArray(v.idler) || v.idler.length > 300) throw new PlanHatasi(400, 'idler');
      const tasinan = [];
      for (const id of v.idler) {
        if (typeof id !== 'string' || !GOREV_ID.test(id)) continue;
        const g = d.gorevler.find((x) => x.id === id);
        if (g && !g.bitti && g.gun !== gun) { tasi(d, g, gun); tasinan.push(g); }
      }
      return { gorevler: tasinan };
    }
    case 'sil': {
      const i = d.gorevler.findIndex((x) => x.id === v.id);
      if (typeof v.id !== 'string' || !GOREV_ID.test(v.id)) throw new PlanHatasi(400, 'id');
      if (i < 0) throw new PlanHatasi(404, 'gorev');
      const [g] = d.gorevler.splice(i, 1);
      // Bilerek silinen plan görevi, plan yeniden yüklenince dirilmesin.
      if (g.kaynak === 'plan') d.silinenler = [...(d.silinenler || []), g.id].slice(-SILINEN_SINIRI);
      return { gorev: g };
    }
    case 'duzenle': {
      const g = gorevBul(d, v.id);
      if (v.baslik !== undefined) {
        const b = metin(v.baslik, 'baslik', 300).trim();
        if (!b) throw new PlanHatasi(400, 'baslik');
        g.baslik = b;
      }
      if (v.not !== undefined) g.not = metin(v.not, 'not', 4000).trim();
      if (v.dk !== undefined) {
        if (v.dk !== null && (!Number.isInteger(v.dk) || v.dk < 0 || v.dk > 1440)) throw new PlanHatasi(400, 'dk');
        g.dk = v.dk;
      }
      if (v.bas !== undefined || v.bit !== undefined) Object.assign(g, saatAraligi(v.bas ?? null, v.bit ?? null));
      if (v.ust !== undefined) g.ust = v.ust === true;      // "Bugünün 3'ü"
      if (v.kadran !== undefined) {                          // önem/aciliyet: 1 acil+önemli · 2 önemli · 3 acil · 4 ikisi de değil
        if (v.kadran !== null && ![1, 2, 3, 4].includes(v.kadran)) throw new PlanHatasi(400, 'kadran');
        g.kadran = v.kadran;
        delete g.oneri;                                      // karar verildi: öneri düşer
      }
      if (v.hedef !== undefined) {                           // haftanın hangi hedefine hizmet ediyor (1-3)
        if (v.hedef === null) delete g.hedef; else g.hedef = hedefNo(v.hedef);
      }
      g.duzenlendi = true;               // sonraki plan yüklemesi elle düzeltmeyi ezmez
      return { gorev: g };
    }
    /* ---------- derin odak seansı ---------- */
    case 'seansKaydet': {
      const gun = gunDogrula(v.gun);
      if (!Number.isInteger(v.dk) || v.dk < 1 || v.dk > 600) throw new PlanHatasi(400, 'dk');
      if (v.gorevId != null && !(typeof v.gorevId === 'string' && GOREV_ID.test(v.gorevId))) throw new PlanHatasi(400, 'gorevId');
      const s = {
        id: 's-' + crypto.randomBytes(5).toString('hex'), gun, dk: v.dk,
        baslik: metin(v.baslik ?? '', 'baslik', 300).trim(),
        gorevId: v.gorevId || null,
        derin: v.derin !== false, kesildi: v.kesildi === true, bitti: simdi
      };
      d.seanslar.push(s);
      d.seanslar = d.seanslar.slice(-5000);
      return { seans: s };
    }
    case 'kapanis': {
      const gun = gunDogrula(v.gun);
      if (!d.kapanislar.includes(gun)) d.kapanislar.push(gun);
      return { gun };
    }
    case 'odak': {
      // Derin odak başladı/bitti. Instagram kestirmesi /api/plan/odak ile bunu sorar.
      if (v.bitis === null) { d.odak = null; return { odak: null }; }
      const bitis = Date.parse(v.bitis);
      if (typeof v.bitis !== 'string' || Number.isNaN(bitis)) throw new PlanHatasi(400, 'bitis');
      const simdiMs = Date.now();
      if (bitis <= simdiMs) { d.odak = null; return { odak: null }; }
      d.odak = {
        bas: new Date(simdiMs).toISOString(),
        bitis: new Date(Math.min(bitis, simdiMs + ODAK_EN_UZUN)).toISOString(),
        baslik: metin(v.baslik ?? '', 'baslik', 300).trim()
      };
      return { odak: d.odak };
    }
    case 'haftaKur': {
      // Haftanın en çok 3 hedefi. Kaydetmek o haftanın "gözden geçirme" alışkanlığını da işaretler.
      const bas = gunDogrula(v.bas);
      if (haftaBasi(bas) !== bas) throw new PlanHatasi(400, 'bas');
      if (!Array.isArray(v.hedefler) || v.hedefler.length > 3) throw new PlanHatasi(400, 'hedefler');
      const hedefler = v.hedefler.map((x) => metin(x, 'hedefler', 200).replace(/\s+/g, ' ').trim()).filter(Boolean);
      const h = { bas, hedefler, kuruldu: istanbulBugun() };
      d.hedefHaftalar = (d.hedefHaftalar || []).filter((x) => x.bas !== bas).concat(h)
        .sort((a, b) => a.bas.localeCompare(b.bas)).slice(-60);
      return { hafta: h };
    }
    case 'paretoIste': {
      // "Yenile": işçi bir sonraki turda (≈15 sn) yeni özet hazırlar; o gelene kadar eskisi durur.
      if (yigin(d, istanbulBugun()).length < PARETO_EN_AZ_YIGIN) throw new PlanHatasi(409, 'az');
      d.paretoIstendi = simdi;
      return { paretoIstendi: simdi };
    }
    case 'kapiIzni': {
      // Odak ekranında 30 sn bekledikten sonra "Yine de aç": kapı yalnız o uygulama için 10 dk susar.
      const id = v.uygulama === undefined ? 'instagram' : v.uygulama;
      if (typeof id !== 'string' || !bilinen(d.kapilar, id)) throw new PlanHatasi(400, 'uygulama');
      d.kapilar.izin[id] = new Date(Date.now() + KAPI_IZNI_DK * 60e3).toISOString();
      return { kapiIzni: d.kapilar.izin[id] };
    }
    case 'kapiKip': {
      if (typeof v.uygulama !== 'string' || !bilinen(d.kapilar, v.uygulama)) throw new PlanHatasi(400, 'uygulama');
      if (!KAPI_KIPLERI.includes(v.kip)) throw new PlanHatasi(400, 'kip');
      d.kapilar.kip[v.uygulama] = v.kip;
      return { kapi: kapiListesi(d.kapilar) };
    }
    case 'kapiEkle': {
      const s = kapiEkle(d.kapilar, v.ad);
      if (s.sebep) throw new PlanHatasi(s.sebep === 'ad' ? 400 : 409, s.sebep);
      return { id: s.id, kapi: kapiListesi(d.kapilar) };
    }
    case 'kapiSil': {
      if (!kapiSil(d.kapilar, v.uygulama)) throw new PlanHatasi(404, 'uygulama');
      return { kapi: kapiListesi(d.kapilar) };
    }
    case 'saglik': {
      const gun = gunDogrula(v.gun);
      if (gun > istanbulBugun()) throw new PlanHatasi(400, 'gun');
      return { gun, saglik: saglikUygula(d, gun, v) };
    }
    case 'aliskanlik': {
      const gun = gunDogrula(v.gun);
      if (!ELLE_ALISKANLIK.has(v.ad)) throw new PlanHatasi(400, 'ad');
      if (gun > istanbulBugun()) throw new PlanHatasi(400, 'gun');
      const l = new Set(d.aliskanlik[gun] || []);
      if (v.yapildi === true) l.add(v.ad); else l.delete(v.ad);
      if (l.size) d.aliskanlik[gun] = [...l]; else delete d.aliskanlik[gun];
      return { gun, aliskanlik: d.aliskanlik[gun] || [] };
    }
    case 'hedef': {
      if (!Number.isInteger(v.saat) || v.saat < 0 || v.saat > 80) throw new PlanHatasi(400, 'saat');
      d.ayarlar.haftalikDerinHedef = v.saat;
      return { ayarlar: d.ayarlar };
    }
    default:
      throw new PlanHatasi(400, 'islem');
  }
}

/**
 * plan.md'yi mevcut duruma işler.
 * - Plan görevinin kimliği İLK günü + başlığından türer → aynı plan tekrar yüklenince kopya oluşmaz.
 * - Yapılmış, taşınmış ya da elle düzeltilmiş görev planda yoksa bile SİLİNMEZ.
 * - Kullanıcının sildiği plan görevi geri GETİRİLMEZ (atlanan).
 * - Elle eklenen görevlere (kaynak: elle) hiç dokunulmaz.
 */
export function birlestir(d, p, simdi = new Date().toISOString()) {
  const ozet = { eklenen: 0, guncellenen: 0, silinen: 0, korunan: 0, atlanan: 0 };
  const aralik = new Set(p.gunler.map((g) => g.gun));
  const gorulen = new Set();
  const silinmis = new Set(d.silinenler || []);

  for (const gun of p.gunler) {
    const sayac = new Map();
    gun.gorevler.forEach((t, i) => {
      const k = anahtar(t.baslik);
      const n = sayac.get(k) || 0;
      sayac.set(k, n + 1);
      const id = 'p-' + crypto.createHash('sha256').update(gun.gun + '|' + k + (n ? '|#' + n : '')).digest('hex').slice(0, 12);
      gorulen.add(id);
      if (silinmis.has(id)) { ozet.atlanan++; return; }
      const var_ = d.gorevler.find((g) => g.id === id);
      if (var_) {
        let degisti = false;
        if (!var_.duzenlendi) {
          for (const a of ['baslik', 'alan', 'dk', 'not', 'bas', 'bit']) {
            const yeni = t[a] ?? null;
            if ((var_[a] ?? null) !== yeni) { var_[a] = yeni; degisti = true; }
          }
        }
        if (var_.gun === gun.gun) var_.sira = i;
        if (degisti) ozet.guncellenen++; else ozet.korunan++;
      } else {
        d.gorevler.push({
          id, gun: gun.gun, gunIlk: gun.gun, sira: i,
          alan: t.alan, baslik: t.baslik, dk: t.dk, not: t.not, bas: t.bas || null, bit: t.bit || null,
          bitti: false, bittiZaman: null, kaynak: 'plan', olusturuldu: simdi
        });
        ozet.eklenen++;
      }
    });
  }

  d.gorevler = d.gorevler.filter((g) => {
    if (g.kaynak !== 'plan' || !aralik.has(g.gunIlk) || gorulen.has(g.id)) return true;
    if (g.bitti || g.duzenlendi || g.gun !== g.gunIlk) { ozet.korunan++; return true; }
    ozet.silinen++;
    return false;
  });

  const gunler = [...aralik].sort();
  const hafta = { bas: gunler[0], son: gunler[gunler.length - 1], baslik: p.baslik, not: p.not, yuklendi: simdi };
  d.haftalar = d.haftalar.filter((h) => h.bas !== hafta.bas).concat(hafta)
    .sort((a, b) => a.bas.localeCompare(b.bas)).slice(-12);
  return ozet;
}

/* ======================= HTTP ======================= */

function cevap(durum, veri, ek = {}) {
  return {
    durum,
    basliklar: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...ek },
    govde: JSON.stringify(veri)
  };
}

function jsonGovde(ctx) {
  if (!ctx.govde || !ctx.govde.length) return {};
  let v;
  try { v = JSON.parse(ctx.govde.toString('utf8')); } catch { throw new PlanHatasi(400, 'json'); }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

const DEPOLAMA_HATALARI = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'ENOSPC', 'EEXIST', 'EISDIR']);

/**
 * @param {{ yontem: string, yol: string, basliklar: Record<string,string>, govde?: Buffer, ip: string }} ctx
 * @returns {Promise<{ durum: number, basliklar: Record<string,string>, govde: string }>}
 */
export async function planIstegi(ctx) {
  const s = sifre();
  if (!s) return cevap(503, { sebep: 'kurulmadi' });

  if (ctx.yontem === 'POST') {
    // İstek sahteciliğine karşı: form JSON gönderemez, başka siteden gelen Origin reddedilir.
    if (!String(ctx.basliklar['content-type'] || '').toLowerCase().startsWith('application/json')) {
      return cevap(415, { sebep: 'tur' });
    }
    if (ctx.basliklar.origin && !kokenUyarMi(ctx.basliklar.origin, ctx.basliklar)) {
      return cevap(403, { sebep: 'koken' });
    }
  }

  try {
    switch (ctx.yol) {
      case '/api/plan': {
        if (ctx.yontem !== 'GET') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        await zincir;                                   // okuma, kendinden önce gelen her yazmayı görür
        const b = yukle();
        return cevap(200, {
          kalici: b.kalici, uyari: b.uyari, guncellendi: b.durum.guncellendi, surum: SURUM,
          haftalar: b.durum.haftalar, gorevler: b.durum.gorevler,
          seanslar: b.durum.seanslar.slice(-1500),
          kapanislar: b.durum.kapanislar, ayarlar: b.durum.ayarlar,
          hedefHaftalar: b.durum.hedefHaftalar, aliskanlik: b.durum.aliskanlik, saglik: b.durum.saglik,
          odak: odakSuruyor(b.durum) ? b.durum.odak : null,
          takvimAyna: aynaAcikMi(),
          kapi: kapiListesi(b.durum.kapilar),
          pareto: b.durum.pareto, paretoIstendi: b.durum.paretoIstendi,
          oturumlar: b.durum.oturumlar
        });
      }
      case '/api/plan/kestirme': {
        // Kestirme kurulum sayfası (menü → iPhone kestirmeleri): giriş yapmış sahibine anahtarı verir ki
        // telefonda kopyala-yapıştırla kursun. Kestirme anahtarının kendisi bunu OKUYAMAZ.
        if (ctx.yontem !== 'GET') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        return cevap(200, { anahtar: kafaAnahtari() });
      }
      case '/api/plan/odak': {
        // iPhone otomasyonu "Instagram açıldığında" bunu sorar: düz metin "evet" / "hayir".
        if (ctx.yontem !== 'GET') return cevap(405, { sebep: 'yontem' });
        if (!kafaYetkili(ctx) && !yetkili(ctx)) {
          return cevap(kafaAnahtari() ? 401 : 503, { sebep: kafaAnahtari() ? 'anahtar' : 'kapali' });
        }
        await zincir;
        const odakta = odakSuruyor(yukle().durum);
        return { durum: 200, basliklar: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, govde: odakta ? 'evet' : 'hayir' };
      }
      case '/api/plan/alarmlar': {
        // iPhone "Plan alarmları" kestirmesi: bugünün henüz gelmemiş saat blokları → [{ saat, ad }].
        // Bir kez verilen blok yeniden verilmez (kestirme gün içinde birkaç kez çalışsa da alarm çoğalmaz);
        // saati değişen blok yeni saatiyle yeniden gelir.
        if (ctx.yontem !== 'GET') return cevap(405, { sebep: 'yontem' });
        if (!kafaYetkili(ctx) && !yetkili(ctx)) {
          return cevap(kafaAnahtari() ? 401 : 503, { sebep: kafaAnahtari() ? 'anahtar' : 'kapali' });
        }
        const simdi = new Date();
        const p = istanbulParcalari(simdi);
        const an = p.saat * 60 + p.dakika;
        const bugun = istanbulBugun(simdi);
        const liste = await degistir((d) => {
          const verilen = new Set(d.alarmVerildi[bugun] || []);
          const yeni = d.gorevler
            .filter((g) => g.gun === bugun && !g.bitti && g.bas && dakika(g.bas) > an && !verilen.has(g.id + '@' + g.bas))
            .sort((a, b) => dakika(a.bas) - dakika(b.bas));
          d.alarmVerildi = { [bugun]: [...verilen, ...yeni.map((g) => g.id + '@' + g.bas)].slice(-200) };
          return yeni.map((g) => ({ saat: g.bas, ad: g.baslik.slice(0, 60) }));
        });
        return cevap(200, liste);
      }
      case '/api/plan/saglik': {
        // iPhone kestirmeleri: { su: 1 } · { kreatin: true } · { kalori: 650, protein: 35 } bugüne eklenir.
        // Yanıt düz metin: bildirimde gösterilecek günün özeti.
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!kafaYetkili(ctx) && !yetkili(ctx)) {
          return cevap(kafaAnahtari() ? 401 : 503, { sebep: kafaAnahtari() ? 'anahtar' : 'kapali' });
        }
        const v = jsonGovde(ctx);
        const izinli = {};
        for (const k of ['su', 'kreatin', 'kalori', 'protein']) if (v[k] !== undefined && v[k] !== null) izinli[k] = v[k];
        if (!Object.keys(izinli).length) throw new PlanHatasi(400, 'bos');
        const bugun = istanbulBugun();
        const s = await degistir((d) => saglikUygula(d, bugun, izinli));
        return { durum: 200, basliklar: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, govde: 'Bugün: ' + saglikMetni(s) };
      }
      case '/api/plan/giris': {
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        const kilit = kilitDakikasi(ctx.ip);
        if (kilit) return cevap(429, { sebep: 'kilit', dakika: kilit });
        const v = jsonGovde(ctx);
        if (typeof v.sifre !== 'string' || !esit(v.sifre, s)) {
          yanlisKaydet(ctx.ip);
          return cevap(401, { sebep: 'sifre' });
        }
        denemeKayit.delete(ctx.ip);
        return cevap(200, { tamam: true }, { 'Set-Cookie': cerezBasligi(oturumUret(s), ctx, OTURUM_OMRU) });
      }
      case '/api/plan/sifre': {
        // Menü → Şifre: giriş yapmış cihaz şifreyi görür (GET) ve değiştirir (POST { yeni }).
        if (ctx.yontem !== 'GET' && ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!oturumlu(ctx)) return cevap(401, { sebep: 'oturum' });
        const { kalici } = yukle();
        if (ctx.yontem === 'GET') return cevap(200, { sifre: s, kalici });
        const { yeni } = jsonGovde(ctx);
        if (typeof yeni !== 'string' || yeni.length < SIFRE_EN_AZ) throw new PlanHatasi(400, 'kisa');
        if (yeni.length > SIFRE_EN_COK) throw new PlanHatasi(400, 'uzun');
        if (yeni !== yeni.trim() || /\p{Cc}/u.test(yeni)) throw new PlanHatasi(400, 'bosluk');
        sifreYaz(yeni);
        // Eski şifreyle açılmış oturumlar düşer; değiştiren cihaz yeni çerezle açık kalır.
        return cevap(200, { tamam: true, kalici }, { 'Set-Cookie': cerezBasligi(oturumUret(yeni), ctx, OTURUM_OMRU) });
      }
      case '/api/plan/cikis': {
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        return cevap(200, { tamam: true }, { 'Set-Cookie': cerezBasligi('', ctx, 0) });
      }
      case '/api/plan/islem': {
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        const v = jsonGovde(ctx);
        const sonuc = await degistir((d) => islemUygula(d, v));
        aynaTetikle();
        return cevap(200, { tamam: true, ...sonuc });
      }
      case '/api/plan/kafa': {
        // iPhone "Kafama at" kestirmesi: dikte edilen metin bugüne saatsiz iş olarak düşer.
        // Kestirmenin anahtarı yalnız buraya yetkilidir; plana ait hiçbir şeyi döndürmez.
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!kafaYetkili(ctx) && !yetkili(ctx)) {
          return cevap(kafaAnahtari() ? 401 : 503, { sebep: kafaAnahtari() ? 'anahtar' : 'kapali' });
        }
        const simdi = Date.now();
        kafaIzleri = kafaIzleri.filter((t) => simdi - t < 60e3);
        if (kafaIzleri.length >= KAFA_DAKIKA_SINIRI) return cevap(429, { sebep: 'cok-fazla' });
        const v = jsonGovde(ctx);
        if (typeof v.metin !== 'string') throw new PlanHatasi(400, 'metin');
        const ham = v.metin.replace(/\s+/g, ' ').trim().slice(0, KAFA_EN_UZUN);
        if (!ham) throw new PlanHatasi(400, 'metin');
        const baslik = kafaBasligi(ham);
        kafaIzleri.push(simdi);
        const bugun = istanbulBugun();
        // Cümle olduğu gibi eklenir ve sıraya girer; bilgisayardaki Claude sonra işlere ayırıp öneri yazar.
        await degistir((d) => {
          d.gorevler.push({
            id: 'e-' + crypto.randomBytes(5).toString('hex'),
            gun: bugun, gunIlk: bugun, sira: sonSira(d, bugun) + 1,
            alan: null, baslik, dk: null, not: '', bas: null, bit: null,
            bitti: false, bittiZaman: null, kaynak: 'kafa', olusturuldu: new Date().toISOString(),
            bekliyor: true, ham, hamBaslik: baslik
          });
        });
        aynaTetikle();
        return cevap(200, { tamam: true, baslik, adet: 1 });
      }
      case '/api/plan/kuyruk': {
        // Bilgisayardaki Claude'un sırası. GET: bekleyen cümleler. POST: bir cümlenin sonucu.
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        const bugun = istanbulBugun();
        if (ctx.yontem === 'GET') {
          await zincir;
          const d = yukle().durum;
          const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
          return cevap(200, {
            bugun, gunAdi: GUNLER[new Date(bugun + 'T12:00:00Z').getUTCDay()],
            akil: akilOzeti(),               // işçinin sağlığı ve son hatası: giriş sorunu uzaktan görülsün
            pareto: paretoIsi(d, bugun, haftaBasi(bugun)),   // haftanın özeti gerekiyorsa yığın; gerekmiyorsa null
            sunucuda: akilSunucuda(),        // true: sunucudaki işçi işliyor, bilgisayar sırayı ona bırakır
            uclu: d.gorevler.filter((g) => g.gun === bugun && g.ust && !g.bitti).map((g) => g.baslik).slice(0, 3),
            bekleyen: d.gorevler.filter((g) => g.bekliyor && !g.bitti).slice(0, 10).map((g) => ({ id: g.id, metin: g.ham || g.baslik }))
          });
        }
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        const v = jsonGovde(ctx);
        if (typeof v.id !== 'string') throw new PlanHatasi(400, 'id');
        const isler = isleriTemizle(v.isler);              // null = çözülemedi: cümle olduğu gibi kalır
        const adet = await degistir((d) => {
          const g = d.gorevler.find((x) => x.id === v.id);
          if (!g || !g.bekliyor) return 0;
          delete g.bekliyor;
          const ilk = g.hamBaslik ?? g.ham; delete g.ham; delete g.hamBaslik;
          // Kullanıcı bu arada işi elle değiştirdiyse (başlık, kadran, saat, bitti) dokunma.
          if (!isler || g.bitti || g.kadran || g.bas || g.baslik !== ilk) return 0;
          const zaman = new Date().toISOString();
          isler.forEach((i, n) => {
            const gun = i.gun && i.gun >= bugun ? i.gun : bugun;
            const hedef = n === 0 ? g : {
              id: 'e-' + crypto.randomBytes(5).toString('hex'),
              alan: null, dk: null, not: '', bitti: false, bittiZaman: null, kaynak: 'kafa', olusturuldu: zaman
            };
            if (n > 0 || gun !== g.gun) { hedef.gun = gun; hedef.gunIlk = gun; hedef.sira = sonSira(d, gun) + 1; }
            hedef.baslik = i.baslik; hedef.bas = i.bas; hedef.bit = i.bit;
            // Kurucu "onay adımı olmasın" dedi: Claude'un sınıfı doğrudan uygulanır (elle değiştirilebilir).
            // Yalnız "gereksiz" (4) öneri olarak kalır; silmeye insan karar verir.
            if (i.kadran === 4) hedef.oneri = 4; else hedef.kadran = i.kadran;
            if (n > 0) d.gorevler.push(hedef);
          });
          return isler.length;
        });
        aynaTetikle();
        return cevap(200, { tamam: true, adet });
      }
      case '/api/plan/pareto': {
        // İşçinin seçtiği haftanın en etkili işleri. Hiçbir işe dokunmaz, yalnız listeyi yazar.
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        const v = jsonGovde(ctx);
        const bugun = istanbulBugun();
        const hafta = haftaBasi(bugun);
        const adet = await degistir((d) => {
          if (!paretoGerekli(d, bugun, hafta)) return 0;     // bu arada başka işçi yazdı ya da yığın eridi
          const p = paretoTemizle(v.sec, d, bugun, hafta);
          if (!p) throw new PlanHatasi(400, 'sec');
          d.pareto = p;
          d.paretoIstendi = null;
          return p.sec.length;
        });
        return cevap(200, { tamam: true, adet });
      }
      case '/api/plan/oturumlar': {
        // Bilgisayardaki görev oturum durumlarını gönderir (Bearer PLAN_ANAHTAR). Her gönderim öncekinin yerine geçer.
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        const o = oturumlarTemizle({ ...jsonGovde(ctx), zaman: new Date().toISOString() });
        if (!o) throw new PlanHatasi(400, 'liste');
        await degistir((d) => { d.oturumlar = o; });
        return cevap(200, { tamam: true, adet: o.liste.length });
      }
      case '/api/plan/yukle': {
        if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
        if (!yetkili(ctx)) return cevap(401, { sebep: 'oturum' });
        const v = jsonGovde(ctx);
        if (typeof v.metin !== 'string' || !v.metin.trim()) throw new PlanHatasi(400, 'metin');
        const p = planAyristir(v.metin);
        if (!p.gunler.length) return cevap(422, { sebep: 'bos', uyarilar: p.uyarilar });
        const ozet = await degistir((d) => birlestir(d, p));
        aynaTetikle();
        return cevap(200, { tamam: true, ozet, uyarilar: p.uyarilar });
      }
      default:
        return cevap(404, { sebep: 'yok' });
    }
  } catch (h) {
    if (h instanceof PlanHatasi) return cevap(h.durum, { sebep: h.sebep });
    if (h && DEPOLAMA_HATALARI.has(h.code)) {
      console.error('[plan] depolama:', h.code, String(h.message).slice(0, 200));
      bellek = null;                                    // birim sonradan bağlanırsa yeniden dener
      return cevap(503, { sebep: 'depolama' });
    }
    throw h;
  }
}
