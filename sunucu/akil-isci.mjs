/* Akıl işçisi: "Kafama at" sırasını ve network notlarını SUNUCUDA Claude ile işler; bilgisayar kapalıyken de.
   Bilgisayardaki hat/plan-akil.mjs ile aynı kod (tur, networkTur) çalışır, sunucu kendi API'sine 127.0.0.1'den bağlanır.

   Ortam:
     CLAUDE_CODE_OAUTH_TOKEN  `claude setup-token` ile alınan 1 yıllık anahtar. Yoksa işçi KAPALI, iş bilgisayarda kalır.
     PLAN_ANAHTAR             sıranın anahtarı (zaten tanımlı)
     CLAUDE_ANAHTAR_BITIS     isteğe bağlı, YYYY-AA-GG: anahtarın bitişinden 14 gün önce her gün Telegram'dan hatırlatır
     AKIL_ISCI=kapali         anahtar dursa da işçiyi kapatır

   Sağlık: giriş hatasında hemen, başka hatada art arda 3 başarısız çağrıdan sonra işçi "sağlıksız" olur; sıra `sunucuda: false`
   der, bilgisayar açıksa o devralır, ve Telegram'a bir kez ne yapılacağı yazılır. İlk başarılı çağrıda eski hâline döner. */

import { tur } from '../hat/plan-akil.mjs';
import { networkTur } from '../hat/network-akil.mjs';
import { claudeDurum } from '../hat/claude-cagir.mjs';
import { akilIsci } from './akil-durum.mjs';
import { telegramYaz } from './hatirlatici.mjs';

const ARALIK_MS = 15_000;
const SAGLIKSIZ_ESIK = 3;
const BITIS_UYARI_GUN = 14;

// Giriş hatası kendiliğinden düzelmez: üç deneme beklenmez, sıra hemen bilgisayara geçer.
const GIRIS_HATASI = /authenticat|\b401\b|bearer token|oauth|invalid api key|\/login/i;

/** Terminalden kopyalanan anahtara karışan satır sonu, boşluk ve tırnak temizlenir. */
export const anahtarTemizle = (x) => String(x || '').replace(/[\s"'`]+/g, '');

/** Anahtarın biçimi (kendisi değil): yanlış şey yapıştırıldıysa uzaktan anlaşılır. */
export function anahtarBicimi(x) {
  if (!x) return 'yok';
  if (!x.startsWith('sk-ant-oat')) return 'yanlış: sk-ant-oat ile başlamıyor';
  return x.length < 90 ? `yanlış: kısa kopyalanmış (${x.length} karakter)` : 'biçimi doğru';
}

let zamanlayici = null;
let uyarildi = false;
let bitisUyariGunu = null;

export function akilIsciAyarli(env = process.env) {
  return Boolean(String(env.CLAUDE_CODE_OAUTH_TOKEN || '').trim() && String(env.PLAN_ANAHTAR || '').trim())
    && env.AKIL_ISCI !== 'kapali';
}

export function girisUyariMetni(hata) {
  return 'Sunucudaki Claude girişi çalışmıyor' + (hata ? `: ${hata}` : '.') + '\n'
    + 'Sesle eklediğin işler planda bekliyor; bilgisayar açıksa o sınıflandırır.\n'
    + 'Düzeltmek için: bilgisayarda "claude setup-token" çalıştır, yeni anahtarı Coolify\'da CLAUDE_CODE_OAUTH_TOKEN\'a yaz, yeniden dağıt.';
}

/** Anahtarın bitişine kaç gün kaldı (bitiş tanımlı değilse null). */
export function bitiseKalanGun(bitis, simdi = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(bitis || ''))) return null;
  return Math.ceil((Date.parse(bitis + 'T00:00:00Z') - simdi.getTime()) / 86400e3);
}

async function uyar(metin) {
  try { await telegramYaz(metin); } catch (h) { console.error('[akil]', 'telegram', String(h.message || h).slice(0, 80)); }
}

/** Bir tur: plan sırası, network sırası, sağlık. Testler doğrudan çağırır. */
export async function akilIsciTur(adres, anahtar, simdi = new Date()) {
  try { await tur(anahtar, { adres, sunucu: true }); } catch (h) { console.error('[akil]', String(h.message || h).slice(0, 120)); }
  try { await networkTur(anahtar, { adres, sunucu: true }); } catch (h) { console.error('[akil]', 'network', String(h.message || h).slice(0, 120)); }

  akilIsci.saglikli = claudeDurum.artArda < SAGLIKSIZ_ESIK && !(claudeDurum.artArda && GIRIS_HATASI.test(claudeDurum.hata || ''));
  akilIsci.hata = claudeDurum.hata;
  if (!akilIsci.saglikli && !uyarildi) { uyarildi = true; await uyar(girisUyariMetni(claudeDurum.hata)); }
  if (akilIsci.saglikli) uyarildi = false;

  const kalan = bitiseKalanGun(process.env.CLAUDE_ANAHTAR_BITIS, simdi);
  const bugun = simdi.toISOString().slice(0, 10);
  if (kalan !== null && kalan <= BITIS_UYARI_GUN && bitisUyariGunu !== bugun) {
    bitisUyariGunu = bugun;
    await uyar(`Sunucudaki Claude anahtarının bitmesine ${Math.max(kalan, 0)} gün kaldı.\n`
      + 'Bilgisayarda "claude setup-token" ile yenisini al; Coolify\'da CLAUDE_CODE_OAUTH_TOKEN ve CLAUDE_ANAHTAR_BITIS\'i güncelle.');
  }
}

/** Sunucu dinlemeye başlayınca çağrılır. Ayarlı değilse hiçbir şey yapmaz: sıra bilgisayarda kalır. */
export function akilIsciBaslat(port) {
  if (!akilIsciAyarli()) { console.log('[akil] kapalı (CLAUDE_CODE_OAUTH_TOKEN yok): sıra bilgisayarda'); return false; }
  if (zamanlayici) return true;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = anahtarTemizle(process.env.CLAUDE_CODE_OAUTH_TOKEN);   // Claude Code bunu ortamdan okur
  akilIsci.anahtar = anahtarBicimi(process.env.CLAUDE_CODE_OAUTH_TOKEN);
  const adres = `http://127.0.0.1:${port}`;
  const anahtar = process.env.PLAN_ANAHTAR.trim();
  akilIsci.acik = true;
  console.log('[akil] açık: sıra sunucuda işlenir · anahtar', akilIsci.anahtar);
  const dongu = async () => {
    await akilIsciTur(adres, anahtar);
    zamanlayici = setTimeout(dongu, ARALIK_MS);
    zamanlayici.unref();
  };
  zamanlayici = setTimeout(dongu, 5_000);
  zamanlayici.unref();
  return true;
}

/** Testler için. */
export function akilIsciDurdur() {
  if (zamanlayici) clearTimeout(zamanlayici);
  zamanlayici = null; uyarildi = false; bitisUyariGunu = null;
  akilIsci.acik = false; akilIsci.saglikli = true; akilIsci.hata = null;
}
