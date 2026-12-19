// Shows the server's browser to Ali, so that he can log in himself: node login-screen.js li|fb
// Listens on 127.0.0.1 only (reached through an SSH tunnel) and behind a random address. Nothing typed is stored or logged.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { chromium } = require('playwright');
const pf = process.argv[2];
if (pf !== 'li' && pf !== 'fb') { console.log('li | fb'); process.exit(1); }
const START = process.env.START_URL || (pf === 'li' ? 'https://www.linkedin.com/login' : 'https://www.facebook.com/login');
const COOKIE = pf === 'li' ? 'li_at' : 'c_user';
const tmp = path.join(__dirname, `.${pf}_login`), prof = path.join(__dirname, `.${pf}_profile`), stop = path.join(__dirname, 'leads', 'social_stop.json');
const PORT = 8899, W = 1100, H = 760, key = crypto.randomBytes(12).toString('hex');
const KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End']);
const PAGE = `<!doctype html><meta charset=utf-8><title>Server login</title><body style="margin:0;background:#222;color:#eee;font:15px sans-serif">
<p style="margin:8px">Yeh server ka browser hai. Tasveer par click karein aur seedha type karein. Huroof thori der se nazar aate hain. <b id=m></b></p><img id=s width=${W} height=${H} style="display:block;cursor:crosshair" draggable=false>
<script>const s=document.getElementById('s'),m=document.getElementById('m');let q=Promise.resolve();
const send=(e)=>{q=q.then(()=>fetch('ev',{method:'POST',body:JSON.stringify(e)})).catch(()=>{})};
const at=(e)=>{const b=s.getBoundingClientRect();return{x:e.clientX-b.left,y:e.clientY-b.top}};
s.onmousedown=(e)=>{e.preventDefault();send({t:'down',...at(e)})};s.onmouseup=(e)=>send({t:'up',...at(e)});
let mv=0;s.onmousemove=(e)=>{if(e.buttons&&Date.now()-mv>40){mv=Date.now();send({t:'move',...at(e)})}};
s.onwheel=(e)=>{e.preventDefault();send({t:'wheel',d:e.deltaY})};
onkeydown=(e)=>{if(e.ctrlKey||e.metaKey)return;e.preventDefault();send(e.key.length===1?{t:'text',k:e.key}:{t:'key',k:e.key})};
onpaste=(e)=>{e.preventDefault();send({t:'text',k:e.clipboardData.getData('text')})};
(async()=>{for(;;){try{const r=await fetch('shot');if(r.status===204){m.textContent='Login ho gaya. Yeh tab band kar dein.';return}const u=URL.createObjectURL(await r.blob());const o=s.src;s.src=u;if(o)URL.revokeObjectURL(o)}catch{m.textContent='Connection ruk gaya.'}await new Promise(r=>setTimeout(r,500))}})()</script>`;
(async () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(tmp, { headless: true, viewport: { width: W, height: H }, deviceScaleFactor: 1.5, locale: 'en-US' });   // English: other scripts have no font here
  const first = ctx.pages()[0] || await ctx.newPage();
  const cur = () => ctx.pages().at(-1) || first;                    // a popup, when there is one
  let done = false;
  const server = http.createServer(async (q, a) => {
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(q.headers.host) || !q.url.startsWith(`/${key}/`)) { a.writeHead(404); return a.end(); }
    const what = q.url.slice(key.length + 2);
    try {
      if (what === '') { a.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); return a.end(PAGE); }
      if (done) { a.writeHead(204); return a.end(); }
      if (what === 'shot') { const b = await cur().screenshot({ type: 'jpeg', quality: 85 }); a.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); return a.end(b); }
      if (what === 'ev' && q.method === 'POST') {
        let d = ''; for await (const c of q) { d += c; if (d.length > 5000) throw new Error('too long'); }
        const e = JSON.parse(d), p = cur();
        if (e.t === 'down') { await p.mouse.move(e.x, e.y); await p.mouse.down(); }
        else if (e.t === 'up') { await p.mouse.move(e.x, e.y); await p.mouse.up(); }
        else if (e.t === 'move') await p.mouse.move(e.x, e.y);
        else if (e.t === 'wheel') await p.mouse.wheel(0, e.d);
        else if (e.t === 'text') await p.keyboard.insertText(String(e.k));
        else if (e.t === 'key' && KEYS.has(e.k)) await p.keyboard.press(e.k);
        a.writeHead(200); return a.end();
      }
      a.writeHead(404); a.end();
    } catch { try { a.writeHead(500); a.end(); } catch {} }
  }).listen(PORT, '127.0.0.1', () => console.log(`\nhttp://127.0.0.1:${PORT}/${key}/\n\n30 min ke andar login karein.`));
  await first.goto(START, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => console.log('page did not open'));
  const end = Date.now() + 30 * 60000;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 2000));
    const ok = (await ctx.cookies()).some((c) => c.name === COOKIE) && !/login|checkpoint|challenge|two_step|auth/.test(cur().url());
    if (ok) { done = true; break; }
  }
  await new Promise((r) => setTimeout(r, 5000));
  await ctx.close(); server.close(); server.closeAllConnections();
  if (done) {
    fs.rmSync(prof, { recursive: true, force: true }); fs.renameSync(tmp, prof);
    try { const s = JSON.parse(fs.readFileSync(stop, 'utf8')); delete s[pf]; fs.writeFileSync(stop, JSON.stringify(s)); } catch {}
    console.log('LOGIN SAVED');
  } else { fs.rmSync(tmp, { recursive: true, force: true }); console.log('time over, nothing saved'); }
})();
