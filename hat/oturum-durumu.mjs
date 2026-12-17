/* Claude masaüstü uygulamasındaki oturumların durumu → DeepCore planı.
   Uygulamanın bu bilgisayarda tuttuğu oturum kayıtlarını (claude-code-sessions/…/local_*.json) YALNIZ OKUR.
   Plana yalnız başlık + durum gider; klasör, konuşma, komut ya da içerik gitmez.

     bekliyor  oturumun son sözü bir soru/onay ve sen henüz cevap vermedin
     pr        oturumun açık bir PR'ı var
     okunmadi  oturum bitti ama sonucuna bakmadın

   Bu kayıtların biçimi uygulamanın iç biçimidir ve değişebilir: tanınmayan alan sessizce atlanır.
   Arşivlenmiş, silinmiş ve 14 günden eski oturumlar gönderilmez. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GUN = 24 * 3600e3;
const EN_ESKI_GUN = 14;
const OKUMA_PAYI = 2 * 60e3;     // uygulama işi bitirip birkaç saniye sonra odaklanınca "okundu" sayılsın
const SORU_GUN = 3;              // kapanış sorusu dosyada kalır: 3 günden eskisi "geçildi" sayılır, bekleyen değil

/** Oturum kayıtlarının bulunabileceği klasörler (Windows). */
export function kayitKlasorleri() {
  const yerel = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const gezici = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const adaylar = [path.join(gezici, 'Claude', 'claude-code-sessions')];
  const veri = path.join(yerel, 'Claude-Data');
  try {
    for (const a of fs.readdirSync(veri)) adaylar.push(path.join(veri, a, 'claude-code-sessions'));
  } catch { /* yok */ }
  return adaylar.filter((k) => { try { return fs.statSync(k).isDirectory(); } catch { return false; } });
}

function* kayitDosyalari(kok, derinlik = 0) {
  let ogeler;
  try { ogeler = fs.readdirSync(kok, { withFileTypes: true }); } catch { return; }
  for (const o of ogeler) {
    const yol = path.join(kok, o.name);
    if (o.isDirectory() && derinlik < 3 && !o.name.startsWith('deleted_')) yield* kayitDosyalari(yol, derinlik + 1);
    else if (o.isFile() && /^local_[0-9a-f-]+\.json$/.test(o.name)) yield yol;
  }
}

const sayi = (x) => (Number.isFinite(x) ? x : 0);

/** Tek oturum kaydından durum; gönderilmeyecekse null. */
export function oturumDurumu(o, simdi = Date.now()) {
  if (!o || typeof o !== 'object' || typeof o.sessionId !== 'string') return null;
  if (o.isArchived === true || o.sideChat === true) return null;
  const son = sayi(o.lastActivityAt);
  if (!son || simdi - son > EN_ESKI_GUN * GUN) return null;
  const kenar = sayi(o.lastTurnEdgeAt);
  const kullanici = sayi(o.latestUserFrameAt);
  const soru = o.answerBox && typeof o.answerBox.ask === 'string' && o.answerBox.ask.trim();
  const calisiyor = kullanici > kenar;                       // son mesaj senden: oturum çalışıyor ya da yarıda
  let durum = null;
  if (o.interruptedAwaitingPerson || (soru && !calisiyor && simdi - kenar < SORU_GUN * GUN)) durum = 'bekliyor';
  else if (Array.isArray(o.prs) && o.prs.some((p) => p && p.state === 'OPEN' && p.own !== false)) durum = 'pr';
  else if (!calisiyor && kenar && kenar > sayi(o.lastFocusedAt) + OKUMA_PAYI) durum = 'okunmadi';
  if (!durum) return null;
  return { id: o.sessionId, baslik: String(o.title || '').slice(0, 140), durum, _son: son };
}

/** CEO ekranı için sayılar: son 14 günün oturumu, şu an çalışan (son 15 dk'da hareketli, sıra sende değil)
    ve durum başına. Başlık yok, yalnız sayı. */
export function oturumSayilari(simdi = Date.now()) {
  const say = { toplam: 0, calisiyor: 0, bekliyor: 0, pr: 0, okunmadi: 0 };
  const gorulen = new Set();
  for (const k of kayitKlasorleri()) {
    for (const f of kayitDosyalari(k)) {
      let o;
      try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      if (!o || typeof o.sessionId !== 'string' || gorulen.has(o.sessionId)) continue;
      if (o.isArchived === true || o.sideChat === true) continue;
      const son = sayi(o.lastActivityAt);
      if (!son || simdi - son > EN_ESKI_GUN * GUN) continue;
      gorulen.add(o.sessionId);
      say.toplam++;
      if (sayi(o.latestUserFrameAt) > sayi(o.lastTurnEdgeAt) && simdi - son < 15 * 60e3) say.calisiyor++;
      const d = oturumDurumu(o, simdi);
      if (d) say[d.durum]++;
    }
  }
  return say;
}

/** Bütün oturumlar → plana gidecek liste (önce bekleyenler, sonra en yeni). */
export function oturumlariTopla(simdi = Date.now()) {
  const gorulen = new Map();
  for (const k of kayitKlasorleri()) {
    for (const f of kayitDosyalari(k)) {
      let o;
      try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      const d = oturumDurumu(o, simdi);
      if (d && (!gorulen.has(d.id) || gorulen.get(d.id)._son < d._son)) gorulen.set(d.id, d);
    }
  }
  const sira = { bekliyor: 0, pr: 1, okunmadi: 2 };
  return [...gorulen.values()]
    .sort((a, b) => sira[a.durum] - sira[b.durum] || b._son - a._son)
    .slice(0, 40)
    .map(({ _son, ...x }) => x);
}
