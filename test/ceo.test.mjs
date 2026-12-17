/* CEO ekranı — node --test test/ceo.test.mjs
   Gerçek sunucu + sahte Merkez; bütün kişiler uydurmadır. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, oturumUret } from '../sunucu/plan.mjs';
import { ceoBelleginiSifirla, buGeceBolumu } from '../sunucu/ceo.mjs';
import { duz } from '../sunucu/merkez-mcp.mjs';
import { sahteMerkezBaslat } from './sahte-merkez.mjs';
import { claudeKullanimi, modelAdi, projeEtiketi } from '../hat/ceo-yerel.mjs';

const SIFRE = 'deneme-sifre-123';
const ANAHTAR = 'makine-anahtari-0123456789abcdef';
let sunucu, adres, klasor, cerez, merkez;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'ceo-test-'));
  merkez = await sahteMerkezBaslat();
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => {
  await new Promise((r) => sunucu.close(r));
  await merkez.kapat();
  fs.rmSync(klasor, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: SIFRE, PLAN_ANAHTAR: ANAHTAR, PLAN_VERI: klasor, MERKEZ_MCP_URL: merkez.kok, MERKEZ_MCP_ANAHTAR: merkez.anahtar, NEXUS_CRM_KISI: 'Kurucu Örnek' });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
  ceoBelleginiSifirla();
  merkez.durum.cagrilar.length = 0;
  merkez.durum.reddet = {};
  cerez = oturumUret(SIFRE);
});

async function istek(yol, { govde, anahtar, oturum = true } = {}) {
  const b = {};
  if (anahtar) b.Authorization = 'Bearer ' + anahtar;
  else if (oturum) b.Cookie = 'plan_oturum=' + cerez;
  if (govde !== undefined) b['Content-Type'] = 'application/json';
  const c = await fetch(adres + yol, { method: govde === undefined ? 'GET' : 'POST', headers: b, body: govde === undefined ? undefined : JSON.stringify(govde) });
  let v = null;
  try { v = await c.json(); } catch { /* boş */ }
  return { durum: c.status, v };
}

test('giriş olmadan okunmaz; bilgisayar ucu yalnız makine anahtarıyla', async () => {
  assert.equal((await istek('/api/ceo/durum', { oturum: false })).durum, 401);
  assert.equal((await istek('/api/ceo/yerel', { govde: {}, oturum: false })).durum, 401);
  assert.equal((await istek('/api/ceo/yerel', { govde: {} })).durum, 401, 'oturum çerezi bilgisayar ucunu açmaz');
});

test('Merkez anahtarı yoksa ekran açılır ama Merkez kapalı der', async () => {
  delete process.env.MERKEZ_MCP_ANAHTAR;
  const r = await istek('/api/ceo/durum');
  assert.equal(r.durum, 200);
  assert.equal(r.v.merkez.durum, 'kapali');
  assert.ok(r.v.darbogaz.some((d) => d.id === 'merkez-kapali' && d.seviye === 3));
});

