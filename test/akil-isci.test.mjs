/* Sunucudaki akıl işçisi — node --test test/akil-isci.test.mjs
   Gerçek sunucu, sahte Claude (test/sahte-claude.mjs), sahte Telegram; dışarıya hiçbir istek gitmez. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun } from '../sunucu/plan.mjs';
import { networkBelleginiSifirla } from '../sunucu/network.mjs';
import { hatirlaticiSifirla } from '../sunucu/hatirlatici.mjs';
import { akilIsciTur, akilIsciDurdur, akilIsciAyarli, bitiseKalanGun, girisUyariMetni, anahtarTemizle, anahtarBicimi } from '../sunucu/akil-isci.mjs';
import { akilIsci } from '../sunucu/akil-durum.mjs';
import { claudeDurum } from '../hat/claude-cagir.mjs';
import { tur } from '../hat/plan-akil.mjs';

const ANAHTAR = 'makine-anahtari-0123456789abcdef';
const KAFA = 'kafa-anahtari-0123456789abcdefgh';
const SAHTE_CLAUDE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sahte-claude.mjs');

let sunucu, adres, klasor, tg, tgAdres;
let tgMesajlar = [];

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'akil-isci-test-'));
  tg = http.createServer((i, c) => {
    const p = [];
    i.on('data', (x) => p.push(x));
    i.on('end', () => { tgMesajlar.push(JSON.parse(Buffer.concat(p).toString('utf8'))); c.writeHead(200, { 'Content-Type': 'application/json' }); c.end('{"ok":true}'); });
  });
  await new Promise((r) => tg.listen(0, '127.0.0.1', r));
  tgAdres = `http://127.0.0.1:${tg.address().port}`;
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => {
  akilIsciDurdur();
  await new Promise((r) => sunucu.close(r));
  await new Promise((r) => tg.close(r));
  fs.rmSync(klasor, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(process.env, {
    PLAN_SIFRE: 'deneme-sifre-123', PLAN_ANAHTAR: ANAHTAR, PLAN_VERI: klasor, KAFA_ANAHTAR: KAFA, PLAN_TAKVIM: 'kapali',
    CLAUDE_YOL: SAHTE_CLAUDE,
    TELEGRAM_BOT_TOKEN: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabc', TELEGRAM_CHAT_ID: '42', TELEGRAM_API: tgAdres
  });
  delete process.env.SAHTE_CLAUDE;
  delete process.env.CLAUDE_ANAHTAR_BITIS;
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
  networkBelleginiSifirla();
  hatirlaticiSifirla();
  akilIsciDurdur();
  Object.assign(claudeDurum, { sonBasari: 0, sonHata: 0, hata: null, artArda: 0 });
  tgMesajlar = [];
});

function istek(yol, { yontem = 'GET', anahtar = ANAHTAR, govde } = {}) {
  return new Promise((coz, reddet) => {
    const u = new URL(adres);
    const basliklar = { Authorization: 'Bearer ' + anahtar };
    if (govde !== undefined) basliklar['Content-Type'] = 'application/json';
    const i = http.request({ host: u.hostname, port: u.port, path: yol, method: yontem, headers: basliklar }, (c) => {
      const p = [];
      c.on('data', (x) => p.push(x));
      c.on('end', () => { let v = null; try { v = JSON.parse(Buffer.concat(p).toString('utf8')); } catch { /* */ } coz({ durum: c.statusCode, v }); });
    });
    i.on('error', reddet);
    i.end(govde === undefined ? undefined : JSON.stringify(govde));
  });
}
const kafa = (metin) => istek('/api/plan/kafa', { yontem: 'POST', anahtar: KAFA, govde: { metin } });
const kuyruk = async () => (await istek('/api/plan/kuyruk')).v;
const plan = async () => (await istek('/api/plan')).v.gorevler;

test('işçi kapalıyken sıra bilgisayarda: sunucuda false, bilgisayar sınıflandırır', async () => {
  await kafa('kabim sunumunu bitir');
  assert.equal((await kuyruk()).sunucuda, false);
  assert.equal(await tur(ANAHTAR, { adres }), 1);
  const [g] = await plan();
  assert.equal(g.baslik, 'Kabim sunumunu bitir');
  assert.equal(g.kadran, 1);
  assert.equal((await kuyruk()).bekleyen.length, 0);
});

test('işçi açıkken: bilgisayar sırayı bırakır, sunucu sınıflandırır (aynı cümle iki kez ayrılmaz)', async () => {
  akilIsci.acik = true;
  await kafa('kabim sunumunu bitir, ahmet beyi ara');
  const k = await kuyruk();
  assert.equal(k.sunucuda, true);
  assert.equal((await istek('/api/network/kuyruk')).v.sunucuda, true);

  assert.equal(await tur(ANAHTAR, { adres }), 0, 'bilgisayar dokunmaz');
  assert.equal((await kuyruk()).bekleyen.length, 1);

  await akilIsciTur(adres, ANAHTAR);
  const g = await plan();
  assert.deepEqual(g.map((x) => x.baslik).sort(), ['Ahmet beyi ara', 'Kabim sunumunu bitir']);
  assert.ok(g.every((x) => x.gun === istanbulBugun()));
  assert.equal((await kuyruk()).bekleyen.length, 0);
  assert.equal(tgMesajlar.length, 0);
});

