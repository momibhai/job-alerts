// Instant job watcher: polls the n8n, Make and Retell forums every 90 s and LinkedIn Jobs
// (public search, no login) every 10 min. Each new matching post: laptop alarm, a loud
// phone push (ntfy app, topic below) and full details to Ali's WhatsApp self chat.
// No Claude usage. First time: `node job_watcher.js login` and scan the QR.
// Normal: `node job_watcher.js` (runs headless, keeps going).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ENV = process.env || {};
const SELF = ENV.SELF || '';
const DIR = __dirname;
// Which half runs here: all; public = forums, job boards, LinkedIn Jobs (server); social = LinkedIn + Facebook posts (laptop). Laptop setting: leads/watch_part.txt
let PART = (process.env || {}).WATCH_PART || '';
if (!PART) { try { PART = fs.readFileSync(path.join(DIR, 'leads', 'watch_part.txt'), 'utf8').trim(); } catch {} }
PART = PART || 'public';
const SEEN_FILE = path.join(DIR, 'leads', 'watcher_seen.json');
const LOG_FILE = path.join(DIR, 'leads', 'job_alerts_log.md');
const STATUS_FILE = path.join(DIR, 'leads', 'watcher_status.json');
const PROFILE = path.join(DIR, '.wa_profile');
const POLL_MS = 60 * 1000;
// Phone ring: install the free "ntfy" app, subscribe to this topic, set its sound/priority to max.
const NTFY_TOPIC = ENV.NTFY_TOPIC || '';                     // empty on the server: WhatsApp only, the GitHub half rings
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LI_EVERY_MS = 20 * 60 * 1000;
const LI_QUERIES = ['n8n', 'AI automation', 'automation engineer AI', 'make.com', 'gohighlevel', 'voice AI agent', 'whatsapp automation', 'AI agent developer', 'zapier automation'];
const LI_SKILL = /n8n|make\.com|zapier|gohighlevel|high ?level|\bghl\b|whatsapp|voice (ai|agent)|vapi|retell|elevenlabs|ai automation|automation (specialist|engineer|developer|expert|consultant|architect)|ai agent|agentic|chat ?bot|workflow automation|\brag\b|ai integration|no-?code|low-?code/i;
const LI_NOISE = /test automation|automation test|\bqa\b|sdet|quality assurance|selenium|cypress|plc|scada|industrial|mechanical|electrical|robotics|building automation|sales (rep|executive|manager)|account executive|recruiter|intern\b|\bvp\b|director|head of|principal|staff engineer|(engineering|product|project|program) manager|devops|network automation|infrastructure automation|\brpa\b|automation anywhere|uipath|blue prism|servicenow|salesforce|agentforce|\bsap\b|research|computer vision|machine learning|german|french|spanish|dutch|japanese|italian|arabic speaking|on-?site|hybrid|analista|especialista|desenvolvedor|engenheiro|ingenier[oa]|desarrollador|automa[cç][aã]o|automatizaci[oó]n|automatisering|entwickler|tester|dynamics 365|power platform/i;
const NON_LATIN = /[Ѐ-ӿ؀-ۿऀ-ॿ぀-ヿ㐀-鿿가-힯]/;
// LinkedIn tags many office jobs as "remote", so the description decides (see judgeJob).
const JOB_REMOTE = /\bremote(ly)?\b|work from (home|anywhere)|\bwfh\b|anywhere in the world|worldwide/i;
const JOB_REMOTE_STRONG = /(100%|fully|full) remote|remote[^.]{0,30}(anywhere|worldwide)/i;
const JOB_ONSITE = /on-?site|\bin[- ]office|hybrid|smart working|relocat|job location\s*[-:]|(our|the|ons) (office|kantoor) in\b/i;
const JOB_RESTRICT = /work permit|right to work|work authori[sz]ation|(legally )?authori[sz]ed to work|visa sponsorship|(u\.?s\.?|eu|uk) citizens?|(across|within|anywhere in|residents? of) the (us|u\.s\.|usa|united states|uk|eu)\b|must (be based|be located|reside|live) in|(engineer|developer|specialist|candidate|expert|consultant|applicant)s?[^.]{0,30}\bbased in\b|fluent in (cantonese|mandarin|arabic|hindi)|(candidates?|applicants?)[^.]{0,30}\b(located|based|residing|living) in (?!any)/i;
const CITY_LOC = /,|\b(area|region|emirate)\b/i;
function judgeJob(desc, loc) {                                 // returns '' when OK, else the reason to skip
  if (!desc) return CITY_LOC.test(loc) ? 'remote not confirmed' : '';
  if (isRed(desc)) return 'red flag';
  if (OTHER_LANG.test(desc)) return 'other language';
  if (JOB_RESTRICT.test(desc)) return 'country restricted';
  if (JOB_ONSITE.test(desc) && !JOB_REMOTE_STRONG.test(desc)) return 'on-site/hybrid';
  if (CITY_LOC.test(loc) && !JOB_REMOTE.test(desc)) return 'remote not confirmed';
  return '';
}
const WA_GROUP = 'Automation Project Opportunity';
const LI_PROFILE = path.join(DIR, '.li_profile');
const FB_PROFILE = path.join(DIR, '.fb_profile');
const FB_GROUPS_FILE = path.join(DIR, 'leads', 'fb_groups.json');
const SOCIAL_EVERY_MS = 60 * 1000;   // LinkedIn/Facebook posts: every 3 min (Ali wants to be first)
const LI_POST_QUERIES = ['hiring n8n', 'looking for AI automation freelancer', 'hiring gohighlevel remote', 'looking for voice AI agent developer', 'hiring AI automation specialist remote', 'hiring automation freelancer make zapier', 'need n8n expert'];   // short and specific: broad ones ("hiring AI automation") fill up with noise in 10 minutes, long OR ones find nothing
const FB_SEARCHES = ['hiring n8n', 'hiring gohighlevel', 'looking for AI automation expert', 'hiring voice AI agent', 'need n8n developer', 'hiring AI automation remote',
  // 22 Dec 2026: posts by single people that a hiring-only search missed ("Looking for an AI Expert!")
  'looking for AI expert', 'looking for AI specialist', 'need AI automation', 'looking for automation expert', 'need help with n8n', 'make.com expert needed',
  'zapier expert needed', 'AI agent developer needed', 'chatbot developer needed', 'looking for GHL expert', 'need AI developer', 'n8n workflow help'];
