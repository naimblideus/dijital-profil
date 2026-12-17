/* Claude Code'u başsız (-p) çağırır, cevaptaki JSON'u döndürür. Plan aklı ve network aklı ikisi de kullanır;
   bilgisayarda da sunucuda da (sunucu/akil-isci.mjs) aynı kod çalışır.

   Giriş: bilgisayarda Claude Code'un kendi girişi; sunucuda ya da süresi dolmasın istenen yerde
   CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token` ile alınan 1 yıllık anahtar).
   Claude hiçbir araç kullanamaz, boş bir klasörde çalışır: yalnız metin okur, JSON yazar. */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const YASAK = ['Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Write', 'Edit', 'NotebookEdit', 'Task', 'Agent', 'Skill', 'Read', 'Glob', 'Grep'];

/** Bilgisayarda ~/.local/bin/claude(.exe); yoksa (sunucu) PATH'teki `claude`. */
export function claudeYolu() {
  if (process.env.CLAUDE_YOL) return process.env.CLAUDE_YOL;
  const yerel = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return fs.existsSync(yerel) ? yerel : 'claude';
}

/** Son çağrının sonucu: işçi buna bakıp girişin düştüğünü anlar ve haber verir. */
export const claudeDurum = { sonBasari: 0, sonHata: 0, hata: null, artArda: 0 };

function hataYaz(neden) {
  claudeDurum.sonHata = Date.now();
  claudeDurum.hata = String(neden || 'bilinmiyor').slice(0, 200);
  claudeDurum.artArda++;
  console.error(new Date().toISOString(), 'claude:', claudeDurum.hata);
}

/**
 * @param {string} metin istem + veri
 * @param {string} onek geçici klasör adı
 * @returns {Promise<object|null>} cevaptaki ilk {...} nesnesi; olmazsa null
 */
export function claudeSor(metin, onek = 'akil-') {
  const bos = fs.mkdtempSync(path.join(os.tmpdir(), onek));     // boş klasör: proje bağlamı yüklenmez
  const args = ['-p', '--model', process.env.AKIL_MODEL || 'sonnet', '--permission-mode', 'dontAsk', '--strict-mcp-config',
    '--disallowedTools', YASAK.join(','), '--output-format', 'json'];
  return new Promise((coz) => {
    const yol = claudeYolu();
    // .mjs yolu: testlerin sahte Claude'u (node ile çalıştırılır).
    // Linux (sunucu): en düşük işlemci önceliği; sunucu meşgulse müşteri istekleri önce gelir, sınıflandırma bekler.
    const [komut, ilk] = /\.m?js$/.test(yol) ? [process.execPath, [yol]]
      : process.platform === 'linux' ? ['nice', ['-n', '19', yol]] : [yol, []];
    const p = spawn(komut, [...ilk, ...args], { cwd: bos, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let cikti = '';
    let hataCikti = '';
    const sure = setTimeout(() => p.kill(), 120_000);
    p.stdout.on('data', (x) => { cikti += x; });
    p.stderr.on('data', (x) => { if (hataCikti.length < 2000) hataCikti += x; });
    p.on('error', (h) => { clearTimeout(sure); hataYaz('başlatılamadı: ' + h.message); coz(null); });
    p.on('close', () => {
      clearTimeout(sure);
      fs.rmSync(bos, { recursive: true, force: true });
      let j;
      try { j = JSON.parse(cikti); } catch { hataYaz(hataCikti.trim() || 'cevap JSON değil'); return coz(null); }
      // Giriş düşünce ("OAuth session expired", "Invalid API key") sebep görünsün: yoksa iş sessizce sırada bekler.
      if (j.is_error) { hataYaz(j.result || j.terminal_reason); return coz(null); }
      try {
        const yazi = String(j.result || '');
        const v = JSON.parse(yazi.slice(yazi.indexOf('{'), yazi.lastIndexOf('}') + 1));
        if (!v || typeof v !== 'object') throw new Error();
        claudeDurum.sonBasari = Date.now(); claudeDurum.artArda = 0; claudeDurum.hata = null;
        coz(v);
      } catch { coz(null); }      // Claude cevap verdi ama JSON bozuk: giriş sorunu değil, sayaç artmaz
    });
    p.stdin.end(metin);
  });
}