test('giriş düşerse: bilgisayar ilk hatada devralır, Telegram bir kez ne yapılacağını yazar; düzelince geri alır', async () => {
  akilIsci.acik = true;
  process.env.SAHTE_CLAUDE = 'hata';
  await kafa('kabim sunumunu bitir');

  await akilIsciTur(adres, ANAHTAR);
  assert.equal((await kuyruk()).sunucuda, false, 'giriş hatası kendiliğinden düzelmez: beklemeden devredilir');
  assert.equal(tgMesajlar.length, 1);
  assert.match(tgMesajlar[0].text, /OAuth session expired/);
  assert.match(tgMesajlar[0].text, /claude setup-token/);
  assert.match(tgMesajlar[0].text, /CLAUDE_CODE_OAUTH_TOKEN/);

  await akilIsciTur(adres, ANAHTAR);
  assert.equal(tgMesajlar.length, 1, 'aynı uyarı tekrar gitmez');
  assert.equal((await kuyruk()).bekleyen.length, 1, 'iş kaybolmaz, sırada bekler');

  delete process.env.SAHTE_CLAUDE;                      // yeni anahtar yazıldı
  await akilIsciTur(adres, ANAHTAR);
  assert.equal((await kuyruk()).sunucuda, true);
  assert.equal((await kuyruk()).bekleyen.length, 0);
  assert.equal((await plan())[0].baslik, 'Kabim sunumunu bitir');
});

test('anahtar bitişi: son 14 günde günde bir kez hatırlatır, öncesinde susar', async () => {
  akilIsci.acik = true;
  process.env.CLAUDE_ANAHTAR_BITIS = '2027-12-20';
  await akilIsciTur(adres, ANAHTAR, new Date('2027-11-01T09:00:00Z'));
  assert.equal(tgMesajlar.length, 0);
  await akilIsciTur(adres, ANAHTAR, new Date('2027-12-10T09:00:00Z'));
  await akilIsciTur(adres, ANAHTAR, new Date('2027-12-10T15:00:00Z'));
  assert.equal(tgMesajlar.length, 1);
  assert.match(tgMesajlar[0].text, /10 gün kaldı/);
  await akilIsciTur(adres, ANAHTAR, new Date('2027-12-11T09:00:00Z'));
  assert.equal(tgMesajlar.length, 2);
});

test('giriş dışı hata (ağ, yoğunluk): üçüncüde devredilir', async () => {
  akilIsci.acik = true;
  process.env.SAHTE_CLAUDE = 'yogun';
  await kafa('kabim sunumunu bitir');
  for (let n = 0; n < 2; n++) await akilIsciTur(adres, ANAHTAR);
  assert.equal((await kuyruk()).sunucuda, true);
  await akilIsciTur(adres, ANAHTAR);
  assert.equal((await kuyruk()).sunucuda, false);
});

test('anahtar: kopyalarken karışan boşluk ve satır sonu temizlenir, yanlış şey yapıştırıldıysa söylenir', () => {
  const dogru = 'sk-ant-oat01-' + 'a'.repeat(95);
  assert.equal(anahtarTemizle(` "${dogru.slice(0, 60)}\r\n  ${dogru.slice(60)}" \n`), dogru);
  assert.equal(anahtarBicimi(dogru), 'biçimi doğru');
  assert.match(anahtarBicimi('abc#def'), /sk-ant-oat ile başlamıyor/);
  assert.match(anahtarBicimi(dogru.slice(0, 50)), /kısa kopyalanmış \(50 karakter\)/);
  assert.doesNotMatch(anahtarBicimi(dogru), /aaa/, 'anahtarın kendisi sızmaz');
});

test('ayar: anahtar ve PLAN_ANAHTAR ikisi de gerekir; AKIL_ISCI=kapali kapatır', () => {
  assert.equal(akilIsciAyarli({ PLAN_ANAHTAR: 'x' }), false);
  assert.equal(akilIsciAyarli({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-x' }), false);
  assert.equal(akilIsciAyarli({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-x', PLAN_ANAHTAR: 'x' }), true);
  assert.equal(akilIsciAyarli({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-x', PLAN_ANAHTAR: 'x', AKIL_ISCI: 'kapali' }), false);
  assert.equal(bitiseKalanGun('yok'), null);
  assert.equal(bitiseKalanGun('2027-01-10', new Date('2027-01-01T12:00:00Z')), 9);
  assert.doesNotMatch(girisUyariMetni(null), /undefined|null/);
});
