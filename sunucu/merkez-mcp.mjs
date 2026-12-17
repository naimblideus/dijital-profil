/* Nexus Merkez'e MCP istemcisi — sunucudan sunucuya, Bearer anahtarlı (CRM'deki /api/mcp ucu).
   Ortam:
     MERKEZ_MCP_ANAHTAR  Merkez → Anahtarlar'da kurucunun adına açılan anahtar (rol: YONETICI; OKU olursa
                         ekran yalnız okur, "Ver" ve "Ekibe yaz" reddedilir). Yoksa CEO ekranının Merkez tarafı KAPALI.
     MERKEZ_MCP_URL      İsteğe bağlı; yoksa NEXUS_CRM_URL + /api/mcp.
   Merkez durumsuz JSON-RPC konuşur: oturum açılmaz, her çağrı tek POST. Araç sonucu tek bir metin
   parçasıdır (JSON). Hiçbir hata dışarı fırlamaz; günlüğe yalnız araç adı ve durum kodu yazılır. */

import { crmKoku } from './crm.mjs';

const ZAMAN_ASIMI = 15_000;
let sira = 0;

export function merkezAdresi() {
  const acik = String(process.env.MERKEZ_MCP_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^\s/]+/i.test(acik)) return acik;
  return crmKoku() ? crmKoku() + '/api/mcp' : '';
}

export function merkezAyarli() {
  return Boolean(merkezAdresi() && String(process.env.MERKEZ_MCP_ANAHTAR || '').trim());
}

/** Merkez kullanıcı metnini { kullanici_verisi: "…" } diye sarar; ekran için düz metne açar (iç içe her yerde). */
export function duz(x) {
  if (Array.isArray(x)) return x.map(duz);
  if (x && typeof x === 'object') {
    const anahtarlar = Object.keys(x);
    if (anahtarlar.length === 1 && anahtarlar[0] === 'kullanici_verisi') return x.kullanici_verisi;
    const y = {};
    for (const k of anahtarlar) y[k] = duz(x[k]);
    return y;
  }
  return x;
}

/**
 * Bir Merkez aracını çağırır.
 * @returns {Promise<{ ok: boolean, durum: number, v: any, hata?: string }>}
 *   durum: -1 ayarsız · 0 ağ/zaman aşımı · HTTP kodu · 200 + ok:false = araç reddetti (v.hata)
 */
export async function merkezArac(ad, args = {}, zamanAsimi = ZAMAN_ASIMI) {
  if (!merkezAyarli()) return { ok: false, durum: -1, v: {}, hata: 'kapali' };
  let c;
  try {
    c = await fetch(merkezAdresi(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + String(process.env.MERKEZ_MCP_ANAHTAR).trim()
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++sira, method: 'tools/call', params: { name: ad, arguments: args } }),
      signal: AbortSignal.timeout(zamanAsimi)
    });
  } catch (h) {
    console.error('[merkez]', ad, h && h.name === 'TimeoutError' ? 'zaman-asimi' : 'ag-hatasi');
    return { ok: false, durum: 0, v: {}, hata: 'ag' };
  }
  if (!c.ok) {
    console.error('[merkez]', ad, c.status);
    return { ok: false, durum: c.status, v: {}, hata: c.status === 401 ? 'anahtar' : c.status === 429 ? 'sinir' : 'http' };
  }
  let govde;
  try { govde = await c.json(); } catch { return { ok: false, durum: c.status, v: {}, hata: 'json' }; }
  if (govde && govde.error) return { ok: false, durum: 200, v: {}, hata: String(govde.error.message || 'rpc').slice(0, 200) };
  const r = govde && govde.result;
  const metin = r && Array.isArray(r.content) && r.content[0] && typeof r.content[0].text === 'string' ? r.content[0].text : '';
  let v = {};
  try { v = metin ? JSON.parse(metin) : {}; } catch { v = { hata: metin.slice(0, 200) }; }
  v = duz(v);
  if (r && r.isError || (v && v.ok === false)) {
    const hata = typeof v.hata === 'string' ? v.hata : (v.hata && typeof v.hata.mesaj === 'string' ? v.hata.mesaj : 'reddedildi');
    return { ok: false, durum: 200, v, hata: hata.slice(0, 300) };
  }
  return { ok: true, durum: 200, v };
}