const HIRE_POST = /hiring|we'?re looking for|we are looking for|looking for (an?|someone|a skilled|experienced)|need (an?|someone)|seeking (an?|experienced|ai|n8n|help)\b|job opening|open (role|position)|send (your |me )?(cv|resume)|dm me|apply (now|here|via|through)|budget/i;
const SELF_PROMO = /open to work|open to (new |remote )+(positions|roles|opportunit)|if you'?re hiring|(seeking|looking for) (a |an |my |new |exciting )*(new )?(job|role|position|opportunit)|#opentowork|i'?m (an? )?(available|freelancer)|hire me|my services|available for (new )?(projects|work)|\bi build\b|\bi help (businesses|companies|agencies)|dm me for (a )?(free|quote)|book a call with me|here(?: is|'s) my (resume|cv|portfolio)\b|feel free to contact me for (any )?[\w ]{0,30}projects/i;
const REMOTE = /\bremote\b|work from (home|anywhere)|\bwfh\b|anywhere in the world|worldwide|fully distributed|freelance|contract(or)?\b|project[- ]based|part[- ]time/i;
const ONSITE = /on-?site|in[- ]office|hybrid|relocat|must be (based|located) in/i;
const LANDS = "(us|usa|u\\.s\\.a?|united states|uk|united kingdom|canada|india|ireland|europe|eu|poland|germany|latam|latin america|philippines|australia|brazil|mexico|nigeria|egypt)";
const POST_RESTRICT = new RegExp(`\\b${LANDS}[- ]only\\b|\\b(us|usa|uk|india|eu|canada)[- ]remote\\b|\\bremote( positions?| roles?| jobs?| career opportunities)?\\s*[-–—|,:(\\[/•]+\\s*(in |within )?(the )?${LANDS}\\b(?!\\s*(eastern|central|pacific|est|time|hours|business|shift|clients?|compan|agency))|${LANDS}\\s*[-–—|,:(•]+\\s*remote\\b|\\b(filipino|indian|us|uk|latam)s?[- ](applicants?|candidates?|residents?|citizens?)\\b|\\bw-?2\\b|green card|jobs?ph\\b|virtualassistantph|hiringph|jobs philippines|\\bopt\\b|\\b${LANDS}[- ]based (business |workflow |automation |ai )*(expert|developer|freelancer|candidates?|person|someone|professional|specialist)`, 'i');
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
let MAX_AGE = 6;

const SOURCES = [
  { name: 'n8n forum', base: 'https://community.n8n.io', feed: '/c/jobs/13/l/latest.json', maxReplies: 99 },
  { name: 'Make forum', base: 'https://community.make.com', feed: '/c/hire-a-pro/hire-help/74/l/latest.json', maxReplies: 10 },
  { name: 'Retell forum', base: 'https://community.retellai.com', feed: '/latest.json', maxReplies: 10, needHireTitle: true },
  // 24 Dec 2026: Retell has its own job-posts category; posts there need no hire word in the title (same seen key, so no double alerts)
  { name: 'Retell forum', base: 'https://community.retellai.com', feed: '/c/job-posts/42/l/latest.json', maxReplies: 10 },
];

const HIRE = /\bhir(e|ing)\b|looking for|\bneed(ed)?\b|wanted|seeking|freelanc|contract|paid project|budget/i;
const FOR_HIRE = /\[for hire\]|\bfor hire\b|offering my|available for (work|projects)|\bi build\b|\bi help\b|seeking (remote )?(career|opportunit|work|job|role)|open to (work|opportunit)|looking for (work|a job|opportunit|clients)/i;
const OTHER_LANG = /(bahasa|spanish|español|german|deutsch|french|français|portuguese|italian|dutch|japanese|korean|chinese|mandarin|russian|turkish|polish|hebrew)\b[^.]{0,40}\b(fluent|native)|\b(fluent|native)[^.]{0,30}\b(bahasa|spanish|german|french|portuguese|italian|dutch|japanese|korean|chinese|mandarin|russian|turkish|polish|hebrew)|speak(s|ing)? (bahasa|spanish|german|french|portuguese|italian|dutch|japanese)/i;

// Loud buzzer on the laptop: plays the Windows alarm sound 3 times.
const { exec } = require('child_process');
const buzz = () => process.platform === 'win32' && exec(`powershell -NoProfile -WindowStyle Hidden -Command "$p=New-Object Media.SoundPlayer 'C:\\Windows\\Media\\Alarm01.wav'; 1..3 | % { $p.PlaySync() }"`);
const SKILL = /n8n|make\.com|\bmake\b|zapier|gohighlevel|high ?level|\bghl\b|whatsapp|voice|vapi|retell|elevenlabs|\brag\b|chat ?bot|\bagent|\bai\b|automat|shopify|airtable|\bcrm\b|\bllm|openai|workflow|api integration/i;
const RED = /commission[- ]?(only|based)|\bunpaid\b|equity only|no pay|(contact|message|msg|dm|text|reach|add|join|write|ping)[^.]{0,40}\btelegram|on telegram|telegram\s*(:|@|id\b|group|channel|handle|username)|\bt\.me\/|(paid|pay|payment|salary|compensation) (in|via|with) crypto|crypto (payments?|wallet|trading|signals?|invest\w*)|usdt|registration fee|pay (a|the) fee|training fee|send (a )?cheque/i;
// Revenue/profit share with no guaranteed pay is commission work (17 Dec: Synvora alert). OK only when a real rate is also stated.
const REVSHARE = /(revenue|profit)[- ]?(shar(e|ing)|split)/i;
const PAID_RATE = /\/\s?hr\b|per hour|hourly rate|guaranteed|[$£€]\s?\d/i;
const isRed = (t) => RED.test(t) || (REVSHARE.test(t) && !PAID_RATE.test(t));
const POST_NOISE = /business partner|(client|lead|project) (hunter|finder|closer)s?\b|bring in (new )?clients|finding clients|client acquisition|upwork bidder|business development partner|not a paid|percentage of (the )?profits?|\binterns?(hip)?s?\b|partner program|growth partners?\b|affiliate program|cold callers?\b|appointment setters?\b|\bclosers?\b|volunteer|guidance report|no fixed (monthly )?(salary|pay)|sales development|looking for (new |more |long[- ]?term )?clients/i;
const ENGLISH = /(fluent|native|excellent|strong|perfect)\s+(spoken\s+|verbal\s+)?english|spoken english|english\s+(calls?|speaking|speaker)|phone sales|cold call|client[- ]facing calls?/i;
const BUDGET = /(\$|usd|£|€|aed)\s?\d[\d,.]*\s?k?(\s?(-|–|to)\s?(\$|£|€)?\s?\d[\d,.]*\s?k?)?(\s?(\/|per)\s?(hr|hour|month|mo|week|project))?/i;

const log = (line) => {
  const t = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi' });
  if (process.argv[2] !== 'dry') fs.appendFileSync(LOG_FILE, `- ${t} PKT (watcher): ${line}\n`);
  console.log(t, line);
};
const loadSeen = () => { try { return new Set(JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8'))); } catch { return null; } };
const saveSeen = (s) => fs.writeFileSync(SEEN_FILE, JSON.stringify([...s].slice(-8000)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (h) => (h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} ghante`; };

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 job-watcher', Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// Loud push to Ali's phone through ntfy (works even when the WhatsApp session is logged out).
async function ring(title, message, click, quiet) {
  if (!NTFY_TOPIC) return true;
  try {
    const r = await fetch('https://ntfy.sh/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: NTFY_TOPIC, title, message, priority: quiet ? 2 : 5, tags: [quiet ? 'mag' : 'rotating_light'], ...(click ? { click } : {}) }) });
    if (!r.ok) log(`ntfy failed: ${r.status}`);
    return r.ok;
  } catch (e) { log(`ntfy failed: ${e.message}`); return false; }
}

// LinkedIn Jobs, public guest search (no login, so Ali's account is never touched).
const PENDING_FILE = path.join(DIR, 'leads', 'watcher_pending.json');   // jobs waiting for a description + alerts not delivered yet
const pending = { jobs: [], alerts: [] };
try { Object.assign(pending, JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8'))); } catch {}
const savePending = () => fs.writeFileSync(PENDING_FILE, JSON.stringify(pending));
let liLast = 0, liStart = 0;
const LI_PER_RUN = 3;   // few requests per run (rotating), so LinkedIn is not pushed into 429
async function scanLinkedIn(seen) {
  if (Date.now() - liLast < LI_EVERY_MS) return [];
  liLast = Date.now();
  const liFirst = ![...seen].some((k) => k.startsWith('li:'));   // first LinkedIn run: only remember, don't alert
  const hits = [];
  let limited = false;
  const n = process.argv[2] === 'dry' ? LI_QUERIES.length : LI_PER_RUN;
  const queries = Array.from({ length: n }, (_, i) => LI_QUERIES[(liStart + i) % LI_QUERIES.length]);
  liStart = (liStart + n) % LI_QUERIES.length;
  const checkJob = async (job) => {
    const { id, when } = job;
    if (job.title && seen.has(`lij:${job.company}|${job.title}`.toLowerCase())) return;   // same job posted once per country
    let desc = '';
    if (!limited) {
      await sleep(4000);
      try {
        const d = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
        if (d.status === 429) { limited = true; liLast = Date.now() + 2 * 3600000; log('LinkedIn Jobs 429: pausing public job search for 2 hours'); }
        else if (d.ok) {
          const html = await d.text();
          desc = strip((html.match(/show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
          if (!job.title) {                                    // job from a Gmail alert: title, company and place come from the job page
            job.title = strip((html.match(/top-card-layout__title[^>]*>([\s\S]*?)<\/h2>/) || [])[1]);
            job.company = strip((html.match(/topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/) || [])[1]);
            job.loc = strip((html.match(/topcard__flavor--bullet[^>]*>([\s\S]*?)<\/span>/) || [])[1]);
          }
        }
      } catch {}
    }
    const { title, company, loc } = job;
    const dup = `lij:${company}|${title}`.toLowerCase();
    const url = `https://www.linkedin.com/jobs/view/${id}/`;
    if (!desc) {                                               // remote/country rules can't be checked yet: try again later, don't alert blind
      if (!limited) job.tries++;
      if (job.tries < 4 && Date.now() - job.at < 36 * 3600000) pending.jobs.push(job);
      else log(`skipped (description never opened): ${title || id} | ${company} | ${loc} | ${url}`);
      return;
    }
    if (job.mail) {                                            // the search filters were not applied to alert jobs yet
      if (seen.has(dup)) return;
      if (!title || LI_NOISE.test(title) || NON_LATIN.test(title) || LI_NOISE.test(loc) || isRed(title) || OTHER_LANG.test(title) || !(LI_SKILL.test(title) || LI_SKILL.test(desc.slice(0, 800)))) {
        log(`skipped (alert job, not Ali's kind of role): ${title} | ${company} | ${loc} | ${url}`); return;
      }
    }
    const why = judgeJob(desc, loc);
    if (why) { log(`skipped (${why}): ${title} | ${company} | ${loc} | ${url}`); return; }
    seen.add(dup);
    hits.push({ src: 'LinkedIn Jobs', title, url, age: when, replies: null, budget: (title.match(BUDGET) || [''])[0], umer: ENGLISH.test(desc),
      company, loc, gist: desc.slice(0, 300), email: (desc.match(EMAIL) || [''])[0] });
  };
  for (const job of pending.jobs.splice(0)) await checkJob(job);
  for (const q of queries) {
    if (limited) break;
    let html;
    try {
      const r = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(q)}&location=Worldwide&geoId=92000000&f_TPR=r86400&f_WT=2&sortBy=DD&start=0`,
        { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
      if (r.status === 429) { liLast = Date.now() + 2 * 3600000; log('LinkedIn Jobs 429: pausing public job search for 2 hours'); break; }
      if (!r.ok) { log(`feed error LinkedIn (${q}): ${r.status}`); await sleep(5000); continue; }
      html = await r.text();
    } catch (e) { log(`feed error LinkedIn (${q}): ${e.message}`); continue; }
    for (const card of html.split('<li').slice(1)) {
      const id = (card.match(/jobPosting:(\d+)/) || [])[1];
      if (!id) continue;
      const key = `li:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (liFirst) continue;
      const title = strip((card.match(/base-search-card__title[^>]*>([\s\S]*?)<\/h3>/) || [])[1]);
      const company = strip((card.match(/base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/) || [])[1]);
      const loc = strip((card.match(/job-search-card__location[^>]*>([\s\S]*?)<\/span>/) || [])[1]);
      const when = strip((card.match(/<time[^>]*>([\s\S]*?)<\/time>/) || [])[1]) || 'aaj';
      if (/\b(day|days|week|weeks|month)\b/i.test(when) && !/^1 day/i.test(when)) continue;   // older than ~24 h
      if (!LI_SKILL.test(title) || LI_NOISE.test(title) || NON_LATIN.test(title) || LI_NOISE.test(loc)) continue;
      if (isRed(title) || OTHER_LANG.test(title)) continue;
      await checkJob({ id, title, company, loc, when, tries: 0, at: Date.now() });
    }
    await sleep(4000);
  }
  return hits;
}

// ---------- social posts (need a one-time login: node job_watcher.js li-login / fb-login) ----------
const loginWarned = {};
async function warnLogin(site) {
  const d = new Date().toDateString();
  if (loginWarned[site] === d) return;
  loginWarned[site] = d;
  log(`${site} LOGGED OUT: run "node job_watcher.js ${site === 'LinkedIn' ? 'li-login' : 'fb-login'}"`);
  await ring(`${site} logout ho gaya`, `Job watcher ${site} posts nahi dekh pa raha. Laptop par setup_job_watcher.bat chala kar login karein.`);
}
// --- post judging. normPost: bold/fancy letters -> plain. tagWords: "#RemoteWork" -> "Remote Work". Hiring/skill words must be in the text itself, not only in hashtags.
// 24 Dec 2026: Facebook hides the post time as letters joined by U+034F ("o͏ r͏ p͏ t͏ ..."); it changes on each visit, so the same post was sent 3 times
const normPost = (t) => t.replace(/(?:\S\u034f\s?){4,}/g, ' ').normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const tagWords = (t) => t.replace(/#([\p{L}\p{N}_]+)/gu, (m, w) => ` ${w.replace(/([a-z])([A-Z])/g, '$1 $2')} `);
const noTags = (t) => t.replace(/#[\p{L}\p{N}_]+/gu, ' ');
const P_HIRE = /\b(we'?re|we are|i'?m|i am|now|is|are|currently|urgently|actively)\s+(now |currently |actively |urgently )?hiring\b|\bhiring\s*[:|!\-\u2013]|^\W*(urgent(ly)? )?hiring\b|\bhiring (an?|for|remote|freelance|experienced|n8n|ai|ghl|gohighlevel|automation)\b|looking (for|to hire|to connect with) (an? |someone|some |skilled|experienced|freelance|developer|expert|n8n|ai |ghl|gohighlevel|automation|people who|talented|\d)|\b(?<!(not|n't|never|no longer) )need(ed)? (an? |someone|n8n|ghl|gohighlevel|ai |automation)|\b(developer|specialist|expert|engineer|freelancer|builder)s? (needed|wanted|required)|seeking (an? |experienced|ai |n8n|help)|job (opening|alert)|open (role|position)|vacanc(y|ies)|(send|share|email|drop|submit) (us |me )?(your )?(updated |latest )?(cv|resume)\b|talent pool|paid (project|opportunity|gig)|(^|\n)\W*(position|job title|designation|open role)\s*:|\blocation\s*:\s*(fully |100% )?remote\b|\b(developer|engineer|expert|specialist)s?\b[^.!?]{0,40} (is|are) (required|needed)\b/i;
const P_NOT_HIRE = /hiring shouldn'?t|hiring [\w ]{3,30} or hiring\b|\bclient posts a job\b|if you'?re hiring|before (you )?hir(e|ing)|when hiring|stop hiring|instead of hiring|don'?t hire|without hiring|\bneed (an?|someone|help)[^.,?!]{0,80}\?/i;
const P_SKILL = new RegExp(LI_SKILL.source + '|\\bai (&|and|\\/) ?ml (developer|engineer)|\\b(gen(erative)? ?)?ai (developer|engineer|expert|specialist|builder)|conversational ai|artificial intelligence (developer|engineer|expert|specialist)|\\bai (systems?|automations?|workflows?)\\b|\\bai, automation\\b|voice automation|ai[- ]powered (workflow|system)|\\bai (sales |outreach |calling |voice |support )?(bots?|callers?)\\b|\\b(outreach|cold calling|calling|appointment booking) (systems?|automation|bots?)\\b', 'i');   // 22 Dec 2026: "AI sales bots and outreach systems" was missed
const P_PROMO = /\bi'?ll build (it|your|you)|\bdo you need (an? |your )[^?]{0,80}\?|portfolio: ?\S+\.\w+|open to collaborations?|\bi help (businesses|companies|agencies|brands|clients|founders)|looking to connect with (digital |marketing )?(agencies|founders|business owners|clients)|\banyone needs?\b|free (audit|demo|consultation)|book a (free )?(call|demo|audit)|comment ["'](?!email sent|applied|done|interested)[\w ]+["']|i'?m (?!(currently |actively |now |also |still )?(looking|seeking|searching|hiring|trying|in need|after)\b)(an? )?([\w&-]+ ){0,4}(specialist|developer|engineer|freelancer|expert) (with|who|helping|offering|available)/i;
const P_NOISE = /(marketing|digital|project) (project )?manager|(client|customer) success|senior (ml|machine learning|data)|ai[- ]powered website developer|website development project|computer vision|\btrainers?\b|\bteacher|finance operations/i;
const P_ROLE = /(marketing|growth|seo|content) (operations|ops|lead|strategist|director)\b|\bseo (specialist|expert|manager|executive)\b/i;   // tested on the role words only: marketing jobs that just mention n8n/GHL
// "We're hiring freelancers ... Opportunities in: WhatsApp Automation ...": the skill stands in a list further down.
const P_LIST = new RegExp(`\\b(opportunities|roles|positions|openings)( available)?( in)?\\s*:[^.!?]{0,60}(${LI_SKILL.source})`, 'i');
const P_SENIOR = /(automation|n8n|gohighlevel|ghl|ai agents?) (specialist|engineer|developer|expert)\s*[-\u2013\u2014:|(]+\s*\d\+? ?(-\s?\d )?(years|yrs)/i;
// Messenger windows open on the Facebook page are Ali's private chats: never judged, never stored.
const P_CHAT = /\bEnter, Message sent\b|^\W*you (sent|replied to)\b/i;
const P_VISA = /\b(H-?1B|W-?2|C2C|OPT|EAD|USC)\b/;             // US visa words, capitals only
const P_PROJECT = /phase (1|one)\b|project (overview|scope|details|based)|paid (project|gig|opportunity)|one[- ]time|fixed[- ](price|budget)|hourly rate|(multiple|several) ongoing projects|freelanc|\b(build|create|develop|set ?up) (a|an|me|my|our|phase)\b|milestone|send (me )?(a |your )?quote|for my (business|company|store|shop|clinic|agency)/i;
const P_OFFICE = /on-?site|in[- ]?office|hybrid|relocat|full[- ]?time|salary|\blpa\b|\blocation\s*[:\-]|walk[- ]?in|job type/i;
// Country limits written without "only": "Fully remote UK", "candidates located in Mexico".
const P_LAND2 = new RegExp(`\\bremote\\s+(in |within |across )?(the )?${LANDS}\\b(?!\\s*(eastern|central|pacific|est|time|hours|business|shift|clients?|compan|agency|based client))|\\bremote\\b[^.]{0,25}[|\\u2013-]\\s*(usa|uk|us)\\b|united states (or|and) (the )?united kingdom|(candidates?|applicants?)[^.]{0,30}\\b(located|based|residing|living) in\\b`, 'i');
// Posts that talk about hiring but are not a job: tutorials, certificates, staffing firms, networking, job seekers.
const P_CONTENT = /\bi'?ve been freelancing (as|for|since)\b|\bi built an? [^.!?]{3,80}\.? here'?s what it does|\b(a|one|this) [\w ]{0,20}(listing|company|startup|post) (is|was) (hiring|looking)|here(?:'?s| is) how\b|cheat ?sheet|save this post|follow (me )?for more|interview questions|key points:|successfully (completed|earned)|officially earned|bench resources|staffing (partner|solutions)|recruitment partner|expanding my (circle|network)|i'?d like to meet you|my (friend|brother|sister)\b[^.]{0,80}(looking|pursuing)|actively (looking|searching) for (an? )?(internship|job|full|new|opportunit|role)|aspiring (ai|automation|developer)|honest feedback|beta testers?\b/i;
const P_CITY = /\blocation\s*[:\-]\s*(?!remote|anywhere|worldwide|wfh|work from)|work location|sector \d/i;
const AUDIT_FILE = path.join(DIR, 'leads', 'post_audit.jsonl');   // every AI-automation post that was read, with the decision: the review learns from it
function audit(why, text, where) {
  if (!where || process.argv[2] === 'dry') return;
  try {
    fs.appendFileSync(AUDIT_FILE, JSON.stringify({ t: new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi' }), why, where, text: text.slice(0, 450) }) + '\n');
    if (fs.statSync(AUDIT_FILE).size > 3e6) { const l = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n'); fs.writeFileSync(AUDIT_FILE, l.slice(-2500).join('\n') + '\n'); }
  } catch {}
}
// Returns null (not for Ali) or the alert. tier: remote = sure, project = freelance work, check = hiring but remote not written (quiet, no ring).
const SENT_TEXT = new Map();
// 22 Dec 2026: people asking for help with their automation are possible clients too (Ali wants them)
const P_HELP = /\b(can|could) (any ?one|someone|somebody|anybody) (please )?(help|fix|build|set ?up)\b|\bneed (some )?(urgent |paid )?help (with|setting|building|fixing|on)\b|\blooking for (some )?(paid )?help (with|on|setting)\b|\bwho can (help|fix|build)\b|\bwilling to pay\b|\bwill pay\b/i;
function judgePost(raw, where = '') {
  const full = normPost(raw), body = noTags(full).replace(/\b(engineer|developer|expert|specialist|freelancer)( or |\s?\/\s?)interns?\b/gi, '$1'), head = body.slice(0, 250);
  if (P_CHAT.test(full)) return null;
  const no = (why) => { if (P_SKILL.test(body) && (P_HIRE.test(body) || /hiring|freelanc|project/i.test(full))) audit(why, full, where); return null; };
  const skip = (why) => { if (where) log(`skipped (${why}): ${full.slice(0, 120)} | ${where}`); return no(why); };
  const bot = full.match(/^#?hiring (.{3,100}?) Apply here/i);       // job-board bots: the title alone decides
  if (bot && (!P_SKILL.test(bot[1]) || LI_NOISE.test(bot[1]))) return no('bot title');
  if (!P_SKILL.test(body)) return null;
  const help = !P_HIRE.test(body) && P_HELP.test(body.slice(0, 500));
  if (!P_HIRE.test(body) && !help) return no('no hiring words');
  if (P_NOT_HIRE.test(body.slice(0, 400))) return no('talks about hiring');
  if (P_CONTENT.test(body)) return no('content, not a job');
  const near = [...body.matchAll(new RegExp(P_HIRE.source, 'gi'))].some((m) => P_SKILL.test(body.slice(Math.max(0, m.index - 60), m.index + 160))) || (P_HIRE.test(body.slice(0, 200)) && P_LIST.test(body));
  if (!near && !help) return no('skill far from role');
  if (/#?open ?to ?work|currently open to|i'?m (officially |actively )?looking for my/i.test(full)) return no('job seeker');
  // 21 Dec 2026: people asking for a job ("I am looking for a respectable desk job", "if there is job opportunity")
  if (/\blooking for (an? )?([\w&\/-]+ ){0,4}(job|employment)\b(?! (post|opening|offer|description|board))|\bif there is (an? |any )?job opportunit/i.test(body.slice(0, 400))) return no('job seeker');
  // 21 Dec 2026: adverts that open with a question ("Looking for a reliable GHL specialist for your business?") or recommend someone
  if (/^\W*(ai content\W*)?(are you )?looking for (an? )?(?![^.?!]{0,100}\b(role|job|position|opportunit\w*|gig|work)\b)[^.?!]{3,100}\?|\bi'?ve had the pleasure of working with|\bget professional [\w ]{0,30}(support|help|services?)\b/i.test(body.slice(0, 400))) return no('self-promotion');
  if (SELF_PROMO.test(body.slice(0, 300)) || P_PROMO.test(body)) return no('self-promotion');
  if (isRed(body)) return no('red flag');
  if (OTHER_LANG.test(body)) return no('other language');
  // "AI cold caller" is a voice agent to build, and an intern role beside an experienced automation role is no reason to drop the post
  const noiseBody = body.replace(/\b(ai|automated)[- ](powered )?(cold callers?|appointment setters?)\b/gi, ' ').replace(P_SENIOR.test(body) ? /\binterns?(hip)?s?\b/gi : /$^/, ' ');
  if (POST_NOISE.test(noiseBody)) return no('noise (intern, sales, unpaid...)');
  const role = (body.match(/(?:hiring|looking for)[^.!?|]{0,60}/i) || [''])[0];
  if (LI_NOISE.test(role) || P_ROLE.test(role) || P_NOISE.test(head)) return no('other role');      // the role itself is not Ali's kind of work
  if (POST_RESTRICT.test(body) || POST_RESTRICT.test(where.split(' | ')[0]) || P_LAND2.test(body) || JOB_RESTRICT.test(body) || P_VISA.test(full)) return skip('country restricted');
  const out = { gist: full.slice(0, 450), budget: (body.match(BUDGET) || [''])[0], email: (full.match(EMAIL) || [''])[0].replace(/\.$/, ''), umer: ENGLISH.test(body), loc: 'Remote', tier: 'remote' };
  const dupKey = body.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200);   // the same post shared in several groups: alert only once in 3 days
  if (where && dupKey.length > 60) { const t0 = SENT_TEXT.get(dupKey); if (t0 && Date.now() - t0 < 72 * 3600000) return no('same text already sent'); }
  const ok = (x) => { if (where && dupKey.length > 60) SENT_TEXT.set(dupKey, Date.now()); audit(`SENT ${x.tier}`, full, where); return x; };
  if (help && !ONSITE.test(body)) return ok({ ...out, tier: 'check', loc: 'Madad maang rahe hain: shayad client ban jaye' });
  if (JOB_REMOTE.test(body) || (JOB_REMOTE.test(tagWords(full)) && !ONSITE.test(body))) return ok(out);
  if (P_PROJECT.test(body) && !P_OFFICE.test(body)) return ok({ ...out, tier: 'project', loc: 'Project: remote likha nahi, pehle pooch lein' });
  if (ONSITE.test(body) || /work from office|in[- ]?office/i.test(body)) return skip('on-site');
  if (P_CITY.test(body)) return skip('office city, remote not stated');
  if (P_HIRE.test(head) && P_SKILL.test(head)) return ok({ ...out, tier: 'check', loc: 'Check karein: remote likha nahi' });
  return skip('remote not stated');
}
async function withProfile(dir, fn) {
  const c = await chromium.launchPersistentContext(dir, { headless: true, viewport: { width: 1280, height: 1000 }, userAgent: UA, locale: 'en-US' });   // the security-check and login texts are recognised in English
  try { return await fn(c.pages()[0] || await c.newPage()); } finally { try { await c.close(); } catch {} }
}
async function scroll(p, times) { for (let i = 0; i < times; i++) { await p.mouse.wheel(0, 2200); await p.waitForTimeout(1500 + Math.random() * 1000); } }

let liQ = 0;
let fbIdx = 0;
const FB_RECENT = 'eyJyZWNlbnRfcG9zdHM6MCI6IntcIm5hbWVcIjpcInJlY2VudF9wb3N0c1wiLFwiYXJnc1wiOlwiXCJ9In0%3D';
// ---------- smart social reader: Ali's own feeds + searches, one page per ~minute, alternating platforms ----------
function LI_EXTRACT() {
  const out = {};
  const boxes = [...document.querySelectorAll('[data-urn*="urn:li:activity:"],[data-id*="urn:li:activity:"]')];
  document.querySelectorAll('a[href*="urn:li:activity:"],a[href*="/feed/update/"]').forEach((a) => boxes.push(a.closest('li, article, div.feed-shared-update-v2') || a));
  for (const el of boxes) {
    const raw = (el.getAttribute('data-urn') || el.getAttribute('data-id') || el.getAttribute('href') || '');
    const m = raw.match(/urn:li:activity:(\d+)/) || (el.innerHTML || '').match(/urn:li:activity:(\d+)/);
    if (!m || out[m[1]]) continue;
    const author = (el.querySelector('.update-components-actor__title, .update-components-actor__name, [class*="actor__title"]') || {}).innerText || '';
    const when = (el.querySelector('.update-components-actor__sub-description, [class*="sub-description"]') || {}).innerText || '';
    out[m[1]] = { id: m[1], text: (el.innerText || '').slice(0, 4000), author: author.split('\n')[0].trim(), when: when.split('•')[0].trim(), link: `https://www.linkedin.com/feed/update/urn:li:activity:${m[1]}/` };
  }
  // New layout (Dec 2026): no urn in the page; the post id is base64 protobuf inside "<id>-replaceableCommentTools..."
  for (const el of document.querySelectorAll('[role="listitem"][componentkey^="update-card-focus"]')) {
    const box = el.querySelector('[id*="-replaceableCommentTools"]');
    const raw = box ? box.id.split('-replaceableCommentTools')[0] : '';
    let id = '', kind = 'activity', ageH = 0;
    try {
      const b = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
      let v = 0n;
      for (let i = 3; i < b.length; i++) v |= BigInt(b.charCodeAt(i) & 127) << BigInt(7 * (i - 3));
      v >>= 1n;                                                // zigzag
      if (b.charCodeAt(0) === 18) kind = 'ugcPost';
      id = String(v); ageH = (Date.now() - Number(v >> 22n)) / 3600000;
    } catch {}
    if (!/^\d{18,20}$/.test(id) || out[id] || ageH > 24) continue;
    const text = (el.innerText || '').replace(/^\s*Feed post\s*/, '');
    if (/\bPromoted\b/.test(text.slice(0, 300))) continue;
    const msg = el.querySelector('[data-testid="expandable-text-box"]');
    out[id] = { id, text: ((msg && msg.innerText) || text).slice(0, 5000), author: (((el.querySelector('[aria-label^="Open control menu for post by"]') || { getAttribute: () => '' }).getAttribute('aria-label') || '').replace('Open control menu for post by', '').trim() || text.split('\n')[0].split(' • ')[0].trim()).slice(0, 60), when: ageH < 1 ? `${Math.max(1, Math.round(ageH * 60))} min` : `${ageH.toFixed(1)} ghante`,
      link: `https://www.linkedin.com/feed/update/urn:li:${kind}:${id}/` };
  }
  return Object.values(out);
}
async function FB_EXPAND() {                                  // long posts are cut at "See more": open them so the whole text is read
  const b = [...document.querySelectorAll('div[aria-posinset] [role="button"], div[role="article"] [role="button"]')].filter((x) => /^see more$/i.test((x.innerText || '').trim())).slice(0, 10);
  for (const x of b) { x.click(); await new Promise((r) => setTimeout(r, 300 + Math.random() * 300)); }
}
function FB_EXTRACT() {
  const clean = (t) => (t || '').replace(/(Facebook\s*)+/g, ' ').replace(/\s+/g, ' ').trim();
  const els = [...document.querySelectorAll('div[aria-posinset], div[role="article"]')].filter((a) => !a.parentElement.closest('div[aria-posinset], div[role="article"]'));
  return els.map((a) => {
    const hrefs = [...a.querySelectorAll('a[href]')].map((x) => x.href);
    const post = (hrefs.find((h) => /\/posts\/|\/permalink\/|story_fbid|multi_permalinks/.test(h)) || '').split('?')[0];
    const group = (hrefs.find((h) => /\/groups\/[^/]+\/?(\?|$)/.test(h)) || '').split('?')[0];
    const all = clean(a.innerText), i = all.indexOf(' · ');
    const msg = a.querySelector('[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"]');
    const text = msg ? clean(msg.innerText) : (i > -1 && i < 200 ? all.slice(i + 3) : all);   // without group name, author and comments
    const author = all.split(' · ')[0].slice(0, 80);
    return { id: post || `${author}|${text.slice(0, 90)}`, text: text.slice(0, 5000), author, when: '', link: post || group };
  }).filter((x) => x.text.length > 40 && !/\bEnter, Message sent\b|^\W*you (sent|replied to)\b/i.test(`${x.text}`) && !/\bEnter, Message sent\b|^\W*you (sent|replied to)\b/i.test(x.author));   // not Ali's open Messenger chats
}
const liSearchUrl = () => `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(LI_POST_QUERIES[liQ++ % LI_POST_QUERIES.length])}&datePosted=%22past-24h%22&sortBy=%22date_posted%22`;
const fbRotateUrl = () => {
  let groups = []; try { groups = JSON.parse(fs.readFileSync(FB_GROUPS_FILE, 'utf8')); } catch {}
  const all = [...groups.map((g) => `${g.url.replace(/\/$/, '')}/?sorting_setting=CHRONOLOGICAL`), ...FB_SEARCHES.map((q) => `https://www.facebook.com/search/posts/?q=${encodeURIComponent(q)}&filters=${FB_RECENT}`)];
  return all[fbIdx++ % all.length];
};
// A site that asked for a security check or logged us out stays off, also after a restart, until Ali has logged in again himself.
const STOP_FILE = path.join(DIR, 'leads', 'social_stop.json');
const stopped = () => { try { return JSON.parse(fs.readFileSync(STOP_FILE, 'utf8')); } catch { return {}; } };
async function stopSite(pf, why) {
  const s = stopped(); if (s[pf]) return;
  s[pf] = `${new Date().toISOString()} ${why}`; fs.writeFileSync(STOP_FILE, JSON.stringify(s));
  const site = pf === 'li' ? 'LinkedIn' : 'Facebook';
  log(`${site} STOPPED on this computer: ${why}`);
  try { await sendSelf(`🛑 ${site} ki scanning server par rok di gayi hai (${why}). Account safe rakhne ke liye yeh khud dobara shuru nahi hogi. Apne phone ya browser mein ${site} khol kar dekh lein, phir Claude ko batayein.`); } catch (e) { log(`stop message failed: ${e.message.split('\n')[0]}`); }
}
const SOCIAL_SOURCES = [
  { pf: 'li', name: 'LinkedIn hiring search', url: liSearchUrl },
  { pf: 'fb', name: 'Facebook groups feed', url: () => 'https://www.facebook.com/groups/feed/' },
  { pf: 'li', name: 'LinkedIn feed', url: () => 'https://www.linkedin.com/feed/?sortBy=RECENT' },
  { pf: 'fb', name: 'Facebook groups/search', url: fbRotateUrl },
  { pf: 'li', name: 'LinkedIn feed', url: () => 'https://www.linkedin.com/feed/?sortBy=RECENT' },   // 22 Dec 2026: was a 3rd hiring search. 3 searches per 8 visits (~140 a day) made LinkedIn pause search on the account
  { pf: 'fb', name: 'Facebook groups/search', url: fbRotateUrl },   // 22 Dec 2026: was a 2nd groups-feed visit; searches find more (same number of visits)
  { pf: 'li', name: 'LinkedIn hiring search', url: liSearchUrl },
  { pf: 'fb', name: 'Facebook feed (recent)', url: () => 'https://www.facebook.com/?sk=h_chr' },
];
let socialIdx = 0, socialNext = 0;
const postsRead = { li: 0, fb: 0 };                            // since start, saved in watcher_status.json: 0 for hours = reader broken
const paused = { li: 0, fb: 0 };
// Self-check without Claude: 8 page visits in a row (about 35 min) with no post read = the reader is broken. Tells Ali once a day per site.
const health = { li: { fails: 0, told: '' }, fb: { fails: 0, told: '' } };
async function selfCheck() {
  for (const [pf, site] of [['li', 'LinkedIn'], ['fb', 'Facebook']]) {
    const h = health[pf], d = new Date().toDateString();
    if (h.fails < 8 || h.told === d || paused[pf] > Date.now()) continue;
    h.told = d;
    log(`SELF-CHECK: ${site} reader broken, ${h.fails} visits in a row without a post`);
    await ring(`Job watcher: ${site} nahi parh pa raha`, `${site} se lagataar ${h.fails} dafa koi post nahi mili. Claude ko batayein: "job watcher ka ${site} reader theek karo".`);
  }
}
const LOGIN_WALL = /new to linkedin\? join now|sign in with email|log in to facebook|create new account/i;
const emptyLogged = {};
// 22 Dec 2026: LinkedIn can pause only the search for an account ("unusual search traffic"). Feed still works, so stop only the searches
// for 24 hours (saved in a file so a restart does not search again) and tell Ali once.
const LI_SEARCH_PAUSED = /unusual search traffic|search activity on your account has been paused/i;
const SEARCH_PAUSE_FILE = path.join(DIR, 'leads', 'li_search_pause.json');
const searchPausedUntil = () => { try { return JSON.parse(fs.readFileSync(SEARCH_PAUSE_FILE, 'utf8')).until || 0; } catch { return 0; } };
// 22 Dec 2026: right after the search pause the feed also showed "Something went wrong. We're having issues loading this page".
// Then LinkedIn is limiting the account: stop ALL LinkedIn visits for 12 hours (saved in a file) so it can cool down.
const LI_LIMITED = /something went wrong[\s\S]{0,40}having issues loading this page/i;
const LI_REST_FILE = path.join(DIR, 'leads', 'li_rest.json');
const liRestUntil = () => { try { return JSON.parse(fs.readFileSync(LI_REST_FILE, 'utf8')).until || 0; } catch { return 0; } };
const BLOCK_TEXT = /unusual activity|security check|temporarily (blocked|restricted)|you'?re temporarily|verify (it'?s|you are) (you|human)|we limit how often|suspicious activity|confirm (it'?s|that it'?s) you|let'?s do a quick security check/i;
async function scanSocial(seen) {
  if (Date.now() < socialNext) return [];
  socialNext = Date.now() + (process.platform === 'win32' ? 70000 + Math.random() * 40000 : 180000 + Math.random() * 60000);   // server: 3 to 4 min between visits, so fewer page visits than on the laptop
     // 70-110 s between visits, sites alternating: about one visit per site every 3 min. Do not go faster: it risks Ali's accounts
  for (let k = 0; k < SOCIAL_SOURCES.length; k++) {
    const src = SOCIAL_SOURCES[socialIdx++ % SOCIAL_SOURCES.length];
    const prof = src.pf === 'li' ? LI_PROFILE : FB_PROFILE;
    if (paused[src.pf] > Date.now() || !fs.existsSync(prof) || stopped()[src.pf]) continue;
    if (src.url === liSearchUrl && searchPausedUntil() > Date.now()) continue;
    if (src.pf === 'li' && liRestUntil() > Date.now()) continue;
    return await visitSocial(src, prof, seen);
  }
  return [];
}
// Facebook hides post dates and shows old posts again after a new comment. Post numbers only grow inside a group (about 0.07% a day),
// so a post more than 0.4% behind the newest one seen in that group is roughly 5+ days old.
function fbOld(link, seen) {
  const re = /groups\/([^/]+)\/posts\/(\d{14,})/, m = re.exec(link || '');
  if (!m) return false;
  let max = 0;
  for (const k of seen) { const x = k.startsWith('fb:') && re.exec(k); if (x && x[1] === m[1]) max = Math.max(max, Number(x[2])); }
  return max > 0 && (max - Number(m[2])) / max > 0.004;
}
// The real date of a Facebook post is in the data of its own page. Opened only for posts that passed the filter.
async function fbDate(p, link) {
  try {
    await p.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.waitForTimeout(2500);
    const id = (link.match(/posts\/(\d+)/) || [])[1];
    return await p.evaluate((id) => {
      const h = [...document.scripts].map((x) => x.textContent).join('\n');
      const t = [...h.matchAll(/"creation_time":(\d{10})/g)].filter((m) => !id || h.slice(Math.max(0, m.index - 3000), m.index + 3000).includes(id)).map((m) => Number(m[1]));
      return t.length ? Math.min(...t) * 1000 : 0;
    }, id);
  } catch { return 0; }
}
async function visitSocial(src, prof, seen) {
  const pre = src.pf === 'li' ? 'lip:' : 'fb:';
  const site = src.pf === 'li' ? 'LinkedIn' : 'Facebook';
  const first = ![...seen].some((k) => k.startsWith(pre));
  const hits = [];
  try {
    await withProfile(prof, async (p) => {
      await p.goto(src.url(), { waitUntil: 'domcontentloaded', timeout: 45000 });
      const url = p.url();
      const server = process.platform !== 'win32';
      if (/\/login|authwall|signup/.test(url)) { if (server) await stopSite(src.pf, 'logout'); else await warnLogin(site); return; }
      await p.waitForTimeout(3500 + Math.random() * 2000);
      let body = (await p.locator('body').innerText().catch(() => '')).slice(0, 4000);
      if (src.url === liSearchUrl && LI_SEARCH_PAUSED.test(body)) {
        const until = Date.now() + 24 * 3600000;
        fs.writeFileSync(SEARCH_PAUSE_FILE, JSON.stringify({ until, seen: new Date().toISOString() }));
        log('LinkedIn SEARCH PAUSED by LinkedIn (unusual search traffic): no LinkedIn searches for 24 hours, feed goes on');
        await ring('LinkedIn ne search rok di', 'LinkedIn ne account par search kuch der ke liye rok di hai (unusual search traffic). Watcher 24 ghante search nahi karega, sirf feed parhega. Account safe hai.');
        try { await sendSelf('⚠️ LinkedIn ne aapke account par *search* kuch der ke liye rok di hai ("unusual search traffic"). Watcher ab 24 ghante LinkedIn search nahi karega, sirf feed parhega. Login aur account theek hain.'); } catch {}
        return;
      }
      if (src.pf === 'li' && LI_LIMITED.test(body)) {         // 22 Dec 2026: often only a slow load. Try once more (like a person pressing "Try again") before resting
        await p.waitForTimeout(10000 + Math.random() * 5000);
        await p.getByRole('button', { name: /try again/i }).first().click({ timeout: 5000 }).catch(() => p.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {}));
        await p.waitForTimeout(6000 + Math.random() * 3000);
        body = (await p.locator('body').innerText().catch(() => '')).slice(0, 4000);
      }
      if (src.pf === 'li' && LI_LIMITED.test(body)) {
        fs.writeFileSync(LI_REST_FILE, JSON.stringify({ until: Date.now() + 12 * 3600000, seen: new Date().toISOString() }));
        log('LinkedIn page would not load ("Something went wrong", also after Try again): no LinkedIn visits for 12 hours so the account can cool down');
        { try { await sendSelf('⚠️ LinkedIn pages load nahi ho rahe ("Something went wrong"). Account ko aaram dene ke liye watcher 12 ghante LinkedIn nahi kholega, phir khud shuru karega.'); } catch {} }
        return;
      }
      // 24 Dec 2026: a post in the feed that said e.g. "suspicious activity" stopped LinkedIn on the server for 14 hours although the login was fine.
      // Words in the page text only count when the page is not a normal logged-in page (a real check page has no feed menu).
      const normalPage = src.pf === 'li' ? /\bMessaging\b[\s\S]{0,80}\bNotifications\b/.test(body) : /\b(Marketplace|Groups|Notifications|Menu)\b[\s\S]{0,600}\b(Marketplace|Groups|Notifications|Menu)\b/.test(body) && body.length > 1500;
      if (/checkpoint|challenge|captcha/.test(url) || (BLOCK_TEXT.test(body) && !normalPage)) {
        if (server) { await stopSite(src.pf, 'security check'); return; }
        paused[src.pf] = Date.now() + 6 * 3600000;
        log(`${site} SECURITY CHECK seen: pausing ${site} for 6 hours to keep the account safe`);
        await ring(`${site} ne security check maanga`, `Account safe rakhne ke liye watcher ne ${site} ki checking 6 ghante ke liye rok di hai. Browser mein ${site} khol kar check kar lein.`);
        return;
      }
      if (LOGIN_WALL.test(body)) { if (server) await stopSite(src.pf, 'logout'); else await warnLogin(site); return; }
      const got = new Map();                                   // both sites drop cards while scrolling, so read after every scroll
      await p.mouse.move(600, 500);
      const rounds = src.pf === 'li' ? 7 : 4;                  // LinkedIn has the most posts: read deeper, without more visits
      for (let i = 0; i < rounds; i++) {
        if (src.pf === 'fb') await p.evaluate(FB_EXPAND).catch(() => {});
        for (const po of await p.evaluate(src.pf === 'li' ? LI_EXTRACT : FB_EXTRACT)) if (!got.has(po.id)) got.set(po.id, po);
        if (i < rounds - 1) await scroll(p, 1);
      }
      const posts = [...got.values()];
      postsRead[src.pf] += posts.length;
      if (posts.length) health[src.pf].fails = 0; else health[src.pf].fails++;
      if (!posts.length && emptyLogged[src.name] !== new Date().toDateString()) {      // once a day per source
        emptyLogged[src.name] = new Date().toDateString();
        log(`${src.name}: 0 posts read at ${p.url().split('?')[0]} (page layout changed or not logged in?)`);
        try {                                                  // local snapshot so the daily review can see why it was empty
          const base = path.join(DIR, 'leads', `empty_${src.pf}_${src.name.replace(/\W+/g, '_')}`);
          fs.writeFileSync(`${base}.html`, await p.content());
          await p.screenshot({ path: `${base}.png` });
        } catch {}
      }
      for (const po of posts) {
        const key = pre + po.id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (first) continue;
        if (src.pf === 'fb' && fbOld(po.link, seen)) { audit('old Facebook post', normPost(po.text), `${po.author} | ${po.link}`); continue; }
        const j = judgePost(po.text, `${po.author} | ${po.link || src.name}`);
        if (!j) continue;
        const same = 'txt:' + normPost(po.text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);   // the same post seen again under another link
        if (seen.has(same)) { audit('same text already sent', normPost(po.text), `${po.author} | ${po.link}`); continue; }
        if (src.pf === 'fb') {                                 // Facebook brings old posts back after a comment: check the real date
          const at = /\/posts\/\d+/.test(po.link) ? await fbDate(p, po.link) : 0;
          if (at && Date.now() - at > 24 * 3600000) { audit(`old Facebook post (${new Date(at).toISOString().slice(0, 10)})`, normPost(po.text), `${po.author} | ${po.link}`); continue; }
          po.when = at ? ago(at) : 'tareekh maloom nahi, purani ho sakti hai';
          if (!at) j.tier = 'check';
        }
        seen.add(same);
        hits.push({ src: src.name, title: po.author ? `Hiring post by ${po.author}` : 'Hiring post', url: po.link || src.url(),
          age: po.when || 'abhi', replies: null, budget: j.budget, umer: j.umer, company: '', loc: j.loc, tier: j.tier, gist: j.gist, email: j.email });
      }
    });
  } catch (e) { log(`${src.name} error: ${e.message.split('\n')[0]}`); }
  return hits;
}

// ---------- job boards with official public APIs (no login, no block risk). Himalayas caches about 1 h, so once an hour is enough.
const BOARD_QUERIES = ['n8n', 'gohighlevel', 'ai automation', 'voice ai agent', 'zapier'];
let boardLast = 0, remotiveLast = 0;
async function scanBoards(seen) {
  if (Date.now() - boardLast < 3600000) return [];
  boardLast = Date.now();
  const jobs = [];
  for (const q of BOARD_QUERIES) {
    try {
      for (const j of (await getJSON(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&sort=recent`)).jobs || [])
        jobs.push({ src: 'Himalayas', id: j.guid || j.applicationLink, title: j.title, company: j.companyName, url: j.applicationLink, at: j.pubDate * 1000, desc: strip(j.description || j.excerpt), open: !(j.locationRestrictions || []).length || j.locationRestrictions.includes('Pakistan') });
    } catch (e) { log(`feed error Himalayas (${q}): ${e.message}`); }
    await sleep(2000);
  }
  try {
    for (const j of (await getJSON('https://remoteok.com/api')).slice(1))
      jobs.push({ src: 'Remote OK', id: j.id, title: j.position, company: j.company, url: j.url, at: new Date(j.date).getTime(), desc: strip(j.description), open: !j.location || /worldwide|anywhere|^remote$|pakistan/i.test(j.location) });
  } catch (e) { log(`feed error Remote OK: ${e.message}`); }
  // 24 Dec 2026: two more free public job APIs. Jobicy hourly; Remotive asks for max 4 calls a day (its jobs come 24 h late).
  for (const tag of ['n8n', 'automation', 'zapier', 'ai-agent']) {
    try {
      for (const j of (await getJSON(`https://jobicy.com/api/v2/remote-jobs?count=50&tag=${tag}`)).jobs || [])
        jobs.push({ src: 'Jobicy', id: j.id, title: j.jobTitle, company: j.companyName, url: j.url, at: new Date(j.pubDate).getTime(), desc: strip(j.jobDescription || j.jobExcerpt), open: !j.jobGeo || /anywhere|worldwide|pakistan|asia|apac|emea/i.test(j.jobGeo) });
    } catch (e) { log(`feed error Jobicy (${tag}): ${e.message}`); }
    await sleep(2000);
  }
  if (Date.now() - remotiveLast > 6 * 3600000) {
    remotiveLast = Date.now();
    try {
      for (const j of (await getJSON('https://remotive.com/api/remote-jobs?search=automation&limit=100')).jobs || [])
        jobs.push({ src: 'Remotive', id: j.id, title: j.title, company: j.company_name, url: j.url, at: new Date(j.publication_date + 'Z').getTime(), desc: strip(j.description), open: !j.candidate_required_location || /worldwide|anywhere|pakistan|asia|apac|emea/i.test(j.candidate_required_location) });
    } catch (e) { log(`feed error Remotive: ${e.message}`); }
  }
  const hits = [];
  for (const j of jobs) {
    const key = `jb:${j.src}:${j.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = strip(j.title);
    if (!j.open || Date.now() - j.at > (j.src === 'Remotive' ? 72 : 48) * 3600000 || !LI_SKILL.test(title) || LI_NOISE.test(title) || NON_LATIN.test(title)) continue;
    const why = judgeJob(j.desc, 'Remote');
    if (why) { log(`skipped (${why}): ${title} | ${j.company} | ${j.url}`); continue; }
    hits.push({ src: j.src, title, url: j.url, age: ago(j.at), replies: null, budget: (j.desc.match(BUDGET) || [''])[0], umer: ENGLISH.test(j.desc), company: j.company, loc: 'Remote', gist: j.desc.slice(0, 300), email: (j.desc.match(EMAIL) || [''])[0] });
  }
  return hits;
}

// ---------- Gmail (server half): LinkedIn job alerts and Facebook group emails go to the Gmail label JobAlerts (out of the inbox, no
// notification) and are read here. No LinkedIn or Facebook login is needed for this. Login data: file .gmail in this folder
// (GMAIL_USER=..., GMAIL_APP_PASSWORD=...), never in GitHub. Needs: npm install imapflow mailparser.
const GMAIL_FILE = path.join(DIR, '.gmail');
const GMAIL_LABEL = 'JobAlerts';
const ACCOUNT_WARN = /restrict|suspend|disabled|locked|unusual activity|suspicious|temporarily (blocked|limited)|violat|community standards|appeal/i;
let gmailLast = 0, gmailWarned = '', gmailNpmAt = 0;
function gmailLogin() {
  const env = process.env || {};
  const v = { GMAIL_USER: env.GMAIL_USER || '', GMAIL_APP_PASSWORD: env.GMAIL_APP_PASSWORD || '' };
  try {
    for (const l of fs.readFileSync(GMAIL_FILE, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*(GMAIL_USER|GMAIL_APP_PASSWORD)\s*=\s*(.+?)\s*$/);
      if (m && !v[m[1]]) v[m[1]] = m[2];
    }
  } catch {}
  return v.GMAIL_USER && v.GMAIL_APP_PASSWORD ? { user: v.GMAIL_USER, pass: v.GMAIL_APP_PASSWORD.replace(/\s+/g, '') } : null;
}
async function accountWarning(site, subject) {
  log(`ACCOUNT WARNING from ${site}: ${subject}`);
  await ring(`${site}: account warning`, subject);
  try { await sendSelf(`⚠️ ${site} se account ke baare mein email aayi hai:\n${subject}\nGmail ke label ${GMAIL_LABEL} mein dekh lein.`); } catch {}
}
function fbMailPost(m) {                                     // Facebook group email -> { text, author, group, link }
  const t = (m.text || '').replace(/\r/g, '');
  const html = m.html || '';
  const hit = t.match(/^\s*(.+?) posted (?:in (.+?)|an update.*)$/m);
  let text = '';
  const body = t.match(/posted in [^\n]+\n[^\n]*\n+([\s\S]*?)(?:\n\s*See more|\n\s*View on Facebook|$)/);
  if (body) text = body[1].trim();
  if (!text) text = (m.subject || '').replace(/^[^:]{1,120}:\s*/, '').replace(/^["\u201c\u200e]+|["\u201d\u200e]+$/g, '');
  const ids = html.match(/groups(?:%2F|\/)(\d+)(?:%2F|\/)(?:permalink|posts)(?:%2F|\/)(\d+)/);
  const gid = (html.match(/groups(?:%2F|\/)(\d+)/) || [])[1];
  const link = ids ? `https://www.facebook.com/groups/${ids[1]}/posts/${ids[2]}/` : gid ? `https://www.facebook.com/groups/${gid}/` : '';
  return { text: text.replace(/\s*(\.\.\.|\u2026)\s*$/, '').trim(), author: hit ? hit[1].trim() : '', group: hit && hit[2] ? hit[2].trim() : '', link, pid: ids ? ids[2] : '' };
}
async function scanGmail(seen) {
  if (Date.now() - gmailLast < 3 * 60000) return [];
  gmailLast = Date.now();
  const auth = gmailLogin();
  if (!auth) return [];
  let ImapFlow, simpleParser;
  try { ({ ImapFlow } = require('imapflow')); ({ simpleParser } = require('mailparser')); }
  catch {                                                    // modules missing: install them once (only in this folder), try again next round
    if (Date.now() - gmailNpmAt > 6 * 3600000) {
      gmailNpmAt = Date.now();
      const npm = fs.existsSync(path.join(path.dirname(process.execPath), 'npm')) ? path.join(path.dirname(process.execPath), 'npm') : 'npm';
      log('Gmail reader: installing imapflow + mailparser (npm, only in this folder)');
      exec(`"${npm}" install --no-audit --no-fund imapflow@2.15.1 mailparser@3.15.6`, { cwd: DIR, timeout: 600000, windowsHide: true, env: { ...process.env, npm_config_cache: path.join(DIR, '.npm') } },
        (err) => log(err ? `Gmail reader: npm install failed: ${String(err.message).split('\n')[0]}` : 'Gmail reader: npm install done'));
    }
    return [];
  }
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth, logger: false });
  client.on('error', () => {});
  const hits = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock(GMAIL_LABEL);
    try {
      const pre = `gm:${client.mailbox.uidValidity}:`;
      const first = ![...seen].some((k) => k.startsWith('gm:'));   // first run: only remember what is already there
      const uids = (await client.search({ since: new Date(Date.now() - 3 * 86400000) }, { uid: true })) || [];
      for (const uid of uids.slice(-80)) {
        if (seen.has(pre + uid)) continue;
        seen.add(pre + uid);
        if (first) continue;
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const m = await simpleParser(msg.source);
        const from = ((m.from && m.from.text) || '').toLowerCase(), subject = m.subject || '';
        const site = /linkedin\.com/.test(from) ? 'LinkedIn' : /facebook|meta/.test(from) ? 'Facebook' : '';
        if (!site) continue;
        if (ACCOUNT_WARN.test(subject) && !/job|hiring|posted/i.test(subject)) { await accountWarning(site, subject); continue; }
        if (site === 'LinkedIn') {                             // job alert email: the jobs are checked like LinkedIn Jobs (description, remote, country)
          const ids = [...new Set([...`${m.html || ''} ${m.text || ''}`.matchAll(/jobs\/view\/(\d{6,})/g)].map((x) => x[1]))];
          for (const id of ids) {
            if (seen.has(`li:${id}`)) continue;
            seen.add(`li:${id}`);
            pending.jobs.push({ id, title: '', company: '', loc: '', when: 'LinkedIn job alert', tries: 0, at: Date.now(), mail: true });
          }
          continue;
        }
        const po = fbMailPost(m);                              // Facebook group email: only the start of the post is in the email
        if (!po.text || (po.pid && seen.has(`fbm:${po.pid}`))) continue;
        if (po.pid) seen.add(`fbm:${po.pid}`);
        const j = judgePost(po.text, `${po.author || po.group} | ${po.link || 'Facebook email'}`);
        if (!j) continue;
        const same = 'txt:' + normPost(po.text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);
        if (seen.has(same)) continue;
        seen.add(same);
        hits.push({ src: `Facebook group${po.group ? ' ' + po.group : ''} (email)`, title: po.author ? `Hiring post by ${po.author}` : 'Hiring post', url: po.link || 'https://www.facebook.com/groups/feed/',
          age: m.date ? ago(m.date) : 'abhi', replies: null, budget: j.budget, umer: j.umer, company: '', loc: j.loc + ' (email mein post ka sirf shuru ka hissa hota hai)',
          tier: j.tier === 'remote' ? 'remote' : 'check', gist: j.gist, email: j.email });
      }
    } finally { lock.release(); }
    gmailWarned = '';
  } catch (e) {
    const why = e.authenticationFailed ? 'login failed (App Password?)' : (e.responseText || e.message || '').split('\n')[0];
    if (gmailWarned !== why) { gmailWarned = why; log(`Gmail reader error: ${why}`); if (e.authenticationFailed) await ring('Gmail reader login fail', 'Server Gmail nahi parh pa raha: App Password check karein.'); }
  }
  try { await client.logout(); } catch {}
  return hits;
}

async function scan(seen, firstRun) {
  const hits = [];
  for (const s of SOURCES) {
    let topics;
    try { topics = (await getJSON(s.base + s.feed)).topic_list.topics; } catch (e) { log(`feed error ${s.name}: ${e.message}`); continue; }
    for (const t of topics) {
      const key = `${s.base}/t/${t.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ageH = (Date.now() - new Date(t.created_at)) / 3600000;
      if (firstRun && ageH > 3) continue;           // don't flood on the very first start
      if (ageH > MAX_AGE || t.pinned) continue;
      if (MAX_AGE <= 7 && (t.posts_count || 1) - 1 > s.maxReplies) continue;   // after downtime, show busy posts too
      if (FOR_HIRE.test(t.title)) continue;
      if (s.needHireTitle && !HIRE.test(t.title)) continue;
      let body = '';
      try { body = strip((await getJSON(`${s.base}/t/${t.id}.json`)).post_stream.posts[0].cooked); } catch {}
      const text = `${t.title} ${body}`;
      if (!HIRE.test(text) || FOR_HIRE.test(t.title) || FOR_HIRE.test(body.slice(0, 200))) continue;
      if (!SKILL.test(text)) continue;
      if (OTHER_LANG.test(text)) { log(`skipped (other language): ${t.title}`); continue; }
      if (isRed(text)) { log(`skipped (red flag): ${t.title}`); continue; }
      hits.push({
        src: s.name, title: t.title, url: `${s.base}/t/${t.slug}/${t.id}`, age: ago(t.created_at),
        replies: (t.posts_count || 1) - 1, budget: (text.match(BUDGET) || [''])[0],
        umer: ENGLISH.test(text), gist: body.slice(0, 220),
      });
    }
  }
  return hits;
}

function format(h) {
  return [
    h.replies === null ? `🔔 Nayi job (${h.src}, ${h.age})` : `🔔 Naya project (${h.src}, ${h.age} purana, ${h.replies} replies)`,
    h.umer ? '⚠️ English calls/fluent English maanga hai: UMER KE LIYE' : null,
    `Title: ${h.title}`,
    h.budget ? `Budget: ${h.budget}` : null,
    h.tier === 'remote' ? '🟢 Remote hiring' : h.tier === 'project' ? '🟡 Freelance project: remote likha nahi, pooch lein' : h.tier === 'check' ? '🟡 Hiring post: remote likha nahi, post khol kar check karein' : null,
    h.company ? `Company: ${h.company}${h.loc ? ' (' + h.loc + ')' : ''}` : null,
    h.gist ? `Kaam: ${h.gist}${h.gist.length >= 220 ? '…' : ''}` : null,
    h.email ? `Email: ${h.email}` : null,
    `Link: ${h.url}`,
    'Apply karna ho to Claude ko link bhejein: pehle aapko draft dikhaya jayega, phir aapki haan par apply hoga.',
  ].filter(Boolean).join('\n');
}

let ctx, page;
async function openWA(headless) {
  ctx = await chromium.launchPersistentContext(PROFILE, {
    headless, viewport: { width: 1200, height: 800 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  page = ctx.pages()[0] || await ctx.newPage();
}

async function openChat() {
  // Prefer the group "Automation Project Opportunity"; fall back to Ali's own chat.
  await page.goto('https://web.whatsapp.com/');
  try { await page.locator('#pane-side').waitFor({ timeout: 90000 }); }
  catch (e) {
    try { await page.screenshot({ path: path.join(DIR, 'leads', 'wa_error.png') }); } catch {}
    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 2000);
    if (/log ?in|scan|link (a|with) (device|phone)|use whatsapp on your computer|steps to log in/i.test(body)) throw new Error('LOGGED_OUT');
    throw e;
  }
  const search = page.locator('#side [contenteditable="true"], #side input[type="text"]').first();
  await page.waitForTimeout(3000); await page.keyboard.press('Escape');   // closes a popup, if there is one
  await search.click(); await page.keyboard.press('Control+A'); await page.keyboard.insertText(WA_GROUP);
  await page.waitForTimeout(2500);
  const hit = page.locator(`#pane-side span[title="${WA_GROUP}"]`).first();
  if (await hit.count()) { await hit.click(); await page.locator('#main header').getByText(WA_GROUP).first().waitFor({ timeout: 15000 }); return; }
  if (!SELF) throw new Error(`group "${WA_GROUP}" not found`);
  log(`group "${WA_GROUP}" not found, using self chat`);
  await page.goto(`https://web.whatsapp.com/send?phone=${SELF}`);
}

async function sendSelf(text) {
  try { await openChat(); }
  catch (e) {                                                     // right after a start WhatsApp still loads or shows a popup: look again once
    if (e.message === 'LOGGED_OUT') throw e;
    try { await page.screenshot({ path: path.join(DIR, 'leads', 'wa_error.png') }); } catch {}
    await page.waitForTimeout(15000);
    await openChat();
  }
  const box = page.locator('#main footer [contenteditable="true"]');
  await box.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1000);
  await box.click();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) await page.keyboard.insertText(lines[i]);
    if (i < lines.length - 1) await page.keyboard.press('Shift+Enter');
  }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);
}

// When the daily review updates this file, load the new code by itself (no .bat needed). Only if the new file has been still for 2 min and has no syntax error.
const codeTime = fs.statSync(__filename).mtimeMs;
let badCode = 0;
// Silent "laptop is on" message every 15 min: the cloud watcher (GitHub momibhai/job-alerts) rings only when the laptop is off.
let beatLast = 0;
async function beat() {
  if (!NTFY_TOPIC) return;
  if (Date.now() - beatLast < 15 * 60000) return;
  try { if ((await fetch(`https://ntfy.sh/${NTFY_TOPIC}-alive`, { method: 'POST', body: 'on', headers: { Priority: '1' } })).ok) beatLast = Date.now(); } catch {}
}
// If one round hangs for 20 min, quit: start_job_watcher.vbs starts the watcher again 15 s later.
let lastLoop = Date.now();
function watchdog() {
  let tick = Date.now();
  setInterval(() => {
    if (Date.now() - tick > 5 * 60000) lastLoop = Date.now();      // the laptop was asleep, not hung
    tick = Date.now();
    if (Date.now() - lastLoop > 20 * 60000) { log('watcher was stuck for 20 min: restarting itself'); process.exit(1); }
  }, 60000);
}
async function reloadIfUpdated() {
  let m; try { m = fs.statSync(__filename).mtimeMs; } catch { return; }
  if (m === codeTime || m === badCode || Date.now() - m < 120000) return;
  const { spawnSync } = require('child_process');
  if (spawnSync(process.execPath, ['--check', __filename], { windowsHide: true }).status !== 0) { badCode = m; log('new job_watcher.js has a syntax error: still running the old code'); return; }
  log('job_watcher.js was updated: restarting with the new code');
  try { await ctx.close(); } catch {}
  process.exit(0);                                              // start_job_watcher.vbs starts it again
}

// 24-hour mode: while the charger is in, ask Windows not to go to sleep (the same request a video player makes; no setting is changed).
// On battery the request is dropped, and it ends with the watcher. Closing the lid can still put the laptop to sleep.
function keepAwake() {
  if (process.platform !== 'win32') return;
  const { spawn } = require('child_process');
  const ps = `Add-Type -AssemblyName System.Windows.Forms; $k = Add-Type -Name KA -Namespace W -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; $last = '';
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) {
  $ac = [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -eq 'Online';
  if ($ac) { $r = $k::SetThreadExecutionState([uint32]2147483649) } else { $r = $k::SetThreadExecutionState([uint32]2147483648) }
  $now = if ($r -eq 0) { 'failed' } elseif ($ac) { 'charger in, laptop stays awake' } else { 'on battery, laptop may sleep' };
  if ($now -ne $last) { [Console]::Out.WriteLine($now); $last = $now }
  Start-Sleep -Seconds 60 }`;
  try {
    const c = spawn('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', (d) => log(`keep-awake: ${String(d).trim()}`));
    let err = ''; c.stderr.on('data', (d) => { if (!err) { err = String(d).trim().split('\n')[0]; log(`keep-awake error: ${err.slice(0, 200)}`); } });
    c.on('error', (e) => log(`keep-awake error: ${e.message}`));
  } catch (e) { log(`keep-awake error: ${e.message}`); }
}

async function main() {
  if (process.argv[2] === 'buzz') { buzz(); return; }
  if (process.argv[2] === 'test') {
    await openWA(true);
    buzz();
    await ring('Test: Job watcher', 'Ye ring nayi job post par bajegi.');
    await sendSelf('✅ Test: Job watcher chal raha hai. Nayi posting aate hi yahan alert aayega, laptop par alarm bajega aur phone par ntfy ring hogi.');
    console.log('test sent');
    await ctx.close();
    return;
  }
  if (process.argv[2] === 'dry') {          // test the filters on the last 14 days, send nothing
    MAX_AGE = 24 * 14;
    for (const h of await scan(new Set(), false)) console.log(format(h) + '\n----');
    console.log('--- LinkedIn Jobs (last 24 h) ---');
    for (const h of await scanLinkedIn(new Set(['li:0']))) console.log(format(h) + '\n----');
    return;
  }
  if (process.argv[2] === 'login') {
    await openWA(false);
    await page.goto('https://web.whatsapp.com');
    console.log('QR code scan karein (WhatsApp > Linked devices > Link a device). Chats nazar aane ke baad yeh window band kar dein.');
    await page.locator('#pane-side').waitFor({ timeout: 0 });
    console.log('Login ho gaya. Window band kar sakte hain.');
    await page.waitForTimeout(5000);
    await ctx.close();
    return;
  }
  if (process.argv[2] === 'li-login' || process.argv[2] === 'fb-login') {
    const li = process.argv[2] === 'li-login';
    const c = await chromium.launchPersistentContext(li ? LI_PROFILE : FB_PROFILE, { headless: false, viewport: { width: 1200, height: 850 }, userAgent: UA });
    const p = c.pages()[0] || await c.newPage();
    await p.goto(li ? 'https://www.linkedin.com/login' : 'https://www.facebook.com/login');
    console.log(`${li ? 'LinkedIn' : 'Facebook'} mein login karein. Feed nazar aate hi window khud band ho jayegi.`);
    await p.waitForURL(li ? /linkedin\.com\/feed/ : (u) => /facebook\.com\/?(\?|$|home)/.test(u.href) && !/login/.test(u.href), { timeout: 0 });
    await p.waitForTimeout(4000);
    await c.close();
    console.log('Login save ho gaya.');
    return;
  }
  if (process.argv[2] === 'status') {        // is it alive? when did it last check?
    try { const s = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); const m = Math.round((Date.now() - s.lastCheck) / 60000);
      console.log(m <= 5 ? `CHAL RAHA HAI. Aakhri check ${m} min pehle. Aaj ${s.checksToday} checks, ${s.alertsToday} alerts.` : `BAND LAGTA HAI. Aakhri check ${m} min pehle.`);
    } catch { console.log('Koi status nahi mila (watcher abhi tak nahi chala).'); }
    return;
  }
  if (process.argv[2] === 'qr') {            // server without a screen: the WhatsApp QR is drawn in the terminal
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
  await openWA(true);
  let seen = loadSeen();
  const firstRun = !seen;
  seen = seen || new Set();
  log(`started${firstRun ? ' (first run)' : ''}${PART === 'all' ? '' : `, part: ${PART}`}`);
  // Tell Ali on WhatsApp that it is running (once per start), then a daily "still alive" note.
  const day = () => new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' });
  const hourPK = () => Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', hour12: false }));
  const st = { day: day(), checksToday: 0, alertsToday: 0, lastCheck: 0, dailySent: '' };
  try { Object.assign(st, JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'))); } catch {}
  let waDownWarned = '';
  const waDown = async (e) => {
    if (e.message === 'LOGGED_OUT' && waDownWarned !== day()) {
      waDownWarned = day();
      log('WhatsApp session LOGGED OUT: run "node job_watcher.js login" and scan the QR');
      await ring('WhatsApp logout ho gaya', 'Job watcher WhatsApp par message nahi bhej pa raha. Laptop par: node job_watcher.js login, phir QR scan karein.');
    }
  };
  try { await sendSelf('✅ Job watcher server par chalu ho gaya. n8n/Make/Retell forums har 1 se 2 minute, job boards har ghante check ho rahe hain. Kaam ki post milte hi yahan alert aayega aur phone par ring hogi.'); st.dailySent = day(); log('start message sent on WhatsApp'); }
  catch (e) { log(`start message failed: ${e.message.split('\n')[0]}`); await waDown(e); }
  let dailyTry = 0, alertTry = 0;
  let first = firstRun;
  for (;;) {
    try {
      // Laptop was off/asleep or the watcher had crashed: look back over the whole gap (max 3 days), not only 6 h.
      const gapH = st.lastCheck ? (Date.now() - st.lastCheck) / 3600000 : 0;
      MAX_AGE = Math.min(72, 6 + gapH);
      if (gapH > 1) log(`catching up after ${gapH.toFixed(1)} h offline`);
      const pub = PART === 'all' || PART === 'public', soc = PART === 'all' || PART === 'social';   // none = nothing runs here
      const mailHits = pub ? await scanGmail(seen) : [];
      const hits = [...(pub ? await scan(seen, first) : []), ...mailHits, ...(pub ? await scanLinkedIn(seen) : []), ...(soc ? await scanSocial(seen) : []), ...(pub ? await scanBoards(seen) : [])];
      first = false;
      saveSeen(seen);
      if (st.day !== day()) Object.assign(st, { day: day(), checksToday: 0, alertsToday: 0 });
      st.checksToday++; st.alertsToday += hits.length; st.lastCheck = Date.now(); st.liPostsRead = postsRead.li; st.fbPostsRead = postsRead.fb;
      if (hourPK() >= 10 && st.dailySent !== day() && Date.now() - dailyTry > 3600000) {
        dailyTry = Date.now();
        try { await sendSelf(`🟢 Job watcher zinda hai. Raat 12 baje se ab tak ${st.checksToday} dafa forums check kiye, ${st.alertsToday} kaam ki posts mili. Achi posts hafte mein 3 se 5 aati hain, is liye kuch din alert na aana normal hai.`); st.dailySent = day(); }
        catch (e) { log(`daily message failed: ${e.message.split('\n')[0]}`); await waDown(e); }
      }
      fs.writeFileSync(STATUS_FILE, JSON.stringify(st));
      if (hits.some((h) => h.tier !== 'check')) buzz();
      // Alerts that could not be delivered (no internet, WhatsApp down) wait in pending.alerts and are retried every 5 min for 48 h.
      const retry = Date.now() - alertTry > 300000 ? pending.alerts.splice(0) : [];
      if (retry.length) alertTry = Date.now();
      for (const h of [...hits, ...retry]) {
        h.at = h.at || Date.now();
        h.rung = h.rung || await ring(`Nayi job: ${h.src}`, `${h.title}${h.company ? ' - ' + h.company : ''}`, h.url, h.tier === 'check');
        try { await sendSelf(format(h)); log(`ALERT sent: ${h.src} | ${h.title} | ${h.url} | ${(h.gist || '').slice(0, 220)}`); }
        catch (e) {
          if (!h.failed) log(`WhatsApp send failed, will retry (${e.message.split('\n')[0]}): ${h.title} | ${h.url}`);
          h.failed = true;
          if (Date.now() - h.at < 48 * 3600000) pending.alerts.push(h);
          await waDown(e);
        }
      }
      savePending();
    } catch (e) { log(`scan error: ${e.message}`); }
    lastLoop = Date.now();
    await beat();
    await selfCheck();
    await reloadIfUpdated();
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
main();
