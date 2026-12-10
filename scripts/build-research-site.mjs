// Builds the research pages (docs/research/*.md) into a small static site for GitHub Pages.
// Usage: node scripts/build-research-site.mjs [outDir]   (default: dist/research-site)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? join(root, 'dist', 'research-site');
const repo = 'https://github.com/levantsolutions/lds';
const branch = 'claude/upbeat-faraday-udaty6';

const pages = [
  {
    slug: 'arenas',
    src: 'docs/research/free-ai-chat-sites.md',
    nav: 'Arena-style sites',
    short: 'Arenas',
    blurb: 'Top 40 free websites like Arena: blind-vote arenas and side-by-side model comparison, plus free single-company chatbots.',
    icon: 'M4 5h7v14H4zM13 5h7v14h-7z',
  },
  {
    slug: 'apis',
    src: 'docs/research/free-llm-apis.md',
    nav: 'Free LLM APIs',
    short: 'APIs',
    blurb: '100 LLM API providers, including 33 in China, checked for free tiers, free models and trial credit.',
    icon: 'M8 6l-5 6 5 6M16 6l5 6-5 6',
  },
];

const MARKS = {
  '✅': { key: 'ok', label: 'Confirmed' },
  '⚠️': { key: 'check', label: 'Check first' },
  '❔': { key: 'unconfirmed', label: 'Unconfirmed' },
  '❌': { key: 'ended', label: 'Not free now' },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inline(text) {
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+(?:\([^)\s]*\))?[^)\s]*)\)/g, (_, t, u) => {
    const ext = /^https?:/.test(u);
    return `<a href="${u}"${ext ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`;
  });
  return s;
}

function badge(cell) {
  const m = MARKS[cell.trim()];
  if (!m) return null;
  return `<span class="badge b-${m.key}"><span aria-hidden="true" class="dot"></span>${m.label}</span>`;
}

const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/\s\|\s?|\s?\|\s/).map((c) => c.trim());

