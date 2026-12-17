// Builds watch.mjs from the laptop's job_watcher.js so both use the same filters: node build.js path/to/job_watcher.js
const fs = require('fs');
const s = fs.readFileSync(process.argv[2], 'utf8').replace(/\r/g, '');
const need = ['LI_SKILL', 'LI_NOISE', 'NON_LATIN', 'JOB_REMOTE', 'JOB_REMOTE_STRONG', 'JOB_ONSITE', 'JOB_RESTRICT', 'CITY_LOC', 'EMAIL', 'HIRE', 'FOR_HIRE', 'OTHER_LANG', 'SKILL', 'RED', 'REVSHARE', 'PAID_RATE', 'isRed', 'ENGLISH', 'BUDGET', 'sleep', 'strip', 'ago', 'BOARD_QUERIES', 'LI_QUERIES'];
const lines = need.map((n) => { const m = s.match(new RegExp(`^const ${n} = .*$`, 'm')); if (!m) throw new Error('not found: ' + n); return m[0]; });
const block = (a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error('not found: ' + a); return s.slice(i, j + b.length); };
lines.push(block('function judgeJob(', '\n}'), block('const SOURCES = [', '\n];'));
fs.writeFileSync('watch.mjs', fs.readFileSync('template.js', 'utf8').replace('/*FILTERS*/', () => lines.join('\n')));
