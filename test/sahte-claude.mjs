/* Sahte Claude Code (`claude -p --output-format json` gibi davranır). Testler CLAUDE_YOL ile buna yönlendirir.
   SAHTE_CLAUDE=hata → giriş düşmüş gibi cevap verir. Dışarıya hiçbir istek gitmez. */

let girdi = '';
process.stdin.on('data', (x) => { girdi += x; });
process.stdin.on('end', () => {
  if (process.env.SAHTE_CLAUDE === 'hata') {
    process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Failed to authenticate: OAuth session expired and could not be refreshed' }));
    return;
  }
  const not = girdi.slice(girdi.lastIndexOf('Not:') + 4).trim();
  const v = /girişimci/.test(girdi)
    ? { kisiId: null, yeni: null, hafiza: { deger: [], ilgi: [not.slice(0, 60)], hedef: [], oncelik: [], hayat: [] }, sorulacak: [], bilgi: {} }
    : { isler: not.split(/,\s*/).map((b) => ({ baslik: b.charAt(0).toUpperCase() + b.slice(1), kadran: 1, gun: null, bas: null, bit: null })) };
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(v) }));
});