test('Merkez verisi: birimler, kişi sayıları, darboğazlar; anahtar Bearer gider, kullanici_verisi açılır', async () => {
  const r = await istek('/api/ceo/durum');
  assert.equal(r.durum, 200);
  const m = r.v.merkez;
  assert.equal(m.durum, 'tamam');
  assert.ok(merkez.durum.anahtarlar.every((a) => a === 'Bearer ' + merkez.anahtar));
  assert.equal(m.kurucuId, 'kurucu000001');
  const deniz = m.kisiler.find((k) => k.id === 'teknik000001');
  assert.equal(deniz.ad, 'Deniz Deneme');
  assert.deepEqual([deniz.acik, deniz.geciken, deniz.teslimde], [1, 1, 1]);
  const hat1 = m.birimler.find((b) => b.id === 'b1');
  assert.equal(hat1.ad, 'Lead Üretimi');
  assert.equal(hat1.lider, 'Lider Örnekoğlu');
  assert.equal(hat1.bosta, 1, 'Arda boşta, lider işte');
  assert.ok(m.birimler.some((b) => b.id === 't-servis' && b.ad === 'Örnek Servis'));
  assert.equal(m.sayilar.geciken, 2);
  assert.deepEqual(m.buGece.satirlar, ['3 öneri açıldı', '1 ürün sessiz']);
  const idler = r.v.darbogaz.map((d) => d.id);
  for (const id of ['oneri-kuyrugu', 'geciken', 'dogrula', 'bayat', 'telegram', 'satis-sessiz', 'nabiz-dolap']) assert.ok(idler.includes(id), id);
  assert.ok(r.v.darbogaz[0].seviye >= r.v.darbogaz.at(-1).seviye, 'kritik önce');
  // önbellek: ikinci okuma Merkez'e gitmez, tazele gider
  const n = merkez.durum.cagrilar.length;
  await istek('/api/ceo/durum');
  assert.equal(merkez.durum.cagrilar.length, n);
  await istek('/api/ceo/durum?tazele=1');
  assert.ok(merkez.durum.cagrilar.length > n);
});

test('görev ver, geri çevir, ekibe yaz Merkez araçlarına gider; ret metni ekrana döner', async () => {
  let r = await istek('/api/ceo/gorev-ver', { govde: { id: 15, kimId: 'satis0000002', dogrulayanId: 'satis0000001', teslimTarihi: '2026-12-20' } });
  assert.equal(r.durum, 200);
  assert.deepEqual(merkez.durum.cagrilar.at(-1), { ad: 'gorev_ver', a: { id: 15, kimId: 'satis0000002', dogrulayanId: 'satis0000001', teslimTarihi: '2026-12-20T23:59:00+03:00' } });
  assert.equal((await istek('/api/ceo/gorev-ver', { govde: { id: 15, kimId: 'satis0000002', dogrulayanId: 'satis0000002' } })).durum, 400);
  merkez.durum.reddet.gorev_ver = 'Teknik ekibe satış işi verilmez';
  r = await istek('/api/ceo/gorev-ver', { govde: { id: 15, kimId: 'teknik000001', dogrulayanId: 'kurucu000001' } });
  assert.equal(r.durum, 422);
  assert.equal(r.v.mesaj, 'Teknik ekibe satış işi verilmez');

  assert.equal((await istek('/api/ceo/geri-cevir', { govde: { id: 14, not: '' } })).durum, 400);
  assert.equal((await istek('/api/ceo/geri-cevir', { govde: { id: 14, not: 'Ekran görüntüsü yok' } })).durum, 200);
  assert.deepEqual(merkez.durum.cagrilar.at(-1).a, { id: 14, hedef: 'YAPILIYOR', not: 'Ekran görüntüsü yok' });

  assert.equal((await istek('/api/ceo/telegram', { govde: { metin: 'x'.repeat(1001) } })).durum, 400);
  assert.equal((await istek('/api/ceo/telegram', { govde: { metin: 'Bugün 17:00 kısa toplantı' } })).durum, 200);
  assert.equal(merkez.durum.cagrilar.at(-1).ad, 'telegram_yaz');
});

