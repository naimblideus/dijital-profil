/* Network hafızası — node --test test/network.test.mjs
   Gerçek sunucu açılır, veri geçici klasöre yazılır. Bütün kişiler uydurmadır. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun, oturumUret } from '../sunucu/plan.mjs';
import { networkBelleginiSifirla, networkSabahSatirlari, bugunListesi, ayristirmaTemizle } from '../sunucu/network.mjs';
import { sabahMetni } from '../sunucu/hatirlatici.mjs';

const SIFRE = 'deneme-sifre-123';
const ANAHTAR = 'makine-anahtari-0123456789abcdef';
const KAFA = 'kafa-anahtari-0123456789abcdefgh';

let sunucu, adres, klasor, cerez;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'network-test-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => {
  await new Promise((r) => sunucu.close(r));
  fs.rmSync(klasor, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: SIFRE, PLAN_ANAHTAR: ANAHTAR, PLAN_VERI: klasor, KAFA_ANAHTAR: KAFA });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
  networkBelleginiSifirla();
  cerez = oturumUret(SIFRE);
});

function istek(yol, { yontem, anahtar, oturum = true, govde } = {}) {
  return new Promise((coz, reddet) => {
    const u = new URL(adres);
    const b = {};
    if (anahtar) b.Authorization = 'Bearer ' + anahtar;
    else if (oturum) b.Cookie = 'plan_oturum=' + cerez;
    if (govde !== undefined) b['Content-Type'] = 'application/json';
    const i = http.request({ host: u.hostname, port: u.port, path: yol, method: yontem || (govde === undefined ? 'GET' : 'POST'), headers: b }, (c) => {
      const p = [];
      c.on('data', (x) => p.push(x));
      c.on('end', () => {
        let v = null;
        try { v = JSON.parse(Buffer.concat(p).toString('utf8')); } catch { /* boş */ }
        coz({ durum: c.statusCode, v });
      });
    });
    i.on('error', reddet);
    i.end(govde === undefined ? undefined : JSON.stringify(govde));
  });
}

const kisiEkle = async (v) => (await istek('/api/network/kisi', { govde: v })).v.kisi;

test('giriş olmadan hiçbir şey okunmaz; iPhone anahtarı yalnız not ekler; sırayı yalnız bilgisayar okur', async () => {
  assert.equal((await istek('/api/network/durum', { oturum: false })).durum, 401);
  assert.equal((await istek('/api/network/kisi', { oturum: false, govde: { ad: 'X' } })).durum, 401);
  assert.equal((await istek('/api/network/kuyruk')).durum, 401);              // oturum sırayı okuyamaz
  assert.equal((await istek('/api/network/kuyruk', { anahtar: KAFA })).durum, 401);
  assert.equal((await istek('/api/network/durum', { anahtar: KAFA })).durum, 401); // kestirme yalnız not ekler
  assert.equal((await istek('/api/network/kuyruk', { anahtar: ANAHTAR })).durum, 200);
  assert.equal((await istek('/api/network/durum')).durum, 200);
});

test('kişi eklenir, düzenlenir, ayrıntı tekrar yazılmaz, silinir', async () => {
  const k = await kisiEkle({ ad: 'Deniz Örnek', sirket: 'Örnek AŞ', yakinlik: 'yakin' });
  assert.equal(k.ad, 'Deniz Örnek');
  assert.equal((await istek('/api/network/kisi', { govde: { ad: '' } })).durum, 400);
  assert.equal((await istek('/api/network/kisi', { govde: { ad: 'A', yakinlik: 'dost' } })).durum, 400);

  const d = await istek('/api/network/kisi', { govde: { id: k.id, unvan: 'Genel Müdür', dogum: '04-23' } });
  assert.equal(d.v.kisi.unvan, 'Genel Müdür');
  assert.equal(d.v.kisi.sirket, 'Örnek AŞ');            // gönderilmeyen alan korunur

  assert.equal((await istek('/api/network/madde', { govde: { kisiId: k.id, alan: 'ilgi', metin: 'Maraton koşuyor' } })).durum, 200);
  assert.equal((await istek('/api/network/madde', { govde: { kisiId: k.id, alan: 'ilgi', metin: '  maraton KOŞUYOR ' } })).durum, 400);
  assert.equal((await istek('/api/network/madde', { govde: { kisiId: k.id, alan: 'uydurma', metin: 'x' } })).durum, 400);
  const m = (await istek('/api/network/durum')).v.kisiler[0].hafiza.ilgi[0];
  const ozel = await istek('/api/network/madde', { govde: { kisiId: k.id, alan: 'ilgi', ozelId: m.id } });
  assert.equal(ozel.v.kisi.hafiza.ilgi[0].ozel, true);

  assert.equal((await istek('/api/network/sil', { govde: { id: k.id } })).durum, 200);
  assert.equal((await istek('/api/network/durum')).v.kisiler.length, 0);
});

