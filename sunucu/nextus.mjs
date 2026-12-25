/* "Nextus" kestirmesi — telefonda tek kestirme, menüsü buradan gelir (/api/plan/nextus).
     GET  → menü, her satır bir seçenek (düz metin)
     POST { komut: "<menü satırı>", metin: "<dikte>" } → { bildirim: "…" }; hata da aynı biçimde döner.
   Ekibin CRM'deki /api/kestirme ucuyla AYNI sözleşme: aynı kestirme, yalnız adres ve anahtar değişir.
   Yetki eklemez: her komut var olan uca (kafa, saglik, network/not) aynı KAFA_ANAHTAR ile gider; o uçların
   sınırları (yalnız ekler, planı okuyamaz, dakikada 20) aynen geçerlidir. */

import { planIstegi, planKafaYetkili, planYetkili } from './plan.mjs';
import { networkIstegi } from './network.mjs';

const SES = '🎤';
export const MENU = [
  { kod: 'kafa', ad: 'Kafama at', ses: true },
  { kod: 'network', ad: 'Network notu', ses: true },
  { kod: 'su', ad: 'Su içtim', ses: false },
  { kod: 'kalori', ad: 'Kalori ekle', ses: true },
  { kod: 'kreatin', ad: 'Kreatin aldım', ses: false }
];

const sade = (s) => s.replaceAll(SES, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
export const menuMetni = () => MENU.map((m) => (m.ses ? `${m.ad} ${SES}` : m.ad)).join('\n');
export function komutBul(ham) {
  if (typeof ham !== 'string') return null;
  const s = sade(ham);
  return MENU.find((m) => sade(m.ad) === s || m.kod === s) || null;
}

/** "650 kalori 35 protein", "kalori 650 protein 35", "1.200 kalori", "650 35" → sayılar; anlaşılmazsa null. */
export function ogunAyir(ham) {
  const parcalar = [...ham.toLocaleLowerCase('tr-TR').matchAll(/\d{1,3}(?:\.\d{3})+|\d+(?:[.,]\d+)?|kalori|kcal|protein/g)].map((m) => m[0]);
  const sayiMi = (p) => /^\d/.test(p);
  const oku = (p) => Math.round(Number(/^\d{1,3}(\.\d{3})+$/.test(p) ? p.replaceAll('.', '') : p.replace(',', '.')));
  const sayilar = parcalar.filter(sayiMi).map(oku);
  if (!sayilar.length) return null;
  let kalori, protein;
  if (parcalar.length === sayilar.length) [kalori, protein] = sayilar;
  else {
    const birimOnce = !sayiMi(parcalar[0]);
    parcalar.forEach((p, i) => {
      if (sayiMi(p)) return;
      const komsu = parcalar[birimOnce ? i + 1 : i - 1];
      if (!komsu || !sayiMi(komsu)) return;
      if (p === 'protein') protein ??= oku(komsu); else kalori ??= oku(komsu);
    });
  }
  if (kalori === undefined && protein === undefined) return null;
  const s = { kalori: kalori ?? 0, protein: protein ?? 0 };
  return s.kalori <= 10000 && s.protein <= 1000 ? s : null;
}

const cevap = (durum, bildirim) => ({
  durum, basliklar: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, govde: JSON.stringify({ bildirim })
});
const HATALAR = { 429: 'Çok hızlı gidiyorsun, bir dakika sonra dene.', 409: 'Not kutusu dolu, önce Network ekranında boşalt.', 503: 'Sunucu şu an kaydedemiyor.' };

export async function nextusIstegi(ctx) {
  const yetkili = planKafaYetkili(ctx.basliklar) || planYetkili(ctx.basliklar);
  if (ctx.yontem === 'GET') {
    return {
      durum: yetkili ? 200 : 401, basliklar: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      govde: yetkili ? menuMetni() : 'Anahtar geçersiz'
    };
  }
  if (ctx.yontem !== 'POST') return cevap(405, 'Yöntem POST olmalı.');
  if (!yetkili) return cevap(401, 'Anahtar geçersiz. DeepCore → iPhone kestirmeleri sayfasından yeniden kopyala.');
  let v;
  try { v = JSON.parse(Buffer.from(ctx.govde || '').toString('utf8')); } catch { v = null; }
  const komut = komutBul(v?.komut);
  if (!komut) return cevap(400, 'Bu seçenek tanınmadı. Kestirmeyi yeniden aç.');
  const metin = typeof v.metin === 'string' ? v.metin.trim() : '';
  if (komut.ses && !metin) return cevap(400, 'Bir şey duymadım, eklenmedi.');

  // Var olan uca aynı kimlikle ilet (köken ve tür denetimi de orada çalışır).
  const ilet = (isleyici, yol, govde) => isleyici({ ...ctx, yol, govde: Buffer.from(JSON.stringify(govde)) });
  let s, tamam;
  if (komut.kod === 'kafa') { s = await ilet(planIstegi, '/api/plan/kafa', { metin }); tamam = 'Kafana attım ✓'; }
  else if (komut.kod === 'network') { s = await ilet(networkIstegi, '/api/network/not', { metin }); tamam = 'Network notu kaydedildi ✓'; }
  else {
    let g = komut.kod === 'su' ? { su: 1 } : { kreatin: true };
    if (komut.kod === 'kalori') {
      g = ogunAyir(metin);
      if (!g) return cevap(400, 'Sayıyı anlamadım, eklenmedi. "650 kalori 35 protein" gibi söyle.');
    }
    s = await ilet(planIstegi, '/api/plan/saglik', g);
    tamam = s.govde;                                  // günün özeti, düz metin
  }
  return s.durum === 200 ? cevap(200, tamam) : cevap(s.durum, HATALAR[s.durum] || 'Olmadı, tekrar dene.');
}