test('bilgisayar görüntüsü sınırlanır, diske yazılır, durumda görünür', async () => {
  const govde = {
    makine: 'PC', fazla: 'gitmez',
    claude: { gunler: [{ gun: '2026-12-13', cikis: 1200, giris: 5, yazma: 9, okuma: 99, mesaj: 3, oturum: 1, istem: 'gizli' }, { gun: 'bozuk' }],
      modeller: [{ model: 'Opus 5.5', cikis: 1200 }], projeler: [{ ad: 'deneme', cikis: 1200, son: '2026-12-13T10:00:00Z' }],
      oturum: { calisiyor: 2, bekliyor: 1 }, bekleyenler: [{ baslik: 'Bir soru', durum: 'bekliyor' }] },
    hatlar: [{ ad: 'Nextus Ornek Hatti', durum: 'hazir', sonuc: 1, son: '2026-12-13T10:00:00Z' }, { ad: 'Calisan', durum: 'calisiyor', sonuc: 2147946720 }]
  };
  assert.equal((await istek('/api/ceo/yerel', { govde, anahtar: ANAHTAR })).durum, 200);
  ceoBelleginiSifirla();                      // diskten okunsun
  const r = await istek('/api/ceo/durum');
  assert.equal(r.v.yerel.claude.gunler.length, 1);
  assert.equal(r.v.yerel.claude.gunler[0].istem, undefined);
  assert.equal(r.v.yerel.fazla, undefined);
  const hatlar = r.v.darbogaz.filter((d) => d.id.startsWith('hat-')).map((d) => d.id);
  assert.deepEqual(hatlar, ['hat-Nextus Ornek Hatti'], 'çalışan hattın "zaten çalışıyor" kodu hata sayılmaz');
  assert.ok(r.v.darbogaz.some((d) => d.id === 'claude-bekliyor'));
});

test('yardımcılar: duz, buGece, model ve proje adları', () => {
  assert.deepEqual(duz({ a: { kullanici_verisi: 'x' }, b: [{ kullanici_verisi: 'y' }] }), { a: 'x', b: ['y'] });
  assert.equal(buGeceBolumu('## Başka\nx'), null);
  assert.equal(modelAdi('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(modelAdi('claude-sonnet-4-5-20250929'), 'Sonnet 4.5');
  assert.equal(modelAdi('claude-3-5-haiku-20241022'), 'Haiku 3.5');
  assert.equal(projeEtiketi('C--Projeler-dijital-profil', 'C:\\Users\\ornek'), 'dijital-profil');
  assert.equal(projeEtiketi('C--Projeler-dijital-profil--claude-worktrees-abc', 'C:\\Users\\ornek'), 'dijital-profil');
  assert.equal(projeEtiketi('C--Users-ornek', 'C:\\Users\\ornek'), '~');
});

test('Claude kullanımı: aynı yanıt bir kez sayılır, eklenen satırlar sonraki turda okunur, 30 günden eskisi atlanır', () => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'ceo-claude-'));
  try {
    const pk = path.join(kok, 'C--Projeler-ornek');
    fs.mkdirSync(path.join(pk, 'o1', 'subagents'), { recursive: true });
    const simdi = Date.parse('2026-12-14T09:00:00Z');
    const satir = (id, istekId, t, cikis) => JSON.stringify({ type: 'assistant', requestId: istekId, timestamp: new Date(t).toISOString(),
      message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: cikis, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 } } }) + '\n';
    const dosya = path.join(pk, 'o1.jsonl');
    fs.writeFileSync(dosya, JSON.stringify({ type: 'user', message: { content: 'gizli istem' } }) + '\n'
      + satir('m1', 'r1', simdi - 3600e3, 100) + satir('m1', 'r1', simdi - 3600e3, 100)   // aynı yanıtın iki parçası
      + satir('m0', 'r0', simdi - 40 * 86400e3, 999));                                     // pencere dışı
    fs.writeFileSync(path.join(pk, 'o1', 'subagents', 'a.jsonl'), satir('m2', 'r2', simdi - 7200e3, 50));
    let v = claudeKullanimi({ kok, simdi, ev: 'C:\\Users\\ornek' });
    assert.equal(v.gunler.length, 1);
    assert.deepEqual([v.gunler[0].cikis, v.gunler[0].mesaj, v.gunler[0].oturum], [150, 2, 1]);
    assert.equal(v.projeler[0].ad, 'ornek');
    assert.equal(v.modeller[0].model, 'Opus 5.5');
    fs.appendFileSync(dosya, satir('m3', 'r3', simdi - 60e3, 7));
    v = claudeKullanimi({ kok, simdi, ev: 'C:\\Users\\ornek' });
    assert.equal(v.gunler[0].cikis, 157);
  } finally {
    fs.rmSync(kok, { recursive: true, force: true });
  }
});