test('not kişiye düşer, Claude ayrıştırınca hafızaya ve sorulacaklara geçer', async () => {
  const k = await kisiEkle({ ad: 'Deniz Örnek' });
  const n = await istek('/api/network/not', { govde: { kisiId: k.id, metin: 'Kahve içtik. Kızı Elif üniversiteye başladı.' } });
  assert.equal(n.durum, 200);
  assert.equal(n.v.kisi.sonTemas, istanbulBugun());

  const sira = await istek('/api/network/kuyruk', { anahtar: ANAHTAR });
  assert.equal(sira.v.bekleyen.length, 1);
  assert.equal(sira.v.bekleyen[0].kisi.ad, 'Deniz Örnek');
  assert.deepEqual(sira.v.adaylar, []);                  // kişi belliyse ad listesi gitmez

  const y = await istek('/api/network/kuyruk', { anahtar: ANAHTAR, govde: {
    id: sira.v.bekleyen[0].id,
    hafiza: { hayat: [{ metin: 'Kızı Elif üniversiteye başladı', ozel: false }], deger: ['Ailesine çok düşkün'], uydurma: ['x'] },
    sorulacak: [{ metin: "Elif'in ilk dönemi nasıl geçti?", gun: '2099-01-10' }],
    bilgi: { sirket: 'Örnek AŞ', dogum: '13-45' }
  } });
  assert.equal(y.durum, 200);
  assert.equal(y.v.eklenen, 3);
  const son = (await istek('/api/network/durum')).v;
  const kk = son.kisiler[0];
  assert.equal(kk.hafiza.hayat[0].metin, 'Kızı Elif üniversiteye başladı');
  assert.equal(kk.hafiza.deger[0].metin, 'Ailesine çok düşkün');
  assert.equal(kk.sorulacak[0].gun, '2099-01-10');
  assert.equal(kk.sirket, 'Örnek AŞ');                    // boş alan doldurulur
  assert.equal(kk.dogum, null);                           // geçersiz tarih alınmaz
  assert.equal(kk.notlar[0].bekliyor, undefined);
  assert.equal(son.bekleyen, 0);

  // Aynı not ikinci kez yazılmaz.
  const tekrar = await istek('/api/network/kuyruk', { anahtar: ANAHTAR, govde: { id: sira.v.bekleyen[0].id, hafiza: { ilgi: ['yeni'] } } });
  assert.equal(tekrar.v.zaten, true);
});

test('iPhone kestirmesinden gelen not kutuya düşer, Claude kişiyi bulur ya da yeni açar', async () => {
  const k = await kisiEkle({ ad: 'Deniz Örnek', sirket: 'Örnek AŞ' });
  assert.equal((await istek('/api/network/not', { anahtar: KAFA, govde: { metin: 'Deniz ile konuştuk, yeni fabrika kuruyor' } })).v.kutu, true);
  assert.equal((await istek('/api/network/not', { anahtar: KAFA, govde: { metin: 'Kaan Deneme ile tanıştım, satranç oynuyor' } })).v.kutu, true);
  assert.equal((await istek('/api/network/not', { anahtar: KAFA, govde: { metin: 'kim olduğu belli değil' } })).durum, 200);

  const sira = (await istek('/api/network/kuyruk', { anahtar: ANAHTAR })).v;
  assert.equal(sira.bekleyen.length, 3);
  assert.equal(sira.bekleyen[0].kisi, null);
  assert.deepEqual(sira.adaylar, [{ id: k.id, ad: 'Deniz Örnek', sirket: 'Örnek AŞ' }]);

  await istek('/api/network/kuyruk', { anahtar: ANAHTAR, govde: { id: sira.bekleyen[0].id, kisiId: k.id, hafiza: { hedef: ['Yeni fabrika kuruyor'] } } });
  await istek('/api/network/kuyruk', { anahtar: ANAHTAR, govde: { id: sira.bekleyen[1].id, yeni: { ad: 'Kaan Deneme' }, hafiza: { ilgi: ['Satranç oynuyor'] } } });
  await istek('/api/network/kuyruk', { anahtar: ANAHTAR, govde: { id: sira.bekleyen[2].id, hafiza: {} } });

  const d = (await istek('/api/network/durum')).v;
  const deniz = d.kisiler.find((x) => x.ad === 'Deniz Örnek');
  const kaan = d.kisiler.find((x) => x.ad === 'Kaan Deneme');
  assert.equal(deniz.hafiza.hedef[0].metin, 'Yeni fabrika kuruyor');
  assert.equal(deniz.sonTemas, istanbulBugun());
  assert.equal(kaan.hafiza.ilgi[0].metin, 'Satranç oynuyor');
  assert.equal(kaan.yakinlik, 'yeni');
  // Kim olduğu anlaşılmayan not kutuda kalır, elle bağlanır.
  assert.equal(d.kutu.length, 1);
  assert.equal(d.kutu[0].bekliyor, false);
  const bag = await istek('/api/network/kutu-bagla', { govde: { id: d.kutu[0].id, kisiId: kaan.id } });
  assert.equal(bag.v.kisi.notlar.length, 2);
  assert.equal((await istek('/api/network/durum')).v.bekleyen, 1);    // bağlanan not yeniden ayrıştırılır
});