function convert(md) {
  const lines = md.split('\n');
  const parts = [];
  const sections = [];
  const counts = { ok: 0, check: 0, unconfirmed: 0, ended: 0 };
  let title = '';
  let intro = '';
  let i = 0;
  let para = [];
  let inSources = false;
  const flush = () => {
    if (para.length) parts.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    if (/^# /.test(line)) { flush(); title = line.slice(2).trim(); i++; continue; }
    if (/^## /.test(line)) {
      flush();
      if (inSources) parts.push('</div></details>');
      const h = line.slice(3).trim();
      const id = slugify(h);
      inSources = /^sources$/i.test(h);
      if (/^how to read this$/i.test(h)) { i++; continue; }
      if (inSources) {
        parts.push(`<details class="sources" id="${id}"><summary><h2>${inline(h)}</h2><span class="hint">Show all</span></summary><div>`);
      } else {
        sections.push({ id, h });
        parts.push(`<h2 id="${id}">${inline(h)}</h2>`);
      }
      i++; continue;
    }
    if (/^---\s*$/.test(line)) { flush(); i++; continue; }
    if (/^Totals:/.test(line) || /confidence mark:\s*$/.test(line)) { flush(); i++; continue; }
    if (/^\|/.test(line)) {
      flush();
      const block = [];
      while (i < lines.length && /^\|/.test(lines[i])) block.push(lines[i++]);
      const head = splitRow(block[0]);
      const rows = block.slice(2).map(splitRow);
      if (head[0] === 'Mark') continue; // legend: replaced by the filter chips
      const markCol = head.findIndex((h) => h === 'Mark');
      const numbered = head[0] === '#';
      let html = `<div class="table-wrap"><table class="data${numbered ? ' numbered' : ''}"><thead><tr>`;
      html += head.map((h, c) => `<th${c === markCol ? ' class="mark"' : ''}>${inline(h)}</th>`).join('');
      html += '</tr></thead><tbody>';
      for (const r of rows) {
        const m = markCol >= 0 ? MARKS[r[markCol]] : null;
        if (m && numbered) counts[m.key]++;
        html += `<tr${m ? ` data-mark="${m.key}"` : ''}>`;
        html += r.map((cell, c) => {
          const b = c === markCol ? badge(cell) : null;
          const cls = c === 0 && numbered ? ' class="num"' : c === 1 ? ' class="name"' : c === markCol ? ' class="mark"' : '';
          return `<td${cls} data-label="${esc(head[c] ?? '')}">${b ?? inline(cell)}</td>`;
        }).join('');
        html += '</tr>';
      }
      html += '</tbody></table></div>';
      parts.push(html);
      continue;
    }
    if (/^- /.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && /^- /.test(lines[i])) items.push(lines[i++].slice(2));
      parts.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`);
      continue;
    }
    if (line.trim() === '') { flush(); i++; continue; }
    if (!title || (parts.length === 0 && !intro)) {
      // first paragraph after the title becomes the page intro
      let p = [];
      while (i < lines.length && lines[i].trim() !== '' && !/^[#|-]/.test(lines[i])) p.push(lines[i++]);
      intro = p.join(' ');
      continue;
    }
    para.push(line.trim());
    i++;
  }
  flush();
  if (inSources) parts.push('</div></details>');
  return { title, intro, body: parts.join('\n'), sections, counts };
}

const css = String.raw`
:root{--bg:#f7f7f5;--surface:#fff;--surface-2:#f1f1ee;--text:#1b1b1a;--muted:#5f5e5a;--line:#e3e2dd;--accent:#3b5bdb;--accent-ink:#fff;
--ok-bg:#e6f4ea;--ok:#1e6b34;--check-bg:#fdf1d8;--check:#7a4b00;--unc-bg:#e9eef8;--unc:#33476e;--end-bg:#fbe7e6;--end:#9b2c23;
--shadow:0 1px 2px rgba(0,0,0,.04),0 4px 16px rgba(0,0,0,.04);--radius:14px;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#131312;--surface:#1c1c1b;--surface-2:#242422;--text:#ecebe6;--muted:#a3a29b;--line:#30302d;--accent:#8ea6ff;--accent-ink:#10131c;
--ok-bg:#163321;--ok:#8fdba6;--check-bg:#3a2a0c;--check:#f5c876;--unc-bg:#1d2638;--unc:#a9bce6;--end-bg:#3b1715;--end:#f3a29b;--shadow:none;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#131312;--surface:#1c1c1b;--surface-2:#242422;--text:#ecebe6;--muted:#a3a29b;--line:#30302d;--accent:#8ea6ff;--accent-ink:#10131c;
--ok-bg:#163321;--ok:#8fdba6;--check-bg:#3a2a0c;--check:#f5c876;--unc-bg:#1d2638;--unc:#a9bce6;--end-bg:#3b1715;--end:#f3a29b;--shadow:none;color-scheme:dark}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:130px}
@media (max-width:760px){html{scroll-padding-top:72px}}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 "Inter",system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans SC","PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1180px;margin:0 auto;padding:0 16px}
header.top{position:sticky;top:0;z-index:10;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
header.top .wrap{display:flex;align-items:center;gap:20px;height:60px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:var(--text);letter-spacing:-.01em}.brand:hover{text-decoration:none}
.brand svg{width:26px;height:26px}
nav.main{display:flex;gap:4px;margin-left:auto;flex-wrap:nowrap;overflow-x:auto}
nav.main a{padding:7px 12px;border-radius:999px;color:var(--muted);font-size:14.5px;font-weight:500;white-space:nowrap}
nav.main a:hover{background:var(--surface-2);text-decoration:none;color:var(--text)}
nav.main a[aria-current="page"]{background:var(--text);color:var(--bg)}
nav.main .short{display:none}
.theme{border:1px solid var(--line);background:var(--surface);color:var(--text);width:36px;height:36px;border-radius:999px;cursor:pointer;display:grid;place-items:center;flex:none}
.hero{padding-top:48px;padding-bottom:24px}
.eyebrow{font-size:13px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
h1{font-size:clamp(30px,4.4vw,46px);line-height:1.1;letter-spacing:-.025em;margin:8px 0 14px;text-wrap:balance}
.lede{font-size:18px;color:var(--muted);max-width:760px;margin:0}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}
.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;font-weight:600;font-size:14.5px;border:1px solid var(--line);background:var(--surface);color:var(--text)}
.btn:hover{text-decoration:none;border-color:var(--muted)}.btn.primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.btn svg{width:16px;height:16px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:28px 0 8px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:14px 16px;box-shadow:var(--shadow)}
.stat .n{font-size:28px;font-weight:700;letter-spacing:-.02em;line-height:1.1}.stat .l{font-size:13.5px;color:var(--muted);margin-top:4px;display:flex;align-items:center;gap:6px}
.toolbar{position:sticky;top:60px;z-index:5;background:var(--bg);padding:12px 0;border-bottom:1px solid var(--line);margin-bottom:8px}
.toolbar .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.search{flex:1 1 260px;position:relative}
.search input{width:100%;padding:10px 14px 10px 38px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--text);font:inherit;font-size:15px}
.search input:focus{outline:2px solid var(--accent);outline-offset:1px}
.search svg{position:absolute;left:13px;top:50%;transform:translateY(-50%);width:16px;height:16px;color:var(--muted)}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface);color:var(--text);padding:6px 11px;border-radius:999px;font:inherit;font-size:13.5px;cursor:pointer}
.chip[aria-pressed="false"]{opacity:.45}.chip:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.count{font-size:13.5px;color:var(--muted);margin-left:auto;white-space:nowrap}
.secnav{display:flex;gap:6px;overflow-x:auto;padding-top:10px;scrollbar-width:none}.secnav::-webkit-scrollbar{display:none}
.secnav a{font-size:13px;color:var(--muted);border:1px dashed var(--line);padding:4px 10px;border-radius:999px;white-space:nowrap}
.secnav a:hover{color:var(--text);text-decoration:none;border-style:solid}
main h2{font-size:24px;letter-spacing:-.015em;margin:44px 0 12px}
main p,main li{max-width:820px}main p{color:var(--text)}
main ul{padding-left:20px}main li{margin:6px 0}
.table-wrap{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;box-shadow:var(--shadow);margin:12px 0 8px}
table.data{width:100%;border-collapse:collapse;font-size:14.5px}
table.data th{text-align:left;font-size:12.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600;padding:11px 14px;background:var(--surface-2);border-bottom:1px solid var(--line)}
table.data td{padding:12px 14px;border-bottom:1px solid var(--line);vertical-align:top}
table.data tr:last-child td{border-bottom:0}
table.data tbody tr:hover td{background:color-mix(in srgb,var(--surface-2) 55%,transparent)}
td.num{color:var(--muted);font-variant-numeric:tabular-nums;width:44px}
td.name{font-weight:600;min-width:180px}td.name a{color:var(--text);border-bottom:1px solid color-mix(in srgb,var(--accent) 45%,transparent)}
td.name a:hover{color:var(--accent);text-decoration:none}
td.name a[target]::after{content:"↗";font-weight:400;font-size:.8em;margin-left:3px;color:var(--muted)}
th.mark,td.mark{width:1%;white-space:nowrap}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;padding:3px 9px;border-radius:999px;white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}
.b-ok{background:var(--ok-bg);color:var(--ok)}.b-check{background:var(--check-bg);color:var(--check)}
.b-unconfirmed{background:var(--unc-bg);color:var(--unc)}.b-ended{background:var(--end-bg);color:var(--end)}
tr[hidden]{display:none}.empty{display:none;padding:18px;color:var(--muted);text-align:center}
details.sources{margin:48px 0 8px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:4px 18px}
details.sources summary{display:flex;align-items:center;justify-content:space-between;cursor:pointer;list-style:none}
details.sources summary::-webkit-details-marker{display:none}
details.sources summary h2{margin:14px 0;font-size:20px}.hint{font-size:13.5px;color:var(--muted)}
details[open].sources .hint{visibility:hidden}
details.sources ul{columns:2 320px;column-gap:28px;font-size:14px;padding-bottom:12px}details.sources li{break-inside:avoid}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin:28px 0 56px}
.card{display:flex;flex-direction:column;gap:10px;background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:24px;color:var(--text);box-shadow:var(--shadow);transition:transform .15s,border-color .15s}
.card:hover{text-decoration:none;transform:translateY(-2px);border-color:var(--muted)}
.card .ic{width:44px;height:44px;border-radius:12px;background:var(--surface-2);display:grid;place-items:center}
.card .ic svg{width:22px;height:22px}.card h3{margin:4px 0 0;font-size:21px;letter-spacing:-.01em}.card p{margin:0;color:var(--muted)}
.card .mini{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:8px}.card .go{font-weight:600;color:var(--accent)}
.note{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--check);border-radius:10px;padding:14px 16px;margin:20px 0;max-width:820px}
footer{border-top:1px solid var(--line);margin-top:56px;padding:26px 0 40px;color:var(--muted);font-size:14px}
footer .wrap{display:flex;gap:14px;flex-wrap:wrap;justify-content:space-between}
@media (max-width:760px){
  header.top .wrap{gap:10px}.brand span{display:none}
  nav.main .long{display:none}nav.main .short{display:inline}nav.main a{padding:7px 11px}
  .hero{padding-top:28px}.lede{font-size:16.5px}.stat .n{font-size:24px}
  .toolbar{position:static}.count{margin-left:0}
  table.data thead{display:none}
  table.data,table.data tbody,table.data tr,table.data td{display:block;width:100%}
  table.data tr{padding:12px 14px;border-bottom:1px solid var(--line);position:relative}
  table.data td{border:0;padding:3px 0}
  table.data td::before{content:attr(data-label);display:block;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
  td.num,td.name::before,td.mark::before,td.num::before{display:none!important}
  td.num{display:none!important}
  td.name{font-size:16px;padding-right:110px!important}
  td.mark{position:absolute;top:12px;right:14px;width:auto!important;padding:0!important}
}
@media print{header.top,.toolbar,.theme,.actions{display:none!important}body{background:#fff}.table-wrap{box-shadow:none}details.sources{display:block}}
`;

const js = String.raw`
(function(){
  var root=document.documentElement,btn=document.querySelector('.theme');
  try{var t=localStorage.getItem('theme');if(t)root.setAttribute('data-theme',t);}catch(e){}
  if(btn)btn.addEventListener('click',function(){
    var dark=root.getAttribute('data-theme')==='dark'||(!root.getAttribute('data-theme')&&matchMedia('(prefers-color-scheme: dark)').matches);
    var n=dark?'light':'dark';root.setAttribute('data-theme',n);try{localStorage.setItem('theme',n);}catch(e){}
  });
  var q=document.getElementById('q');if(!q)return;
  var chips=[].slice.call(document.querySelectorAll('.chip[data-mark]'));
  var rows=[].slice.call(document.querySelectorAll('table.data tbody tr'));
  var count=document.getElementById('count');
  function apply(){
    var term=q.value.trim().toLowerCase(),on={},shown=0,total=0;
    chips.forEach(function(c){on[c.dataset.mark]=c.getAttribute('aria-pressed')==='true';});
    rows.forEach(function(r){
      var m=r.dataset.mark,ok=(!m||on[m])&&(!term||r.textContent.toLowerCase().indexOf(term)>-1);
      r.hidden=!ok;if(r.closest('table.numbered')){total++;if(ok)shown++;}
    });
    document.querySelectorAll('.table-wrap').forEach(function(w){
      var any=w.querySelector('tbody tr:not([hidden])');w.style.display=any?'':'none';
    });
    if(count)count.textContent='Showing '+shown+' of '+total;
  }
  q.addEventListener('input',apply);
  chips.forEach(function(c){c.addEventListener('click',function(){c.setAttribute('aria-pressed',c.getAttribute('aria-pressed')==='true'?'false':'true');apply();});});
  apply();
})();
`;

const logo = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="var(--text)"/><path d="M9 21V11h4.5a3 3 0 010 6H9m8 4l-3-4m5 4V11h4" fill="none" stroke="var(--bg)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const themeIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 109 9 7 7 0 01-9-9z"/></svg>`;
const dlIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/></svg>`;
const ghIcon = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 00-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.4 1.1 2.9.8.1-.7.4-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5a3.9 3.9 0 011-2.7 3.6 3.6 0 01.1-2.7s.8-.3 2.8 1a9.6 9.6 0 015 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7a3.9 3.9 0 011 2.7c0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0012 2z"/></svg>`;
const searchIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>`;

function shell({ title, description, current, content }) {
  const nav = [{ slug: 'index', nav: 'Overview', short: 'Home' }, ...pages]
    .map((p) => `<a href="${p.slug === 'index' ? './' : `${p.slug}.html`}"${p.slug === current ? ' aria-current="page"' : ''}><span class="long">${p.nav}</span><span class="short">${p.short}</span></a>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(logo.replace(/var\(--text\)/, '#1b1b1a').replace(/var\(--bg\)/, '#fff'))}">
<style>${css}</style>
</head>
<body>
<header class="top"><div class="wrap">
<a class="brand" href="./">${logo}<span>Free AI Research</span></a>
<nav class="main" aria-label="Pages">${nav}</nav>
<button class="theme" type="button" aria-label="Switch light or dark mode">${themeIcon}</button>
</div></header>
${content}
<footer><div class="wrap"><span>Research for Less Usage · checked 10 December 2026 · free tiers change often, so check each provider before relying on it.</span><a href="${repo}/tree/${branch}/docs/research" target="_blank" rel="noopener">Source on GitHub</a></div></footer>
<script>${js}</script>
</body>
</html>`;
}

mkdirSync(out, { recursive: true });
const summaries = [];

for (const p of pages) {
  const md = readFileSync(join(root, p.src), 'utf8');
  const { title, intro, body, sections, counts } = convert(md);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  summaries.push({ ...p, title, counts, total });
  const raw = `${repo}/raw/${branch}/${p.src}`;
  const stat = (key, n) => `<div class="stat"><div class="n">${n}</div><div class="l">${badgeFor(key)}</div></div>`;
  const statTiles = [`<div class="stat"><div class="n">${total}</div><div class="l">Total listed</div></div>`]
    .concat(Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => stat(k, n)))
    .join('');
  const chips = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k]) => `<button class="chip" type="button" data-mark="${k}" aria-pressed="true">${badgeFor(k)}</button>`)
    .join('');
  const secnav = sections.map((s) => `<a href="#${s.id}">${esc(s.h.replace(/^[A-Z]\.\s*/, ''))}</a>`).join('');
  const content = `<div class="wrap hero">
<div class="eyebrow">${esc(p.nav)} · December 2026</div>
<h1>${inline(title.replace(/\s*\([^)]*20\d\d\)\s*$/, ''))}</h1>
<p class="lede">${inline(intro)}</p>
<div class="actions"><a class="btn primary" href="${raw}" download>${dlIcon}Download (.md)</a><a class="btn" href="${repo}/blob/${branch}/${p.src}" target="_blank" rel="noopener">${ghIcon}View on GitHub</a></div>
<div class="stats">${statTiles}</div>
</div>
<div class="toolbar"><div class="wrap">
<div class="row"><label class="search">${searchIcon}<input id="q" type="search" placeholder="Search names, limits, notes…" aria-label="Search the list"></label>
<div class="chips" role="group" aria-label="Filter by how sure we are">${chips}</div><span class="count" id="count" aria-live="polite"></span></div>
<nav class="secnav" aria-label="Sections">${secnav}</nav>
</div></div>
<main class="wrap">${body}</main>`;
  writeFileSync(join(out, `${p.slug}.html`), shell({ title: `${p.nav} · Free AI Research`, description: p.blurb, current: p.slug, content }));
}

function badgeFor(key, n) {
  const m = Object.values(MARKS).find((v) => v.key === key);
  const text = n === undefined ? m.label : `${n} ${m.label.toLowerCase()}`;
  return `<span class="badge b-${key}"><span aria-hidden="true" class="dot"></span>${text}</span>`;
}

const cards = summaries.map((s) => `<a class="card" href="${s.slug}.html">
<div class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${s.icon}"/></svg></div>
<h3>${esc(s.nav)}</h3><p>${esc(s.blurb)}</p>
<div class="mini">${Object.entries(s.counts).filter(([, n]) => n > 0).map(([k, n]) => badgeFor(k, n)).join('')}</div>
<span class="go">Open the list →</span></a>`).join('');

const indexContent = `<div class="wrap hero">
<div class="eyebrow">Research · December 2026</div>
<h1>Free AI, mapped: APIs and arena-style sites</h1>
<p class="lede">Two hand-checked lists of where you can use AI models for free: websites to chat with and compare models, and APIs to build with. Every entry is marked by how sure we are, and links to the provider.</p>
<div class="cards">${cards}</div>
<div class="note"><strong>Before you paste anything in.</strong> Arena-style sites publish what you type as open research data, and many free tiers use your chats or prompts to train their models. Keep customer data, private code, passwords and keys out of them.</div>
</div>`;
writeFileSync(join(out, 'index.html'), shell({ title: 'Free AI Research', description: 'Free AI chat sites like Arena and free LLM APIs, checked December 2026.', current: 'index', content: indexContent }));
writeFileSync(join(out, '.nojekyll'), '');
console.log(`research site → ${out} (${summaries.map((s) => `${s.slug}: ${s.total}`).join(', ')})`);
