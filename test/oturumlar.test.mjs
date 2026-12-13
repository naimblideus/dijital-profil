/* Claude oturum durumu → plan: PC toplayıcısı, /api/plan/oturumlar ucu, sabah Telegram satırları.
   node --test test/oturumlar.test.mjs — gerçek sunucu, geçici veri klasörü. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, planGunOzeti, istanbulBugun, oturumlarTemizle } from '../sunucu/plan.mjs';
import { sabahMetni, oturumSatirlari, merkezSatirlari } from '../sunucu/hatirlatici.mjs';
import { oturumDurumu } from '../hat/oturum-durumu.mjs';

const SIFRE = 'deneme-sifre-123';
const PLAN_ANAHTAR = 'makine-anahtari-0123456789abcdef';
const KAFA = 'kestirme-anahtari-0123456789abcdef';

let sunucu, adres, klasor;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'oturum-test-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});

after(async () => {
  await new Promise((r) => sunucu.close(r));
  fs.rmSync(klasor, { recursive: true, force: true });
});

beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: SIFRE, PLAN_ANAHTAR, KAFA_ANAHTAR: KAFA, PLAN_VERI: klasor, PLAN_TAKVIM: 'kapali' });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
});

function istek(yol, { yontem = 'GET', govde, anahtar = PLAN_ANAHTAR } = {}) {
  return new Promise((coz, reddet) => {
    const u = new URL(adres);
    const basliklar = { Authorization: 'Bearer ' + anahtar };
    if (govde !== undefined) basliklar['Content-Type'] = 'application/json';
    const i = http.request({ host: u.hostname, port: u.port, path: yol, method: yontem, headers: basliklar }, (c) => {
      const p = [];
      c.on('data', (x) => p.push(x));
      c.on('end', () => {
        const ham = Buffer.concat(p).toString('utf8');
        let v = null;
        try { v = JSON.parse(ham); } catch { /* düz metin */ }
        coz({ durum: c.statusCode, v });
      });
    });
    i.on('error', reddet);
    i.end(govde === undefined ? undefined : JSON.stringify(govde));
  });
}

const SIMDI = Date.parse('2026-12-14T09:00:00Z');
const kayit = (ek) => ({
  sessionId: 'local_0123abcd-0000-4000-8000-000000000001', title: 'Kredi web sitesi', isArchived: false,
  lastActivityAt: SIMDI - 3600e3, lastTurnEdgeAt: SIMDI - 3600e3, latestUserFrameAt: SIMDI - 3700e3, lastFocusedAt: SIMDI - 60e3,
  ...ek
});

test('toplayıcı: soru soran oturum bekliyor, eski soru geçilmiş sayılır', () => {
  assert.equal(oturumDurumu(kayit({ answerBox: { ask: 'Hangi alan adı?' } }), SIMDI).durum, 'bekliyor');
  const eski = kayit({ answerBox: { ask: 'Gönderelim mi?' }, lastActivityAt: SIMDI - 5 * 864e5, lastTurnEdgeAt: SIMDI - 5 * 864e5, latestUserFrameAt: SIMDI - 5 * 864e5 - 1e3 });
  assert.equal(oturumDurumu(eski, SIMDI), null);
});

test('toplayıcı: senden cevap gelmiş (çalışan) oturum bekliyor sayılmaz', () => {
  assert.equal(oturumDurumu(kayit({ answerBox: { ask: 'x?' }, latestUserFrameAt: SIMDI - 1000 }), SIMDI), null);
});

test('toplayıcı: açık PR, okunmamış sonuç, arşiv ve 14 günden eski', () => {
  assert.equal(oturumDurumu(kayit({ prs: [{ state: 'OPEN', own: true }] }), SIMDI).durum, 'pr');
  assert.equal(oturumDurumu(kayit({ prs: [{ state: 'MERGED' }] }), SIMDI), null);
  assert.equal(oturumDurumu(kayit({ lastFocusedAt: SIMDI - 2 * 3600e3 }), SIMDI).durum, 'okunmadi');
  assert.equal(oturumDurumu(kayit({ lastFocusedAt: undefined }), SIMDI).durum, 'okunmadi');
  assert.equal(oturumDurumu(kayit({ isArchived: true, lastFocusedAt: 0 }), SIMDI), null);
  assert.equal(oturumDurumu(kayit({ lastActivityAt: SIMDI - 15 * 864e5, lastFocusedAt: 0 }), SIMDI), null);
});

test('temizleyici yalnız başlık + durum bırakır, yabancı alanları ve geçersiz satırları atar', () => {
  const o = oturumlarTemizle({
    zaman: new Date(SIMDI).toISOString(),
    liste: [
      { id: 'local_0123abcd-0000', baslik: '  Kredi\n web  ', durum: 'bekliyor', cwd: 'C:\\gizli', ask: 'x' },
      { id: '../kotu', baslik: 'x', durum: 'bekliyor' },
      { id: 'local_0123abcd-0001', baslik: 'y', durum: 'baska' }
    ]
  });
  assert.deepEqual(o.liste, [{ id: 'local_0123abcd-0000', baslik: 'Kredi web', durum: 'bekliyor', grup: null }]);
});

test('uç: makine anahtarıyla yazılır, /api/plan ve günün özetinde görünür', async () => {
  const liste = [
    { id: 'local_0123abcd-0000', baslik: 'Kredi web sitesi', durum: 'bekliyor' },
    { id: 'local_0123abcd-0001', baslik: 'Randevuai', durum: 'pr' },
    { id: 'local_0123abcd-0002', baslik: 'Satış ekibi', durum: 'okunmadi' }
  ];
  assert.equal((await istek('/api/plan/oturumlar', { yontem: 'POST', govde: { liste }, anahtar: 'yanlis-anahtar-0123456789abcdef' })).durum, 401);
  assert.equal((await istek('/api/plan/oturumlar', { yontem: 'POST', govde: { liste }, anahtar: KAFA })).durum, 401);
  const y = await istek('/api/plan/oturumlar', { yontem: 'POST', govde: { liste } });
  assert.equal(y.durum, 200);
  assert.equal(y.v.adet, 3);
  const p = await istek('/api/plan');
  assert.equal(p.v.oturumlar.liste.length, 3);
  const ozet = await planGunOzeti(istanbulBugun());
  assert.equal(ozet.oturumlar.length, 3);
  // ikinci gönderim öncekinin yerine geçer
  await istek('/api/plan/oturumlar', { yontem: 'POST', govde: { liste: [] } });
  assert.equal((await istek('/api/plan')).v.oturumlar.liste.length, 0);
});

test('sabah mesajı: Merkez ve Claude satırları; boşken hiç satır yok', () => {
  assert.deepEqual(oturumSatirlari([]), []);
  assert.deepEqual(merkezSatirlari([]), []);
  const m = sabahMetni([], [], 0, {
    hedefler: [],
    merkez: [{ tur: 'dogrula' }, { tur: 'oneri' }, { tur: 'is', gecikti: true }],
    oturumlar: [
      { durum: 'bekliyor', baslik: 'Kredi web sitesi' },
      { durum: 'okunmadi', baslik: 'a' }, { durum: 'okunmadi', baslik: 'b' },
      { durum: 'pr', baslik: 'Randevuai' }
    ]
  });
  assert.match(m, /Merkez: 1 doğrulaman bekliyor · 1 öneri · 1 gecikmiş/);
  assert.match(m, /Claude'da seni bekleyen 1 oturum:\n• Kredi web sitesi/);
  assert.match(m, /Claude: 2 okunmamış sonuç · 1 açık PR/);
});