test('rehber içe aktarma: aynı telefon ya da aynı ad yeni kişi açmaz, boş alanları doldurur', async () => {
  await kisiEkle({ ad: 'Deniz Örnek', telefon: '0532 000 00 01' });
  const r = await istek('/api/network/rehber', { govde: { kisiler: [
    { ad: 'Deniz Ö.', telefon: '+90 532 000 00 01', sirket: 'Örnek AŞ' },
    { ad: 'Kaan Deneme', telefon: '0555 000 00 02', dogum: '07-15' },
    { ad: 'kaan deneme', eposta: 'kaan@ornek.test' },
    { ad: '' }
  ] } });
  assert.deepEqual({ ...r.v, tamam: undefined }, { tamam: undefined, eklenen: 1, guncellenen: 2, atlanan: 1 });
  const d = (await istek('/api/network/durum')).v;
  assert.equal(d.kisiler.length, 2);
  assert.equal(d.kisiler[0].sirket, 'Örnek AŞ');
  assert.equal(d.kisiler[0].ad, 'Deniz Örnek');                       // ad değişmez
  assert.equal(d.kisiler[1].eposta, 'kaan@ornek.test');
  assert.equal(d.kisiler[1].dogum, '07-15');
});

test('bugün listesi: vadesi gelen soru, yaklaşan doğum günü, ritmi geçen yakın', () => {
  const k = (id, ek) => ({ id, ad: id, sirket: '', yakinlik: 'tanidik', ritim: null, dogum: null, sonTemas: null, sorulacak: [], hafiza: {}, ...ek });
  const liste = bugunListesi([
    k('soru', { sorulacak: [{ metin: 'x', gun: '2026-12-10', tamam: false }, { metin: 'y', gun: '2026-12-20', tamam: false }] }),
    k('dogum', { dogum: '12-16' }),
    k('yakin', { yakinlik: 'yakin', sonTemas: '2026-10-01' }),
    k('taze', { yakinlik: 'yakin', sonTemas: '2026-12-01' }),
    k('kapali', { yakinlik: 'yakin', ritim: 0, sonTemas: '2020-01-01' }),
    k('yilbasi', { dogum: '01-02' })
  ], '2026-12-14');
  assert.deepEqual(liste.map((x) => x.id), ['dogum', 'soru', 'yakin']);
  assert.equal(liste[0].sebep, '2 gün sonra doğum günü');
  assert.equal(liste[1].sebep, 'sorulacak 1 şey var');
  assert.equal(liste[2].sebep, '74 gündür konuşmadınız');
  assert.equal(bugunListesi([k('yilbasi', { dogum: '01-02' })], '2026-12-28')[0].sebep, '5 gün sonra doğum günü');
});

test('sabah mesajı yalnız ad ve sebep taşır, hafıza ayrıntısı gitmez', async () => {
  const k = await kisiEkle({ ad: 'Deniz Örnek', yakinlik: 'yakin' });
  await istek('/api/network/madde', { govde: { kisiId: k.id, alan: 'hayat', metin: 'Gizli sağlık ayrıntısı', ozel: true } });
  await istek('/api/network/sorulacak', { govde: { kisiId: k.id, metin: 'Ameliyat nasıl geçti?', gun: istanbulBugun() } });
  const satirlar = await networkSabahSatirlari();
  assert.equal(satirlar[1], 'Network, bugün dokun:');
  assert.match(satirlar[2], /^• Deniz Örnek: sorulacak 1 şey var/);
  assert.ok(!satirlar.join('\n').includes('sağlık'));
  assert.ok(!satirlar.join('\n').includes('Ameliyat'));
  assert.ok(sabahMetni([], [], 0, null, satirlar).includes('Network, bugün dokun:'));
});

test('ayrıştırma temizliği: bilinmeyen alan, aşırı uzun liste ve bozuk kimlik alınmaz', () => {
  const t = ayristirmaTemizle({ kisiId: '../x', hafiza: { ilgi: Array(30).fill('a'), kotu: ['x'] }, sorulacak: [{ metin: '' }, { metin: 'sor', gun: 'yarın' }] });
  assert.equal(t.kisi, null);
  assert.equal(t.hafiza.ilgi.length, 12);
  assert.equal(t.hafiza.kotu, undefined);
  assert.deepEqual(t.sorulacak, [{ metin: 'sor', gun: null }]);
});
