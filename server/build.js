// Makes server/job_watcher.js from the laptop's job_watcher.js: node build.js ../job_watcher.js
// The repository is public, so the phone number and the ntfy topic are taken out. Stops if anything private is left.
const fs = require('fs'), path = require('path');
let s = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'job_watcher.js'), 'utf8').replace(/\r\n/g, '\n');
const r = (a, b) => { const n = typeof a === 'string' ? s.split(a).length - 1 : (s.match(new RegExp(a.source, a.flags + 'g')) || []).length; if (n !== 1) throw new Error(`found ${n} times: ${a}`); s = s.replace(a, typeof b === 'string' ? () => b : b); };
const secret = [(s.match(/^const SELF = ['"]?([^'";]+)/m) || [])[1], (s.match(/^const NTFY_TOPIC = ['"]([^'"]+)/m) || [])[1]];
if (!secret[0] || !secret[1]) throw new Error('SELF or NTFY_TOPIC not found');
r(/^const SELF = .*$/m, "const ENV = process.env || {};\nconst SELF = ENV.SELF || '';");
r(/^const NTFY_TOPIC = .*$/m, "const NTFY_TOPIC = ENV.NTFY_TOPIC || '';                     // empty on the server: WhatsApp only, the GitHub half rings");
r('const DIR = __dirname;', "const DIR = __dirname;\n// all = everything; public = forums, job boards, LinkedIn Jobs (no login); social = LinkedIn + Facebook posts (needs logins)\nconst PART = (process.env || {}).WATCH_PART || 'public';");
r('const buzz = () => exec(', "const buzz = () => process.platform === 'win32' && exec(");
r('function keepAwake() {\n', "function keepAwake() {\n  if (process.platform !== 'win32') return;\n");
r('async function ring(title, message, click, quiet) {\n', 'async function ring(title, message, click, quiet) {\n  if (!NTFY_TOPIC) return true;\n');
r('async function beat() {\n', 'async function beat() {\n  if (!NTFY_TOPIC) return;\n');
r('  log(`group "${WA_GROUP}" not found, using self chat`);\n', '  if (!SELF) throw new Error(`group "${WA_GROUP}" not found`);\n  log(`group "${WA_GROUP}" not found, using self chat`);\n');
r('const hits = [...await scan(seen, first), ...await scanLinkedIn(seen), ...await scanSocial(seen), ...await scanBoards(seen)];',
  "const pub = PART !== 'social', soc = PART !== 'public';\n      const hits = [...(pub ? await scan(seen, first) : []), ...(pub ? await scanLinkedIn(seen) : []), ...(soc ? await scanSocial(seen) : []), ...(pub ? await scanBoards(seen) : [])];");
r("  watchdog();\n  keepAwake();\n", `  if (process.argv[2] === 'qr') {            // server without a screen: the WhatsApp QR is drawn in the terminal
    const qr = require('qrcode-terminal');
    await openWA(true);
    await page.goto('https://web.whatsapp.com');
    let last = '';
    for (let i = 0; i < 300; i++) {
      if (await page.locator('#pane-side').count()) { console.clear(); console.log('WhatsApp login ho gaya.'); await page.waitForTimeout(8000); await ctx.close(); return; }
      const ref = await page.locator('div[data-ref]').first().getAttribute('data-ref', { timeout: 1500 }).catch(() => '');
      if (ref && ref !== last) { last = ref; console.clear(); qr.generate(ref, { small: true }); console.log('WhatsApp > Linked devices > Link a device'); }
      await page.waitForTimeout(1500);
    }
    await ctx.close();
    process.exitCode = 1;
    return;
  }
  watchdog();
  keepAwake();
`);
r("Job watcher chalu ho gaya (naya reader). LinkedIn aur Facebook har 4 se 5 minute, n8n/Make/Retell forums har 1 se 2 minute, job boards har ghante check ho rahe hain.", "Job watcher server par chalu ho gaya. n8n/Make/Retell forums har 1 se 2 minute, job boards har ghante check ho rahe hain.");
for (const x of secret) if (s.includes(x)) throw new Error('private value still in the output');
if (/\b923\d{9}\b|\b03\d{9}\b|[\w.+-]+@gmail\.com/.test(s)) throw new Error('a phone number or gmail address is in the output');
fs.writeFileSync(path.join(__dirname, 'job_watcher.js'), s);
console.log('built', s.length);
