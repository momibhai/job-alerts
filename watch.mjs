// Cloud job watcher (GitHub Actions, every ~10 min, works while Ali's laptop is off).
// Sources: n8n / Make / Retell forum hiring posts + LinkedIn Jobs (public, remote only).
// Alerts: loud ntfy push to Ali's phone (topic in secret NTFY_TOPIC).
import fs from 'node:fs';
const TOPIC = process.env.NTFY_TOPIC;
const SEEN = 'seen.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FORUMS = [
  { name: 'n8n forum', base: 'https://community.n8n.io', feed: '/c/jobs/13/l/latest.json', maxReplies: 99 },
  { name: 'Make forum', base: 'https://community.make.com', feed: '/c/hire-a-pro/hire-help/74/l/latest.json', maxReplies: 10 },
  { name: 'Retell forum', base: 'https://community.retellai.com', feed: '/latest.json', maxReplies: 10, needHireTitle: true },
];
const LI_QUERIES = ['n8n', 'AI automation', 'gohighlevel', 'voice AI agent', 'whatsapp automation', 'AI agent developer', 'automation specialist'];
const HIRE = /\bhir(e|ing)\b|looking for|\bneed(ed)?\b|wanted|seeking|freelanc|contract|paid project|budget/i;
const FOR_HIRE = /\[for hire\]|\bfor hire\b|offering my|available for (work|projects)|i build|i help|seeking (remote )?(career|opportunit|work|job|role)|open to (work|opportunit)|looking for (work|a job|opportunit|clients)/i;
const SKILL = /n8n|make\.com|\bmake\b|zapier|gohighlevel|high ?level|\bghl\b|whatsapp|voice|vapi|retell|elevenlabs|\brag\b|chat ?bot|\bagent|\bai\b|automat|shopify|airtable|\bcrm\b|\bllm|openai|workflow|api integration/i;
const RED = /commission[- ]?(only|based)|\bunpaid\b|volunteer|equity only|no pay|zero[- ]budget|revenue share|telegram|crypto|usdt|registration fee|pay (a|the) fee|training fee|send (a )?cheque/i;
const ONLY_COUNTRY = /(india|bangladesh|philippines|us|usa|uk|eu|europe|latam|canada) only|only (from|in) (india|bangladesh|the us|usa|uk)/i;
const OTHER_LANG = /(portuguese|spanish|german|french|italian|dutch|japanese|korean|chinese|mandarin|russian|turkish|polish|hebrew|bahasa)\b[^.]{0,40}\b(fluent|native|required)|\b(fluent|native)[^.]{0,30}\b(portuguese|spanish|german|french|italian|dutch|japanese|korean|chinese)|(portuguese|spanish|german|french|italian|dutch) required/i;
const ENGLISH = /(fluent|native|excellent|strong|perfect)\s+(spoken\s+|verbal\s+)?english|english\s+(calls?|speaking|speaker)|phone sales|cold call/i;
const LI_SKILL = /n8n|make\.com|zapier|gohighlevel|high ?level|\bghl\b|whatsapp|voice (ai|agent)|vapi|retell|elevenlabs|ai automation|automation (specialist|engineer|developer|expert|consultant|architect)|ai agent|agentic|chat ?bot|workflow automation|\brag\b|ai integration|no-?code|low-?code/i;
const LI_NOISE = /test automation|automation test|\bqa\b|sdet|quality assurance|selenium|cypress|plc|scada|industrial|mechanical|electrical|robotics|building automation|sales (rep|executive|manager)|account executive|recruiter|intern\b|\bvp\b|director|head of|principal|staff engineer|devops|network automation|infrastructure automation|\brpa\b|automation anywhere|uipath|blue prism|servicenow|salesforce|agentforce|\bsap\b|research|computer vision|machine learning|german|french|spanish|dutch|japanese|italian|arabic speaking|on-?site|hybrid/i;
const NON_LATIN = /[Ѐ-ӿ؀-ۿऀ-ॿ぀-ヿ㐀-鿿가-힯]/;
const BUDGET = /(\$|usd|£|€|aed)\s?\d[\d,.]*\s?k?(\s?(-|–|to)\s?(\$|£|€)?\s?\d[\d,.]*\s?k?)?(\s?(\/|per)\s?(hr|hour|month|mo|week|project))?/i;
const strip = (h) => (h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seen; try { seen = new Set(JSON.parse(fs.readFileSync(SEEN, 'utf8'))); } catch { seen = new Set(); }
const firstRun = seen.size === 0;
const hits = [];

async function getJSON(u) { const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' } }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); }

for (const s of FORUMS) {
  let topics;
  try { topics = (await getJSON(s.base + s.feed)).topic_list.topics; } catch (e) { console.log('feed error', s.name, e.message); continue; }
  for (const t of topics) {
    const key = `${s.base}/t/${t.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ageH = (Date.now() - new Date(t.created_at)) / 3600000;
    if (firstRun || ageH > 6 || t.pinned || (t.posts_count || 1) - 1 > s.maxReplies || FOR_HIRE.test(t.title)) continue;
    if (s.needHireTitle && !HIRE.test(t.title)) continue;
    let body = '';
    try { body = strip((await getJSON(`${s.base}/t/${t.id}.json`)).post_stream.posts[0].cooked); } catch {}
    const text = `${t.title} ${body}`;
    if (!HIRE.test(text) || !SKILL.test(text) || FOR_HIRE.test(body.slice(0, 200)) || RED.test(text) || OTHER_LANG.test(text) || ONLY_COUNTRY.test(text)) continue;
    hits.push({ title: `${s.name}: ${t.title}`, url: `${s.base}/t/${t.slug}/${t.id}`, msg: [(text.match(BUDGET) || [''])[0] && `Budget: ${(text.match(BUDGET) || [''])[0]}`, ENGLISH.test(text) && 'English calls: UMER', body.slice(0, 300)].filter(Boolean).join('\n') });
  }
}

const liFirst = ![...seen].some((k) => k.startsWith('li:'));
for (const q of LI_QUERIES) {
  try {
    const r = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(q)}&location=Worldwide&geoId=92000000&f_TPR=r86400&f_WT=2&sortBy=DD&start=0`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
    if (!r.ok) { console.log('LinkedIn', q, r.status); await sleep(6000); continue; }
    const html = await r.text();
    for (const card of html.split('<li').slice(1)) {
      const id = (card.match(/jobPosting:(\d+)/) || [])[1];
      if (!id || seen.has(`li:${id}`)) continue;
      seen.add(`li:${id}`);
      if (liFirst) continue;
      const title = strip((card.match(/base-search-card__title[^>]*>([\s\S]*?)<\/h3>/) || [])[1]);
      const company = strip((card.match(/base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/) || [])[1]);
      const loc = strip((card.match(/job-search-card__location[^>]*>([\s\S]*?)<\/span>/) || [])[1]);
      const when = strip((card.match(/<time[^>]*>([\s\S]*?)<\/time>/) || [])[1]);
      if (/\b(days?|weeks?|months?)\b/i.test(when) && !/^1 day/i.test(when)) continue;
      if (!LI_SKILL.test(title) || LI_NOISE.test(title) || LI_NOISE.test(loc) || NON_LATIN.test(title) || RED.test(title)) continue;
      hits.push({ title: `LinkedIn Job: ${title}`, url: `https://www.linkedin.com/jobs/view/${id}/`, msg: `${company} (${loc}), ${when}` });
    }
  } catch (e) { console.log('LinkedIn error', q, e.message); }
  await sleep(4000);
}

for (const h of hits.slice(0, 15)) {
  const r = await fetch('https://ntfy.sh/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title: h.title.slice(0, 200), message: `${h.msg}\n${h.url}`.slice(0, 1500), priority: 5, tags: ['rotating_light'], click: h.url }) });
  console.log('ntfy', r.status, h.title);
  await sleep(1500);
}
fs.writeFileSync(SEEN, JSON.stringify([...seen].slice(-6000)));
console.log(`done: ${hits.length} alerts${firstRun ? ' (first run: only remembered)' : ''}`);
