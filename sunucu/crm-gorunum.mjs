/* CRM → DeepCore: kurucu, CRM'deki Günüm → DeepCore ekranından bugünkü planını görür ve yönetir.
     POST /api/crm-gorunum   başlık: x-nexus-token = NEXUS_CRM_TOKEN (CRM'in WEBHOOK_TOKEN'ı; crm.mjs ile aynı ikili)
       { istek: 'gun' }                        → { gun, gorevler, odakta, hedefler }
       { istek: 'ekle', metin }                → bugüne iş ekler, günü döndürür
       { istek: 'isaretle', id, bitti }        → bugünün işini bitti/bitmedi yapar, günü döndürür
   Dar kapı: yalnız bugün. Notlar, sağlık, alışkanlık, network, geçmiş günler ve kafa kutusu buradan ÇIKMAZ; silme yok.
   Tarayıcıdan çağrılmaz (jeton yalnız CRM sunucusunda). */

import { anahtarEsit, istanbulBugun, planaIsEkle, planGorevleri, planGunOzeti, planIsaretle, planKurulduMu, planOdakta } from './plan.mjs';

const cevap = (durum, veri) => ({
  durum, basliklar: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, govde: JSON.stringify(veri)
});

async function gunVerisi() {
  const gun = istanbulBugun();
  const [gorevler, ozet, odakta] = await Promise.all([planGorevleri(gun), planGunOzeti(gun), planOdakta()]);
  return {
    gun, odakta, hedefler: ozet.hedefler,
    gorevler: gorevler
      .sort((a, b) => (a.bas || '99').localeCompare(b.bas || '99') || a.sira - b.sira)
      .map((g) => ({ id: g.id, baslik: g.baslik, bas: g.bas || null, bit: g.bit || null, dk: g.dk || null, bitti: g.bitti === true, ust: g.ust === true }))
  };
}

export async function crmGorunumIstegi(ctx) {
  if (ctx.yontem !== 'POST') return cevap(405, { sebep: 'yontem' });
  if (!process.env.NEXUS_CRM_TOKEN || !planKurulduMu()) return cevap(503, { sebep: 'kapali' });
  if (!anahtarEsit(ctx.basliklar['x-nexus-token'], process.env.NEXUS_CRM_TOKEN)) return cevap(401, { sebep: 'jeton' });
  let v;
  try { v = JSON.parse(Buffer.from(ctx.govde || '').toString('utf8')); } catch { v = null; }
  try {
    if (v?.istek === 'ekle') await planaIsEkle(v.metin, '', 'crm');
    else if (v?.istek === 'isaretle') await planIsaretle(v.id, v.bitti === true);
    else if (v?.istek !== 'gun') return cevap(400, { sebep: 'istek' });
    return cevap(200, await gunVerisi());
  } catch (h) {
    if (h && h.durum) return cevap(h.durum, { sebep: h.sebep || 'olmadi' });
    console.error('[crm-gorunum]', String(h && h.message || h).slice(0, 200));
    return cevap(500, { sebep: 'sunucu' });
  }
}
