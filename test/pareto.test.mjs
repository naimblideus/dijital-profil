/* Haftanın en etkili işleri (Pareto) — node --test test/pareto.test.mjs
   Gerçek sunucu, sahte Claude, sahte Telegram; dışarıya hiçbir istek gitmez. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun, haftaBasi, planGunOzeti } from '../sunucu/plan.mjs';
import { networkBelleginiSifirla } from '../sunucu/network.mjs';
import { hatirlaticiSifirla, sabahMetni } from '../sunucu/hatirlatici.mjs';
import { akilIsciTur, akilIsciDurdur } from '../sunucu/akil-isci.mjs';
import { paretoAdedi, paretoIsi, paretoTemizle, paretoGecerli } from '../sunucu/pareto.mjs';
import { claudeDurum } from '../hat/claude-cagir.mjs';
import { paretoSifirla } from '../hat/pareto-akil.mjs';

const ANAHTAR = 'makine-anahtari-0123456789abcdef';
let sunucu, adres, klasor;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'pareto-test-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => {
  akilIsciDurdur();
  await new Promise((r) => sunucu.close(r));
  fs.rmSync(klasor, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(process.env, {
    PLAN_SIFRE: 'deneme-sifre-123', PLAN_ANAHTAR: ANAHTAR, PLAN_VERI: klasor, PLAN_TAKVIM: 'kapali',
    CLAUDE_YOL: path.join(path.dirname(fileURLToPath(import.meta.url)), 'sahte-claude.mjs')
  });
  for (const a of ['SAHTE_CLAUDE', 'SAHTE_PARETO', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']) delete process.env[a];
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla(); networkBelleginiSifirla(); hatirlaticiSifirla(); akilIsciDurdur(); paretoSifirla();
  Object.assign(claudeDurum, { sonBasari: 0, sonHata: 0, hata: null, artArda: 0 });
});

async function istek(yol, govde, anahtar = ANAHTAR) {
  const y = await fetch(adres + yol, {
    method: govde ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + anahtar, 'Content-Type': 'application/json' },
    body: govde ? JSON.stringify(govde) : undefined
  });
  return { durum: y.status, v: await y.json() };
}
const plan = async () => (await istek('/api/plan')).v;
const kuyruk = async () => (await istek('/api/plan/kuyruk')).v;
const gunOnce = (n) => { const d = new Date(istanbulBugun() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
async function yiginKur(n, kac = 20) {
  const idler = [];
  for (let i = 0; i < n; i++) idler.push((await istek('/api/plan/islem', { islem: 'ekle', gun: gunOnce(kac), metin: `İş ${i + 1}` })).v.gorev.id);
  return idler;
}

test('adet: işlerin %20’si, en az 3, en çok 7', () => {
  assert.deepEqual([5, 15, 20, 30, 67, 200].map(paretoAdedi), [3, 3, 4, 6, 7, 7]);
});

test('haftada bir kendiliğinden: 14 günden eski işler de girer, işlere dokunulmaz, ikinci kez hazırlanmaz', async () => {
  const idler = await yiginKur(20, 30);
  const once = (await plan()).gorevler;
  assert.equal((await kuyruk()).pareto.toplam, 20);
  await akilIsciTur(adres, ANAHTAR);

  const p = await plan();
  assert.equal(p.pareto.hafta, haftaBasi(istanbulBugun()));
  assert.equal(p.pareto.toplam, 20);
  assert.equal(p.pareto.sec.length, 4);
  assert.ok(p.pareto.sec.every((s) => idler.includes(s.id) && /^Gerekçe/.test(s.neden)));
  assert.deepEqual(p.gorevler, once, 'özet hiçbir işi değiştirmez');
  assert.equal((await kuyruk()).pareto, null);

  planBelleginiSifirla();                              // sunucu yeniden başladı
  assert.equal((await plan()).pareto.sec.length, 4);
});

test('yığın küçükse özet yok; "Yenile" de reddedilir', async () => {
  await yiginKur(4);
  assert.equal((await kuyruk()).pareto, null);
  const r = await istek('/api/plan/islem', { islem: 'paretoIste' });
  assert.equal(r.durum, 409);
  assert.equal(r.v.sebep, 'az');
});

test('Yenile: eskisi yenisi gelene kadar durur, sonra değişir', async () => {
  const idler = await yiginKur(10);
  await akilIsciTur(adres, ANAHTAR);
  assert.equal((await istek('/api/plan/islem', { islem: 'paretoIste' })).durum, 200);
  assert.ok((await plan()).paretoIstendi);
  assert.equal((await plan()).pareto.sec.length, 3);

  process.env.SAHTE_PARETO = JSON.stringify([{ no: 9, neden: 'Müşteri bekliyor' }, { no: 9, neden: 'tekrar' }, { no: 99, neden: 'olmayan iş' }]);
  await akilIsciTur(adres, ANAHTAR);
  const p = await plan();
  assert.equal(p.paretoIstendi, null);
  assert.equal(p.pareto.sec.length, 1, 'tekrar ve olmayan iş elenir');
  assert.ok(idler.includes(p.pareto.sec[0].id));
  assert.equal(p.pareto.sec[0].neden, 'Müşteri bekliyor');
});

test('Claude düşerse: 10 dakika beklenir, sebep kuyruktan okunur', async () => {
  await yiginKur(6);
  process.env.SAHTE_CLAUDE = 'hata';
  await akilIsciTur(adres, ANAHTAR);
  await akilIsciTur(adres, ANAHTAR);
  assert.equal(claudeDurum.artArda, 1, '15 saniyede bir yeniden denenmez');
  assert.equal((await plan()).pareto, null);
  assert.match((await kuyruk()).akil.hata, /OAuth session expired/);
});

test('yetki: anahtarsız özet yazılamaz; istenmeyen özet mevcut olanı ezmez', async () => {
  const idler = await yiginKur(6);
  assert.equal((await istek('/api/plan/pareto', { sec: [{ id: idler[0] }] }, 'yanlis-anahtar-0123456789')).durum, 401);
  assert.equal((await istek('/api/plan/pareto', { sec: [{ id: 'e-0000000000' }] })).durum, 400);
  assert.equal((await istek('/api/plan/pareto', { sec: [{ id: idler[0], neden: 'x' }] })).v.adet, 1);
  assert.equal((await istek('/api/plan/pareto', { sec: [{ id: idler[1], neden: 'y' }] })).v.adet, 0);
  assert.equal((await plan()).pareto.sec[0].id, idler[0]);
});

test('Telegram: yalnız pazartesi sabahı, biten iş listeden düşer', async () => {
  const hafta = haftaBasi(istanbulBugun());
  await yiginKur(6);
  await akilIsciTur(adres, ANAHTAR);
  const [ilk] = (await plan()).pareto.sec;
  await istek('/api/plan/islem', { islem: 'isaretle', id: ilk.id, bitti: true });

  const ozet = await planGunOzeti(hafta);
  assert.equal(ozet.pareto.isler.length, 2);
  const m = sabahMetni([], [], 0, ozet);
  assert.match(m, /Bu hafta en çok sonuç getirecek işler \(6 açık işten\):\n• İş \d \(Gerekçe 2\)/);
  const sali = new Date(hafta + 'T12:00:00Z'); sali.setUTCDate(sali.getUTCDate() + 1);
  assert.equal((await planGunOzeti(sali.toISOString().slice(0, 10))).pareto, null);
});

test('saf kurallar: yarınki, biten ve ayrılmayı bekleyen iş yığına girmez; bozuk kayıt atılır', () => {
  const g = (n, ek = {}) => ({ id: 'e-' + String(n).padStart(10, '0'), gun: '2026-12-10', gunIlk: '2026-12-01', baslik: 'İş ' + n, bitti: false, ...ek });
  const d = { gorevler: [1, 2, 3, 4, 5].map((n) => g(n)).concat(g(6, { gun: '2026-12-30' }), g(7, { bitti: true }), g(8, { bekliyor: true })), hedefHaftalar: [{ bas: '2026-12-21', hedefler: ['Satış'] }] };
  const is = paretoIsi(d, '2026-12-22', '2026-12-21');
  assert.equal(is.toplam, 5);
  assert.deepEqual(is.hedefler, ['Satış']);
  assert.equal(is.isler[0].bekledi, 21);
  assert.equal(paretoTemizle([{ id: 'e-0000000006' }, { id: 'e-0000000007' }], d, '2026-12-22', '2026-12-21'), null);
  assert.equal(paretoGecerli({ hafta: '2026-12-21', sec: [{ id: '../x' }] }), null);
  assert.equal(paretoGecerli('x'), null);
});
