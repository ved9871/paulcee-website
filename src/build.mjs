// Static site generator for the paulcee.co.uk redesign preview.
//   node src/build.mjs                 -> preview (noindex, ad placeholders)
//   BASE=/repo/ node src/build.mjs     -> GitHub Pages project path
//   CNAME=new.paulcee.co.uk ...        -> custom (sub)domain, BASE=/
//   MODE=production node src/build.mjs -> real AdSense/GA4 tags, indexable
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, LINKS, DISCOUNT, NAV, HUBS, HOME, DISCLOSURE, TAGLINE, TOPICS, VERIFICATION, INDEXNOW_KEY } from './site.config.mjs';
import { CMD, TRACKING, cmdUrl, LINK_MAP, PRODUCTS, SHOP_CATS, BRAND, YT } from './commerce.config.mjs';
import { loadPages, loadPosts, loadEvents } from './content/load.mjs';
import { withPlaylistTitles } from './content/videos.mjs';
import { createRoutes } from './content/routes.mjs';
import { createImageResolver } from './content/images.mjs';
import { hashHtml, notifyIndexNow } from './indexnow.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BASE = (process.env.BASE || '/').replace(/\/?$/, '/');
const PROD = process.env.MODE === 'production';
const ADSENSE = 'ca-pub-4569712894771793';
const GA4 = 'G-0VWVMTCBM4';
const BLOG_SLOT = '5406186549';

const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const IMAGES = read('content/images.json');
const VID = read('content/videos.json');
const RES = createImageResolver(ROOT, IMAGES);
// Content problems (unresolved images, unknown product keys, reserved slugs) fail the build after dist/ is written.
const problems = [];
const onProblem = (entry, msg) => problems.push(`${entry}: ${msg}`);
const pages = loadPages(ROOT, { resolver: RES, onProblem });
const posts = loadPosts(ROOT, { resolver: RES, now: new Date(), onProblem });
for (const [kind, list] of [['pages', Object.values(pages)], ['posts', posts]]) for (const r of list) for (const b of r.blocks) if (b.t === 'product' && !PRODUCTS.some(p => p.key === b.key)) onProblem(`${kind}/${r.slug}`, `unknown product key "${b.key}"`);
const EVENTS = loadEvents(ROOT, { today: new Date().toISOString().slice(0, 10) });
const postBySlug = Object.fromEntries(posts.map(p => [p.slug, p]));

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const strip = s => String(s ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const slugify = s => strip(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const url = p => BASE + String(p).replace(/^\//, '');
// Links the templates make by page slug. Editors rename and delete pages in the CMS, so a slug that no longer
// exists follows its redirect/alias when there is one, otherwise points home with a warning: never a dead link.
const missingFixed = new Set();
const pageUrl = slug => {
  if (slug === 'index') return url('');
  if (pages[slug]) return url(slug + '/');
  const r = typeof ROUTES !== 'undefined' ? ROUTES.resolve(slug) : null;
  if (r?.href) return r.href;
  if (!missingFixed.has(slug)) { missingFixed.add(slug); console.warn(`WARN template link: page "${slug}" no longer exists and has no redirect; linking to the home page instead`); }
  return url('');
};
const img = (rel, alt = '', { cls = '', sizes = '', eager = false, maxw } = {}) => {
  const m = RES.resolve(rel); if (!m) return '';
  const style = maxw ? ` style="max-width:min(100%,${maxw}px)"` : '';
  return `<img src="${url(m.file)}" alt="${esc(alt || m.alt || '')}" width="${m.w}" height="${m.h}"${cls ? ` class="${cls}"` : ''}${sizes ? ` sizes="${sizes}"` : ''} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${style}>`;
};
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const topicOf = p => { if (p.topicKey) { const t = TOPICS.find(([k]) => k === p.topicKey); if (t) return { key: t[0], label: t[1] }; if (p.topicKey === 'detecting') return { key: 'detecting', label: 'Detecting' }; } const hay = `${p.category} ${p.title} ${p.slug}`; for (const [k, label, re] of TOPICS) if (re.test(hay)) return { key: k, label }; return { key: 'detecting', label: 'Detecting' }; };
posts.forEach(p => { p.topic = topicOf(p); });
const TOPIC_LIST = [...TOPICS.map(([k, l]) => ({ key: k, label: l })), { key: 'detecting', label: 'Detecting' }].filter(t => posts.some(p => p.topic.key === t.key));
// Routes, links and redirects (src/content/routes.mjs): what links, what is unlinked, what redirects.
// content/redirects.json: { "old-path": "new-path" } for pages and posts removed in the CMS, e.g.
// { "evolution-spade": "detecting-accessories", "blog/old-post": "blog" }. Invalid entries warn, never fail.
const ROUTES = createRoutes({
  pages,
  posts: new Map(posts.map(p => [p.slug, p.title])),
  allPosts: new Set(fs.readdirSync(path.join(ROOT, 'content/posts')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3))),
  topics: TOPIC_LIST.map(t => t.key),
  // content/redirects.json plus the old addresses the CMS records on each entry when its slug is changed
  redirects: {
    ...Object.fromEntries(posts.flatMap(p => p.aliases.map(a => [a.replace(/^\/+|\/+$/g, ''), `blog/${p.slug}`]))),
    ...Object.fromEntries(Object.values(pages).flatMap(r => r.aliases.map(a => [a.replace(/^\/+|\/+$/g, ''), r.slug]))),
    ...(fs.existsSync(path.join(ROOT, 'content/redirects.json')) ? read('content/redirects.json') : {}),
  },
  url, pageUrl,
});
// Optional topic descriptions (edited in the CMS) shown as the lede of each topic page
const TOPIC_DESC = Object.fromEntries(fs.readdirSync(path.join(ROOT, 'content/topics')).filter(f => f.endsWith('.json')).map(f => { const j = read(`content/topics/${f}`); return [j.key, String(j.description || '').trim()]; }));
const fixOrigin = s => String(s).replace(/https?:\/\/192\.168\.\d+\.\d+(:\d+)?\//g, ORIGIN + '/').replace(/"(thumbnailUrl|url)":"(images\/[^"]+)"/g, `"$1":"${ORIGIN}/$2"`);
const firstImage = r => (r.blocks.find(b => b.t === 'figure' && /@img:/.test(b.html) && !/WEB_AD/.test(b.html))?.html.match(/@img:([^"]+)/) || [])[1];

// Crawfords link policy: every product link -> www.crawfordsmd.com + Paul's tracking ID
const AFF_RE = /^https?:\/\/(www\.)?crawfordsmd\.com/i;
function crawfords(href) {
  if (LINK_MAP[href]) return cmdUrl(LINK_MAP[href]);
  if (!AFF_RE.test(href)) return null;
  const u = new URL(href);
  u.hostname = 'www.crawfordsmd.com'; u.protocol = 'https:';
  u.searchParams.set('tracking', TRACKING);
  return u.toString();
}
let affCount = 0, rewrote = 0;

// Rewrite placeholders produced by the extractor (@slug/, @blog/x/, @img:, @asset:)
function links(html) {
  return html
    .replace(/<img src="@img:([^"]+)" alt="([^"]*)"(?: title="[^"]*")? width="(\d*)" height="(\d*)">/g, (m, rel, alt, w) => img(rel, alt.replace(/&quot;/g, '"').replace(/&amp;/g, '&'), { maxw: +w || undefined }))
    .replace(/<img src="(https?:[^"]+)"[^>]*>/g, (m, src) => `<img src="${src}" alt="" loading="lazy">`)
    .replace(/<a href="([^"]+)" data-kind="(\w+)"( class="btn")?>/g, (m, href, kind, btn) => {
      let h = href, rel = '', tgt = '';
      if (href.startsWith('@asset:')) { const a = href.slice(7); h = IMAGES[a] ? url(IMAGES[a].file) : `${ORIGIN}/${a}`; }
      else if (href.startsWith('@') || href.startsWith('/')) {
        // internal links: extractor tokens (@slug/, @blog/x/) and site-relative paths typed in the CMS.
        // Deleted targets lose the link (text kept), redirected targets go straight to the new page.
        const p = href.startsWith('@') ? href.slice(1).replace(/^(?:\/|$)/, 'index') : href;
        const hash = href.includes('#') ? '#' + href.split('#').slice(1).join('#') : '';
        const r = ROUTES.resolve(p);
        if (r?.missing) return missingLink(ROUTES.norm(p), r.missing);
        h = r?.href ? r.href + (ROUTES.kind(p) ? hash : '') : url(href);
      }
      else { const c = crawfords(href); if (c) { if (c !== href) rewrote++; h = c; kind = 'affiliate'; affCount++; } }
      if (kind === 'affiliate') { rel = ' rel="sponsored noopener"'; tgt = ' target="_blank"'; }
      else if (kind === 'external') { rel = ' rel="noopener"'; tgt = ' target="_blank"'; }
      const cls = kind === 'affiliate' ? (btn ? ' class="btn btn--buy"' : ' class="aff"') : (btn ? ' class="btn"' : '');
      return `<a href="${esc(h)}"${cls}${rel}${tgt}>`;
    })
    // a link whose target page or post was deleted keeps its text but stops being a link
    .replace(/<a data-missing="1">([\s\S]*?)<\/a>/g, '$1');
}
function missingLink(target, why) {
  ROUTES.warnMissing(target, why);
  return '<a data-missing="1">';
}

const ytThumb = (id, q = 'hqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
// Thumbnail alt text: the component's title, else the title from the channel listing, so no video is a blank image for search engines or screen readers
const videoTitle = (id, title) => title || (typeof videos !== 'undefined' && videos.find(v => v.id === id)?.title) || '';
const video = (id, title = '', dur = '') => `<div class="yt" data-yt="${id}"><img src="${ytThumb(id)}" alt="${esc(videoTitle(id, title) ? 'Video: ' + videoTitle(id, title) : 'Paul Cee YouTube video')}" loading="lazy" width="480" height="360"><button type="button" class="yt__play" aria-label="Play video${title ? ': ' + esc(title) : ''}"><svg viewBox="0 0 68 48" aria-hidden="true"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3z" fill="currentColor"/><path d="M45 24 27 14v20z" fill="#fff"/></svg></button>${title ? `<span class="yt__title">${esc(title)}</span>` : ''}${dur ? `<span class="vid__dur">${esc(dur)}</span>` : ''}</div>`;

// Ad units need an AdSense slot ID. Everything else is left to Google's Auto ads, exactly as on the
// current live site, so a call without a slot renders nothing (preview and production alike).
const ad = (slot, label = 'In-content') => !slot ? '' : PROD
  ? `<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${ADSENSE}" data-ad-slot="${esc(slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`
  : `<aside class="ad ad--preview" aria-label="Advertisement placeholder"><span class="mono">AdSense · ${esc(label)}</span><span>Slot ${slot}, preserved from current site</span></aside>`;

// ---------- videos ----------
const videos = withPlaylistTitles(VID.videos, VID.playlists);
const groupOf = v => YT.groups.find(g => g.re.test(v.title) || v.plTitles.some(t => g.re.test(t))) || YT.groups[YT.groups.length - 1];
videos.forEach(v => { v.group = groupOf(v).key; });
const recent = videos.filter(v => v.recent != null).sort((a, b) => a.recent - b.recent);
const vidsFor = (re, n = 8) => [...recent.filter(v => re.test(v.title)), ...videos.filter(v => v.recent == null && (re.test(v.title) || v.plTitles.some(t => re.test(t))))].filter((v, i, a) => a.indexOf(v) === i).slice(0, n);
const vidCard = v => `<article class="vid">${video(v.id, '', v.dur)}<div class="vid__body"><h3 class="vid__title">${esc(v.title)}</h3><p class="vid__meta mono">${esc(v.age || (v.plTitles[0] || 'Paul Cee'))}</p></div></article>`;

// ---------- products ----------
const productsFor = (text, n = 3) => { const hits = PRODUCTS.filter(p => p.re.test(text)); const det = hits.filter(p => p.cat === 'detector'); return [...det, ...hits.filter(p => p.cat !== 'detector')].slice(0, n); };
const dealer = () => `<div class="dealer">${img(BRAND.crawfordsBlue, 'Crawfords Metal Detectors')}<span><strong>Where Paul buys</strong>Authorised Minelab dealer · UK stock</span></div>`;
const productBox = (p, wide = false) => `<div class="product${wide ? ' product--wide' : ''}"><div>${p.img && RES.resolve(p.img) ? img(p.img, p.name, { cls: 'product__img' }) : '<div class="product__img"></div>'}</div><div><p class="mono product__k">Buy at Crawfords MD</p><p class="product__name">${esc(p.name)}</p><a class="btn btn--buy btn--sm" href="${cmdUrl(p.path)}" rel="sponsored noopener" target="_blank">Check price &amp; stock ${icon.ext}</a>${p.compare ? `<ul class="product__compare"><span class="mono">Compare at Crawfords</span>${p.compare.map(([u, l]) => `<li><a href="${cmdUrl(u)}" rel="sponsored noopener" target="_blank">${esc(l)}</a></li>`).join('')}</ul>` : ''}</div></div>`;
const buyAside = (text, fallbackHref) => {
  const ps = productsFor(text, 1);
  return `<div class="side-card side-card--buy">${dealer()}${ps.length ? ps.map(p => productBox(p)).join('') : `<a class="btn btn--buy btn--block" href="${fallbackHref || cmdUrl('/metal-detectors/minelab')}" rel="sponsored noopener" target="_blank">Shop Minelab at Crawfords ${icon.ext}</a>`}<p class="side-card__code">Accessories code <button type="button" class="code" data-copy="${esc(DISCOUNT.code)}">${esc(DISCOUNT.code)}</button></p></div>`;
};

// Photos of Paul used through the site (see docs/PHOTOS.md)
const photoHead = rel => IMAGES[rel] ? `class="page-head page-head--photo" style="--photo:url(${url(IMAGES[rel].file)})"` : 'class="page-head"';
const paulCard = () => `<div class="side-card side-card--paul">${img('photos/paul-field-detexpert.jpg', 'Paul Cee field testing on a ploughed field')}<p class="mono side-card__k">Written by</p><p class="side-card__h">Paul Cee</p><p>Minelab Detexpert, field tester and Crawfords Metal Detectors ambassador. Paul tests the settings he publishes on UK beaches and fields.</p><p><a href="${pageUrl('about-us')}">About Paul</a> · <a href="${url('videos/')}">Videos</a></p></div>`;
const gallery = () => `<div class="gallery">${[['photos/paul-beach-minelab.jpg', 'Wet-sand detecting, headphones on'], ['photos/paul-field-detexpert.jpg', 'Field testing on the plough'], ['photos/paul-vanquish-screen.jpg', 'Checking target IDs on the Vanquish'], ['photos/paul-minelab-shirt-beach.jpg', 'Working the tide line']].map(([r, c]) => `<figure>${img(r, '')}<figcaption>${c}</figcaption></figure>`).join('')}</div>`;

// ---------- layout ----------
const icon = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  yt: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.8a1 1 0 0 0 1-.8L21 8H6.4"/><circle cx="9.5" cy="20" r="1.2"/><circle cx="17.5" cy="20" r="1.2"/></svg>',
};

// Editors can delete pages in the CMS. Menu entries pointing at a page that no longer exists are dropped
// (with a warning) instead of becoming dead links that would fail the link check and block the deploy.
for (const n of NAV) for (const g of n.groups || []) {
  g.items = g.items.filter(([s]) => pages[s] || console.warn(`WARN menu: "${n.label} › ${g.title}" entry "${s}" dropped (page deleted in the CMS${ROUTES.active[s] ? ', old address redirects' : ''})`));
}
const NAV_ALL = [...NAV.slice(0, 3), { label: 'Videos', href: 'videos/' }, ...NAV.slice(3)];

function header(active) {
  const nav = NAV_ALL.map((n, i) => {
    if (n.href) return `<li><a class="nav__link${active === n.href ? ' is-active' : ''}" href="${url(n.href)}">${n.label}</a></li>`;
    const panel = n.groups.map(g => `<div class="mega__group"><p class="mega__title mono">${g.title}</p><ul>${g.items.map(([s, l]) => `<li><a href="${pageUrl(s)}"${active === s ? ' aria-current="page"' : ''}>${l}</a></li>`).join('')}</ul></div>`).join('');
    const on = n.groups.some(g => g.items.some(([s]) => s === active));
    return `<li class="has-mega"><button class="nav__link${on ? ' is-active' : ''}" aria-expanded="false" aria-controls="mega-${i}">${n.label}${icon.chev}</button><div class="mega" id="mega-${i}"><div class="mega__inner">${panel}</div></div></li>`;
  }).join('');
  return `<a class="skip" href="#main">Skip to content</a>
${PROD ? '' : `<div class="preview-bar" role="note"><span class="mono">Design preview</span> Not the live site · ads shown as placeholders · hidden from Google</div>`}
<header class="site-header"><div class="wrap site-header__row">
  <a class="brand" href="${url('')}" aria-label="Paul Cee Metal Detecting, home"><span class="brand__mark" aria-hidden="true">PC</span><span class="brand__text"><span class="brand__name">Paul Cee</span><span class="brand__sub mono">Minelab Detexpert</span></span></a>
  <nav class="nav" aria-label="Main"><ul class="nav__list">${nav}</ul></nav>
  <div class="site-header__tools">
    <button class="icon-btn" type="button" data-open-search aria-label="Search the site">${icon.search}</button>
    <button class="icon-btn" type="button" data-theme-toggle aria-label="Switch colour theme"><span class="i-sun">${icon.sun}</span><span class="i-moon">${icon.moon}</span></button>
    <a class="btn btn--buy btn--sm hide-sm" href="${cmdUrl('/metal-detectors/minelab')}" rel="sponsored noopener" target="_blank">${icon.cart} Shop Crawfords MD</a>
    <button class="icon-btn nav-toggle" type="button" aria-expanded="false" aria-controls="mobile-nav" aria-label="Open menu"><span class="i-open">${icon.menu}</span><span class="i-close">${icon.close}</span></button>
  </div>
</div>
<div class="mobile-nav" id="mobile-nav" hidden><div class="wrap">
  ${NAV_ALL.map(n => n.href ? `<a class="mobile-nav__top" href="${url(n.href)}">${n.label}</a>` : `<details><summary class="mobile-nav__top">${n.label}${icon.chev}</summary>${n.groups.map(g => `<p class="mega__title mono">${g.title}</p><ul>${g.items.map(([s, l]) => `<li><a href="${pageUrl(s)}">${l}</a></li>`).join('')}</ul>`).join('')}</details>`).join('')}
  <a class="btn btn--buy" href="${cmdUrl('/metal-detectors/minelab')}" rel="sponsored noopener" target="_blank">${icon.cart} Shop Crawfords MD</a>
</div></div>
</header>
<dialog class="search" aria-label="Search">
  <form method="dialog" class="search__box" role="search"><label for="q" class="visually-hidden">Search articles, guides and videos</label>${icon.search}<input id="q" type="search" placeholder="Search settings, detectors, videos…" autocomplete="off"><button class="icon-btn" value="close" aria-label="Close search">${icon.close}</button></form>
  <ul class="search__results" aria-live="polite"></ul>
</dialog>`;
}

function footer() {
  const cols = NAV.filter(n => n.groups).slice(0, 3).map(n => `<div><p class="footer__h mono">${n.label}</p><ul>${n.groups.flatMap(g => g.items).slice(0, 7).map(([s, l]) => `<li><a href="${pageUrl(s)}">${l}</a></li>`).join('')}</ul></div>`).join('');
  return `<footer class="site-footer">
  <div class="wrap">
    <div class="discount"><div class="discount__brand">${img(BRAND.crawfordsBlue, 'Crawfords Metal Detectors', { cls: 'logo-chip' })}<div><p class="mono discount__k">Reader discount</p><p class="discount__h">Save on accessories at ${esc(DISCOUNT.where)} with code <button type="button" class="code" data-copy="${esc(DISCOUNT.code)}" aria-label="Copy code ${esc(DISCOUNT.code)}">${esc(DISCOUNT.code)}</button></p><p class="discount__t">${esc(DISCOUNT.terms)}</p></div></div><a class="btn btn--buy" href="${cmdUrl('/')}" rel="sponsored noopener" target="_blank">Shop at Crawfords MD ${icon.ext}</a></div>
    <div class="footer__grid">
      <div class="footer__brand"><a class="brand brand--footer" href="${url('')}"><span class="brand__mark" aria-hidden="true">PC</span><span class="brand__text"><span class="brand__name">Paul Cee</span><span class="brand__sub mono">Minelab Detexpert</span></span></a><p class="footer__tag">${esc(TAGLINE)}</p><p>Official Minelab Detexpert and Crawfords Metal Detectors ambassador, sharing settings, reviews and finds from UK beaches and fields.</p>
      <p class="footer__social"><a href="${YT.subscribeUrl}" rel="noopener" target="_blank">${icon.yt} YouTube</a> <a href="${url('videos/')}">Videos</a> <a href="${pageUrl('social-sites')}">Newsletter</a> <a href="${pageUrl('contact')}">Contact</a></p>
      <div class="footer__partners">${img(BRAND.minelab, 'Minelab', { cls: 'logo--light' })}${img(BRAND.detexpertShield, 'Minelab Detexpert')}${img(BRAND.crawfordsBlue, 'Crawfords Metal Detectors', { cls: 'logo--light' })}${img(BRAND.coiltek, 'Coiltek', { cls: 'logo--light' })}${img(BRAND.swagier, 'Swagier Sand Scoops', { cls: 'logo--light' })}</div></div>
      ${cols}
    </div>
    <p class="footer__disclosure"><strong>Affiliate disclosure.</strong> ${esc(DISCLOSURE)}</p>
    <div class="footer__legal"><span>© <span id="fy">${new Date().getFullYear()}</span> Paul Cee Metal Detecting · Loxley Media<script>document.getElementById("fy").textContent=new Date().getFullYear()</script></span><span><a href="${pageUrl('privacy')}">Privacy &amp; cookies</a> · <a href="${pageUrl('links')}">Useful links</a> · <a href="${url('blog/')}">Blog</a></span></div>
  </div>
</footer>`;
}

function head({ seo = {}, title, description, canonical, legacy, ogImage, jsonld = [], extra = '' }) {
  const t = seo.title || title; const d = seo.description || description || '';
  const og = seo.og || {}; const tw = seo.twitter || {};
  const ogImg = og.image || ogImage || `${ORIGIN}/images/2026-thumb.jpg`;
  // In production the canonical is the new address; structured data copied from the old site still names the
  // old address, so swap it for the canonical there too.
  let ldJson = jsonld.length ? fixOrigin(JSON.stringify(jsonld.length === 1 ? jsonld[0] : jsonld)) : '';
  if (ldJson && PROD && legacy && legacy !== canonical) ldJson = ldJson.split(legacy).join(canonical);
  const ld = ldJson ? `<script type="application/ld+json">${ldJson}</script>` : '';
  // Site-wide codes from Settings; a per-page code carried over from the old site's export still wins on that page
  const v = { ...VERIFICATION, ...Object.fromEntries(Object.entries(seo.verification || {}).filter(([, x]) => x)) };
  return `<!doctype html><html lang="en-GB"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t)}</title>
<meta name="description" content="${esc(d)}">${seo.keywords ? `\n<meta name="keywords" content="${esc(seo.keywords)}">` : ''}
${PROD ? `<meta name="robots" content="${esc(seo.robots || 'index, follow')}">` : '<meta name="robots" content="noindex, nofollow">'}
<link rel="canonical" href="${esc(fixOrigin(canonical))}">
<meta property="og:type" content="${esc(og.type || 'website')}"><meta property="og:title" content="${esc(og.title || t)}"><meta property="og:description" content="${esc(og.description || d)}"><meta property="og:image" content="${esc(fixOrigin(ogImg))}"><meta property="og:url" content="${esc(fixOrigin(canonical))}"><meta property="og:site_name" content="Paul Cee Metal Detecting"><meta property="og:locale" content="en_GB">
<meta name="twitter:card" content="${esc(tw.card || 'summary_large_image')}"><meta name="twitter:title" content="${esc(tw.title || og.title || t)}"><meta name="twitter:description" content="${esc(tw.description || d)}"><meta name="twitter:image" content="${esc(fixOrigin(tw.image || ogImg))}">
${PROD && v.google ? `<meta name="google-site-verification" content="${esc(v.google)}">` : ''}${PROD && v.bing ? `<meta name="msvalidate.01" content="${esc(v.bing)}">` : ''}${PROD && v.norton ? `<meta name="norton-safeweb-site-verification" content="${esc(v.norton)}">` : ''}
<meta name="theme-color" content="#e1261c">
<link rel="icon" href="${url('img/favImage_t3jspbgt.webp')}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preconnect" href="https://i.ytimg.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&family=Zilla+Slab:wght@600;700&display=swap">
<link rel="stylesheet" href="${url('assets/site.css')}">
<script>try{var t=localStorage.getItem('pc-theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
${PROD ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE}" crossorigin="anonymous"></script>
<script async src="https://www.googletagmanager.com/gtag/js?id=${GA4}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${GA4}');</script>` : ''}
${ld}${extra}
</head>`;
}

function doc(opts, body, active) {
  return `${head(opts)}<body>${header(active)}<main id="main">${body}</main>${footer()}<script>window.PC_BASE=${JSON.stringify(BASE)}</script><script src="${url('assets/site.js')}" defer></script></body></html>`;
}

const crumbs = items => `<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="${url('')}">Home</a></li>${items.map(([h, l], i) => i === items.length - 1 ? `<li aria-current="page">${esc(l)}</li>` : `<li><a href="${h}">${esc(l)}</a></li>`).join('')}</ol></nav>`;

const postCard = (p, { size = '' } = {}) => {
  const cover = p.cover && RES.resolve(p.cover) ? img(p.cover, p.title, { cls: 'card__img' }) : p.heroVideo ? `<img class="card__img" src="${ytThumb(p.heroVideo)}" alt="" loading="lazy" width="480" height="360">` : `<div class="card__img card__img--blank" aria-hidden="true"><span class="mono">${esc(p.topic.label)}</span></div>`;
  return `<article class="card ${size}" data-topic="${p.topic.key}"><a class="card__link" href="${url(`blog/${p.slug}/`)}"><div class="card__media">${cover}${p.heroVideo ? '<span class="badge badge--video">Video</span>' : ''}</div><div class="card__body"><p class="card__meta mono">${esc(p.topic.label)} · ${fmtDate(p.datePublished)}</p><h3 class="card__title">${esc(p.title)}</h3>${size === 'card--lg' ? `<p class="card__excerpt">${esc(strip(p.summary).slice(0, 160))}</p>` : ''}</div></a></article>`;
};

function watchSection(re, heading, groupKey) {
  const vs = vidsFor(re, 4); if (vs.length < 2) return '';
  return `<section class="watch" aria-labelledby="watch-h"><div class="wrap"><div class="section__head section__head--row"><div><p class="eyebrow mono">On YouTube</p><h2 id="watch-h">${esc(heading)}</h2></div><a class="btn btn--ghost" href="${url('videos/')}#${groupKey}">All videos ${icon.arrow}</a></div><div class="vids">${vs.map(vidCard).join('')}</div></div></section>`;
}

const fmtRange = e => { const s = fmtDate(e.start), en = e.end && e.end !== e.start ? fmtDate(e.end) : ''; return en ? `${s} – ${en}` : s; };
// Event links: only http(s) and mailto; Crawfords links get the tracking ID and are marked sponsored.
const eventLink = link => {
  const s = String(link || '').trim();
  if (/^mailto:/i.test(s)) return `<a class="btn btn--sm" href="${esc(s)}">Details &amp; tickets ${icon.ext}</a>`;
  if (!/^https?:\/\//i.test(s)) return '';
  const c = crawfords(s);
  return `<a class="btn btn--sm" href="${esc(c || s)}" rel="${c ? 'sponsored noopener' : 'noopener'}" target="_blank">Details &amp; tickets ${icon.ext}</a>`;
};
const eventCard = e => `<article class="event">${e.image ? img(e.image, e.name, { cls: 'event__img' }) : ''}<div class="event__body"><p class="mono event__date">${esc(fmtRange(e))}${e.venue ? ` · ${esc(e.venue)}` : ''}</p><h3 class="event__name">${esc(e.name)}</h3>${e.description ? `<p>${esc(String(e.description).replace(/<[^>]+>/g, '')).trim().replace(/\s*\n+\s*/g, '<br>')}</p>` : ''}${eventLink(e.link)}</div></article>`;
const eventsBlock = () => EVENTS.upcoming.length ? `<section class="events" aria-labelledby="ev-h"><h2 id="ev-h">Upcoming rallies &amp; events</h2><div class="events__list">${EVENTS.upcoming.map(eventCard).join('')}</div></section>` : '';

// ---------- pages ----------
function writeFile(rel, html) { const f = path.join(DIST, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html); }

function renderHome() {
  const r = pages.index;
  const hubCards = HUBS.map(h => { const p = pages[h.slug]; const im = h.img || (p && firstImage(p)); return `<a class="hub" href="${pageUrl(h.slug)}"><div class="hub__media">${im ? img(im, `Minelab ${h.name} settings and user guide`) : ''}</div><div class="hub__body"><p class="mono hub__tag">${h.tag}</p><h3 class="hub__name">${h.name}</h3><p>${h.blurb}</p><span class="hub__go">Guide &amp; settings ${icon.arrow}</span></div></a>`; }).join('');
  const latest = posts.slice(0, 7);
  const body = `
<section class="hero"><div class="hero__bg" aria-hidden="true"></div><div class="wrap hero__grid">
  <div class="hero__copy">
    <div class="hero__badges"><span class="detexpert">${img(BRAND.detexpertShield, '')}<span><span class="mono">Official</span>Minelab Detexpert &amp; field tester</span></span><span class="detexpert">${img(BRAND.crawfordsBlue, '', { cls: 'badge-logo' })}<span><span class="mono">Ambassador</span>Crawfords Metal Detectors</span></span></div>
    <h1 class="hero__h1">${esc(HOME.h1)}</h1>
    <p class="hero__sub">${esc(HOME.sub)}</p>
    <div class="hero__ctas"><a class="btn btn--lg" href="#detectors">${HOME.primary[1]} ${icon.arrow}</a><a class="btn btn--ghost btn--lg" href="${url(HOME.secondary[0])}">${icon.yt} ${HOME.secondary[1]}</a></div>
    <dl class="proof"><div><dt>${YT.stats.views}</dt><dd>YouTube views</dd></div><div><dt>${YT.stats.videos}</dt><dd>detecting videos</dd></div><div><dt>${posts.length}</dt><dd>articles &amp; field reports</dd></div></dl>
  </div>
  <figure class="hero__photo hero__photo--left">${img(HOME.photo && RES.resolve(HOME.photo) ? HOME.photo : 'photos/paul-beach-minelab.jpg', 'Paul Cee metal detecting on a UK beach with a Minelab detector', { eager: true, sizes: '(min-width: 900px) 40vw, 100vw' })}${img(BRAND.detexpertShield, 'Minelab Detexpert', { cls: 'hero__shield' })}<figcaption class="mono">Paul Cee · Minelab Detexpert</figcaption></figure>
</div></section>

<section class="creds" aria-label="Partners"><div class="wrap creds__row"><p class="creds__label"><span class="mono">Brands Paul works with</span></p><div class="creds__logos">${img(BRAND.minelab, 'Minelab', { cls: 'logo--tall' })}${img(BRAND.detexpertWord, 'Minelab Detexpert', { cls: '' })}${img(BRAND.crawfordsBlue, 'Crawfords Metal Detectors', { cls: 'logo--wide' })}${img(BRAND.coiltek, 'Coiltek')}${img(BRAND.swagier, 'Swagier Sand Scoops', { cls: 'logo--wide' })}</div></div></section>

<section class="section" id="detectors" aria-labelledby="det-h"><div class="wrap">
  <div class="section__head section__head--photo"><div><p class="eyebrow mono">Find your detector</p><h2 id="det-h">Settings and user guides by detector</h2><p class="section__lede">Pick your machine for Paul’s set-up guides, beach and field settings, and the coils that suit it.</p></div>${img('photos/paul-vanquish-screen.jpg', '', { cls: 'section__photo' })}</div>
  <div class="hubs">${hubCards}</div>
  <p class="more-links mono">Also: <a href="${pageUrl('minelab-pro-find')}">Pro-Find pinpointers</a> · <a href="${pageUrl('manticore-settings')}">Manticore settings</a> · <a href="${pageUrl('minelab-vanquish-60-settings')}">Vanquish 60 settings</a> · <a href="${pageUrl('manticore-m8-vs-m9-coil')}">M8 vs M9 coil</a></p>
</div></section>

<section class="section section--tint" aria-labelledby="vid-h"><div class="wrap">
  <div class="section__head section__head--row"><div><p class="eyebrow mono">Training videos</p><h2 id="vid-h">Recent videos</h2><p class="section__lede">${YT.stats.videos} videos on Paul’s channel: settings walk-throughs, coil tests and beach sessions.</p></div><a class="btn btn--ghost" href="${url('videos/')}">Browse the video library ${icon.arrow}</a></div>
  <figure class="vid-banner">${img('photos/paul-park-video.jpg', '')}<figcaption class="mono">Filmed in the field · settings explained step by step</figcaption></figure>
  <div class="vids">${recent.slice(0, 8).map(vidCard).join('')}</div>
  <div class="playlists">${YT.groups.map(g => `<a class="chip" href="${url('videos/')}#${g.key}">${esc(g.title)} <span class="mono">${videos.filter(v => v.group === g.key).length}</span></a>`).join('')}<a class="chip" href="${YT.subscribeUrl}" rel="noopener" target="_blank">${icon.yt} Subscribe on YouTube</a></div>
</div></section>

<section class="section section--band" aria-labelledby="why-h"><div class="wrap">
  <div class="section__head"><p class="eyebrow mono">About the advice</p><h2 id="why-h">Tested in the field</h2></div>
  <div class="pillars-wrap"><div class="pillars">${HOME.pillars.map(p => `<div class="pillar"><span class="pillar__k mono">${p.k}</span><h3>${p.title}</h3><p>${p.body}</p></div>`).join('')}</div><figure class="pillars-photo">${img('photos/paul-field-detexpert.jpg', '')}<figcaption class="mono">Field testing for Minelab</figcaption></figure></div>
</div></section>

<section class="section shop" id="shop" aria-labelledby="shop-h"><div class="wrap">
  <div class="shop__head"><div><p class="eyebrow mono">Where Paul buys his gear</p><h2 id="shop-h">Buy from Crawfords Metal Detectors</h2><p>Crawfords is an authorised Minelab dealer with UK stock and free delivery over £50. These are affiliate links (see the disclosure in the footer). Paul’s reader discount applies to accessories.</p></div>${'<span class="shop__logo">' + img(BRAND.crawfordsBlue, 'Crawfords Metal Detectors') + '</span>'}</div>
  <div class="shop__grid">${SHOP_CATS.map(c => `<div class="shop-tile"><h3>${esc(c.name)}</h3><p>${esc(c.blurb)}</p><div class="shop-tile__links"><a class="btn btn--white btn--sm" href="${cmdUrl(c.path)}" rel="sponsored noopener" target="_blank">Shop at Crawfords ${icon.ext}</a>${pages[c.guide] ? `<a class="shop-tile__guide" href="${pageUrl(c.guide)}">Paul’s guide →</a>` : ''}</div></div>`).join('')}</div>
  <p class="shop__code">Use code <button type="button" class="code" data-copy="${esc(DISCOUNT.code)}">${esc(DISCOUNT.code)}</button> at checkout for a discount on accessories. ${esc(DISCOUNT.terms)}</p>
</div></section>

<section class="section" aria-labelledby="start-h"><div class="wrap">
  <div class="section__head"><p class="eyebrow mono">Start here</p><h2 id="start-h">Pick a starting point</h2></div>
  <div class="paths">${HOME.paths.map((p, i) => `<a class="path" href="${/\/$/.test(p.href) ? url(p.href) : pageUrl(p.href)}"><span class="path__n mono">0${i + 1}</span><h3>${p.label}</h3><p>${p.body}</p><span class="path__go">${p.cta} ${icon.arrow}</span></a>`).join('')}</div>
</div></section>

<section class="section section--tint" aria-labelledby="latest-h"><div class="wrap">
  <div class="section__head section__head--row"><div><p class="eyebrow mono">From the blog</p><h2 id="latest-h">Latest settings, reviews &amp; finds</h2></div><a class="btn btn--ghost" href="${url('blog/')}">All ${posts.length} articles ${icon.arrow}</a></div>
  <div class="latest">${postCard(latest[0], { size: 'card--lg' })}${latest.slice(1).map(p => postCard(p)).join('')}</div>
</div></section>


<section class="section section--dark" aria-labelledby="rally-h"><div class="wrap split split--rev">
  <figure class="rally-photo">${img('images/DSC00062-copy.jpg', 'Paul Cee helping a detectorist with settings at a metal detecting rally')}</figure>
  <div><p class="eyebrow mono">Rallies &amp; events</p><h2 id="rally-h">Find Paul at a rally</h2><p>At rallies Paul sets up test lanes where you can try the latest Minelab machines and ask about your settings. Bring your own detector.</p>
  ${EVENTS.upcoming.length ? `<ul class="ticks">${EVENTS.upcoming.slice(0, 3).map(e => `<li><strong>${esc(fmtRange(e))}</strong>&nbsp;${esc(e.name)}${e.venue ? `, ${esc(e.venue)}` : ''}</li>`).join('')}</ul>` : ''}
  <ul class="ticks"><li><a href="${pageUrl('detecting-rallies')}">Detecting Events</a></li><li><a href="${pageUrl('minelab-500-rally')}">The Minelab 500 Rally</a></li><li><a href="${pageUrl('detectival')}">Detectival</a></li></ul>
  <div class="newsletter"><h3>${HOME.newsletter.heading}</h3><p>${HOME.newsletter.body}</p><a class="btn btn--ghost" href="${LINKS.newsletter}" rel="sponsored noopener" target="_blank">Join the Crawfords mailing list ${icon.ext}</a></div></div>
</div></section>`;
  writeFile('index.html', doc({ seo: r.seo, canonical: PROD ? `${ORIGIN}/` : r.liveUrl, legacy: r.liveUrl, jsonld: r.seo.jsonld }, body, ''));
}

function renderVideos() {
  const groups = YT.groups.map(g => ({ ...g, list: videos.filter(v => v.group === g.key).sort((a, b) => (a.recent ?? 9e9) - (b.recent ?? 9e9)) })).filter(g => g.list.length);
  const body = `
<div ${photoHead('photos/paul-park-video.jpg')}><div class="wrap">${crumbs([['', 'Videos']])}
  <p class="eyebrow mono">Paul Cee on YouTube</p>
  <h1 class="page-title">Metal detecting video library</h1>
  <p class="page-lede">Settings walk-throughs, coil tests, beach sessions and beginner guides, filmed in the field by Paul. Sorted by detector.</p>
  <dl class="stats"><div><dt>${YT.stats.videos}</dt><dd>videos on the channel</dd></div><div><dt>${YT.stats.subscribers}</dt><dd>subscribers</dd></div><div><dt>${YT.stats.views}</dt><dd>views</dd></div></dl>
  <div class="playlists">${groups.map(g => `<a class="chip" href="#${g.key}">${esc(g.title)} <span class="mono">${g.list.length}</span></a>`).join('')}<a class="chip" href="${YT.subscribeUrl}" rel="noopener" target="_blank">${icon.yt} Subscribe</a></div>
</div></div>
<div class="wrap">
${groups.map(g => `<section class="vid-group" id="${g.key}" aria-labelledby="vg-${g.key}"><div class="vid-group__head"><h2 id="vg-${g.key}">${esc(g.title)}</h2>${g.hub && pages[g.hub] ? `<a href="${pageUrl(g.hub)}">Read the ${esc(g.title)} guide →</a>` : ''}</div><div class="vids" data-paginate="8">${g.list.map(vidCard).join('')}</div><p class="load-more-row"><button class="btn btn--ghost" type="button" data-load-more hidden>Show more videos</button></p></section>`).join('')}
  <p class="more-links">Showing ${videos.length} videos from Paul’s playlists and latest uploads. <a href="${YT.channelUrl}/videos" rel="noopener" target="_blank">See all ${YT.stats.videos} on YouTube ${icon.ext}</a></p>
</div>`;
  writeFile('videos/index.html', doc({ seo: { title: 'Metal Detecting Videos & Minelab Tutorials | Paul Cee', description: `Paul Cee's metal detecting video library: Minelab Manticore, Equinox, Vanquish and X-Terra tutorials, settings and beach detecting sessions. ${YT.stats.videos} videos.` }, canonical: `${ORIGIN}/videos/` }, body, 'videos/'));
}

function renderPage(r) {
  if (r.slug === 'index') return;
  const toc = [];
  const h1 = r.h1 || strip(r.seo.title);
  const content = renderBlocks(r.blocks, { toc });
  const group = NAV.find(n => n.groups && n.groups.some(g => g.items.some(([s]) => s === r.slug)));
  const related = group ? group.groups.flatMap(g => g.items).filter(([s]) => s !== r.slug).slice(0, 6) : [];
  // Posts in the catch-all "Detecting" topic are related to nothing in particular, so they never appear here.
  const pageTopic = topicOf({ category: '', title: `${h1} ${r.seo.title}`, slug: r.slug, topicKey: null });
  const relPosts = posts.filter(p => p.topic.key !== 'detecting'
    && (p.topic.key === pageTopic.key
      || r.slug.includes(p.topic.key.replace('minelab-', ''))
      || (p.topic.key.startsWith('minelab-') && r.slug.includes(p.topic.key.split('-').pop())))).slice(0, 4);
  const text = `${h1} ${r.seo.title}`;
  const gear = productsFor(text, 3);
  const ytGroup = YT.groups.find(g => g.hub === r.slug) || YT.groups.find(g => g.key !== 'more' && g.re.test(text));
  const body = `
<div ${r.slug === 'about-us' ? photoHead('photos/paul-drone-beach.jpg') : 'class="page-head"'}><div class="wrap">${crumbs([...(group?.label === 'Detectors' ? [[url('') + '#detectors', 'Detectors']] : []), ['', h1]])}
  <h1 class="page-title">${esc(h1)}</h1>${r.seo.description ? `<p class="page-lede">${esc(r.seo.description)}</p>` : ''}
  ${r.affiliateLinks.length || gear.length ? `<p class="disclosure-inline"><span class="mono">Affiliate links</span> Product links go to Crawfords Metal Detectors and earn Paul a commission at no extra cost to you. <a href="#disclosure">Details below</a>.</p>` : ''}
</div></div>
<div class="wrap layout">
  <article class="prose">${r.showEvents ? eventsBlock() : ''}${content}${r.slug === 'about-us' ? gallery() : ''}
    ${gear.length ? `<div class="gear-strip"><h2>Gear mentioned in this guide (Crawfords MD)</h2><div class="gear-strip__grid">${gear.map(p => productBox(p)).join('')}</div></div>` : ''}
  </article>
  <aside class="sidebar">
    ${toc.length > 3 ? `<nav class="side-card toc" aria-label="On this page"><p class="mono side-card__k">On this page</p><ol>${toc.filter(t => t.level === 'h2' || toc.filter(x => x.level === 'h2').length < 3).slice(0, 12).map(t => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ol></nav>` : ''}
    ${buyAside(text, r.affiliateLinks.map(crawfords).find(Boolean))}
    ${paulCard()}
    ${related.length ? `<nav class="side-card" aria-label="Related guides"><p class="mono side-card__k">More in ${group.label}</p><ul class="side-list">${related.map(([s, l]) => `<li><a href="${pageUrl(s)}">${l}</a></li>`).join('')}</ul></nav>` : ''}
  </aside>
</div>
${ytGroup && ytGroup.key !== 'more' ? watchSection(ytGroup.re, `Paul’s ${ytGroup.title} videos`, ytGroup.key) : ''}
${relPosts.length ? `<section class="section section--tint"><div class="wrap"><div class="section__head"><p class="eyebrow mono">From the blog</p><h2>Related articles</h2></div><div class="grid-4">${relPosts.map(p => postCard(p)).join('')}</div></div></section>` : ''}
<div id="disclosure"></div>`;
  writeFile(`${r.slug}/index.html`, doc({ seo: r.seo, canonical: PROD ? `${ORIGIN}/${r.slug}/` : r.liveUrl, legacy: r.liveUrl, jsonld: r.seo.jsonld }, body, r.slug));
}

// Render content blocks -> HTML, collecting headings for a table of contents
function renderBlocks(blocks, { toc = [] } = {}) {
  let out = ''; const used = new Set();
  const hid = t => { let id = slugify(t) || 'section'; while (used.has(id)) id += '-2'; used.add(id); return id; };
  for (const b of blocks) {
    switch (b.t) {
      case 'h2': case 'h3': case 'h4': {
        const tag = b.t; const text = strip(b.html); const id = hid(text);
        if (tag !== 'h4') toc.push({ id, text, level: tag });
        out += `<${tag} id="${id}">${links(b.html)}</${tag}>`; break;
      }
      case 'p': out += `<p>${links(b.html)}</p>`; break;
      case 'figure': {
        // The image title (set in the editor's image dialog) is shown as a caption under the picture, not as a tooltip
        const caps = []; const raw = b.html.replace(/<img\b[^>]*\btitle="([^"]*)"[^>]*>/g, tag => { const t = tag.match(/\btitle="([^"]*)"/)[1]; if (t.trim()) caps.push(t); return tag.replace(/\s*\btitle="[^"]*"/, ''); });
        const h = links(raw); const ws = [...h.matchAll(/max-width:min\(100%,(\d+)px\)/g)].map(m => +m[1]);
        out += `<figure${ws.length && Math.max(...ws) <= 180 ? ' class="fig--small"' : ''}>${h}${caps.length ? `<figcaption>${[...new Set(caps)].join(' · ')}</figcaption>` : ''}</figure>`; break;
      }
      case 'cta': out += `<p class="cta-row">${links(b.html).replace(/class="aff"/, 'class="btn btn--buy"')}</p>`; break;
      case 'ul': case 'ol': out += `<${b.t}>${b.items.map(i => `<li>${links(i)}</li>`).join('')}</${b.t}>`; break;
      case 'table': out += `<div class="table-wrap"><table>${b.rows.map((r, i) => `<tr>${r.map(c => i === 0 ? `<th>${links(c)}</th>` : `<td>${links(c)}</td>`).join('')}</tr>`).join('')}</table></div>`; break;
      case 'video': out += video(b.id, b.title); break;
      case 'embed': out += `<div class="embed"><iframe src="${esc(b.src)}" loading="lazy" title="Embedded form" height="${Math.min(+b.height || 600, 1200)}"></iframe></div>`; break;
      // HTML pasted into an "HTML" code block in the editor: shown in a sandboxed frame (its scripts run, but
      // sealed off from this page), so maps and widgets work without giving content access to the site.
      case 'htmlembed': out += `<div class="embed embed--html"><iframe srcdoc="${esc(b.html)}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" loading="lazy" title="Embedded content" height="${Math.min(+b.height || 600, 1200)}"></iframe></div>`; break;
      case 'ad': out += ad(b.slot); break;
      case 'raw': out += links(b.html); break;
      case 'product': { const pr = PRODUCTS.find(x => x.key === b.key); if (pr) out += productBox(pr, true); break; }
      case 'contactform': out += contactForm(); break;
    }
  }
  return out;
}

// Contact form. With FORM_KEY set (a Web3Forms access key, safe to publish) the form posts to Web3Forms, which
// emails Paul and sends the visitor back to the contact page with #sent. Without it the form is preview-only.
const FORM_KEY = process.env.FORM_KEY || '';
const contactForm = () => `<form class="form" ${FORM_KEY ? `action="https://api.web3forms.com/submit" method="POST"` : `onsubmit="event.preventDefault();this.querySelector('.form__note').hidden=false"`}>
  ${FORM_KEY ? `<input type="hidden" name="access_key" value="${esc(FORM_KEY)}"><input type="hidden" name="subject" value="New message from paulcee.co.uk"><input type="hidden" name="from_name" value="paulcee.co.uk contact form"><input type="hidden" name="redirect" value="${ORIGIN}/contact/#sent"><input type="checkbox" name="botcheck" class="visually-hidden" tabindex="-1" autocomplete="off">` : ''}
  <div class="field"><label for="cf-name">Your name</label><input id="cf-name" name="name" autocomplete="name" required></div>
  <div class="field"><label for="cf-email">Email address</label><input id="cf-email" name="email" type="email" autocomplete="email" required></div>
  <div class="field"><label for="cf-msg">How can Paul help?</label><textarea id="cf-msg" name="message" rows="5" required></textarea><p class="hint">Detector set-up questions, rally enquiries or collaborations.</p></div>
  <button class="btn" type="submit">Send message</button>
  ${FORM_KEY ? `<p class="form__note" role="status" hidden>Thanks, your message is on its way to Paul.</p><script>if(location.hash==='#sent'){var n=document.currentScript.previousElementSibling;n.hidden=false;n.scrollIntoView()}</script>` : `<p class="form__note" role="status" hidden>Preview only. On launch this form will deliver to Paul’s inbox.</p>`}
</form>`;

function renderPost(p, i) {
  const toc = [];
  const content = renderBlocks(p.blocks, { toc });
  const related = posts.filter(x => x !== p && x.topic.key === p.topic.key).slice(0, 3);
  const recentPosts = posts.filter(x => x !== p).slice(0, 5);
  const prev = posts[i + 1], next = posts[i - 1];
  const hero = p.heroVideo ? video(p.heroVideo, p.title) : '';
  const text = `${p.title} ${p.category}`;
  const gear = productsFor(text, 2);
  const body = `
<div class="page-head page-head--post"><div class="wrap wrap--narrow">${crumbs([[url('blog/'), 'Blog'], [url(`blog/topic/${p.topic.key}/`), p.topic.label], ['', p.title]])}
  <p class="eyebrow mono"><a href="${url(`blog/topic/${p.topic.key}/`)}">${esc(p.topic.label)}</a></p>
  <h1 class="page-title">${esc(p.title)}</h1>
  <div class="byline">${img(BRAND.paulPhoto, '', { cls: 'byline__avatar' })}<div><p class="byline__name">By <a href="${pageUrl('about-us')}">${esc(p.author)}</a> · Minelab Detexpert</p><p class="byline__meta mono"><time datetime="${esc(p.datePublished)}">${fmtDate(p.datePublished)}</time>${p.readTime ? ` · ${p.readTime} min read` : ''}${p.category ? ` · ${esc(p.category)}` : ''}</p></div></div>
</div></div>
<div class="wrap layout layout--post">
  <article class="prose">
    ${p.affiliateLinks.length || gear.length ? `<p class="disclosure-inline"><span class="mono">Affiliate links</span> Product links go to Crawfords Metal Detectors and earn Paul a commission at no extra cost to you.</p>` : ''}
    ${hero}${content}
    ${gear.length ? `<div class="gear-strip"><h2>Gear mentioned in this article (Crawfords MD)</h2><div class="gear-strip__grid">${gear.map(x => productBox(x)).join('')}</div></div>` : ''}
    <div class="author-box">${img(BRAND.paulPhoto, 'Paul Cee', { cls: 'author-box__img' })}<div><p class="mono side-card__k">About the author</p><p class="author-box__name">Paul Cee</p><p>Minelab Detexpert, field tester and Crawfords Metal Detectors ambassador. Paul posts a new detecting video most weeks and prefers the beach. The finds are younger, but old coins tend to come out in better condition.</p><p><a href="${pageUrl('about-us')}">More about Paul</a> · <a href="${url('videos/')}">Videos</a> · <a href="${YT.subscribeUrl}" rel="noopener" target="_blank">YouTube</a></p></div></div>
    <nav class="post-nav" aria-label="More posts">${prev ? `<a href="${url(`blog/${prev.slug}/`)}"><span class="mono">← Older</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a class="post-nav__next" href="${url(`blog/${next.slug}/`)}"><span class="mono">Newer →</span>${esc(next.title)}</a>` : ''}</nav>
  </article>
  <aside class="sidebar">
    ${buyAside(text, p.affiliateLinks.map(crawfords).find(Boolean))}
    ${paulCard()}
    <nav class="side-card" aria-label="Recent posts"><p class="mono side-card__k">Recent posts</p><ul class="side-list">${recentPosts.map(x => `<li><a href="${url(`blog/${x.slug}/`)}">${esc(x.title)}</a></li>`).join('')}</ul></nav>
    ${ad(BLOG_SLOT, 'blog sidebar')}
  </aside>
</div>
${related.length ? `<section class="section section--tint"><div class="wrap"><div class="section__head"><p class="eyebrow mono">${esc(p.topic.label)}</p><h2>Keep reading</h2></div><div class="grid-3">${related.map(x => postCard(x)).join('')}</div></div></section>` : ''}`;
  writeFile(`blog/${p.slug}/index.html`, doc({ seo: { ...p.seo, og: { ...p.seo.og, type: 'article' } }, canonical: PROD ? `${ORIGIN}/blog/${p.slug}/` : p.liveUrl, legacy: p.liveUrl, jsonld: p.seo.jsonld.flat() }, body, 'blog/'));
}

function renderBlogIndex(list, { topic } = {}) {
  const chips = `<div class="chips" role="list">${[{ key: '', label: 'All' }, ...TOPIC_LIST].map(t => { const on = (topic?.key || '') === t.key; const n = t.key ? posts.filter(p => p.topic.key === t.key).length : posts.length; return `<a role="listitem" class="chip${on ? ' is-on' : ''}"${topic ? '' : ` data-filter="${t.key}"`} href="${url(t.key ? `blog/topic/${t.key}/` : 'blog/')}"${on ? ' aria-current="page"' : ''}>${esc(t.label)} <span class="mono">${n}</span></a>`; }).join('')}</div>`;
  const body = `
<div ${photoHead('photos/paul-minelab-shirt-beach.jpg')}><div class="wrap">${crumbs(topic ? [[url('blog/'), 'Blog'], ['', topic.label]] : [['', 'Blog']])}
  <h1 class="page-title">${topic ? esc(topic.label) : 'The Paul Cee blog'}</h1>
  <p class="page-lede">${topic ? esc(TOPIC_DESC[topic.key] || `${list.length} articles on ${topic.label.toLowerCase()} from Paul Cee.`) : `Settings, reviews, field reports and finds. ${posts.length} articles since 2017.`}</p>
  ${chips}
</div></div>
<div class="wrap">
  <div class="grid-3 blog-grid" data-paginate="18"${topic ? '' : ' data-filterable'}>${list.map((p, i) => postCard(p, { size: i === 0 && !topic ? 'card--lg' : '' })).join('')}</div>
  <p class="blog-empty page-lede" hidden>No articles in this topic yet.</p>
  <p class="load-more-row"><button class="btn btn--ghost" type="button" data-load-more hidden>Show more articles</button></p>
  <div class="ad-index">${ad(BLOG_SLOT, 'blog index')}</div>
</div>`;
  const seo = topic ? { title: `${topic.label} | Paul Cee Metal Detecting Blog`, description: `${topic.label}: settings, reviews and field reports from Paul Cee, Minelab Detexpert.` } : { title: 'Blog | Paul Cee Metal Detecting', description: 'Metal detecting blog from Paul Cee: Minelab settings, detector and coil reviews, beach detecting tips and UK finds.' };
  writeFile(topic ? `blog/topic/${topic.key}/index.html` : 'blog/index.html', doc({ seo, canonical: `${ORIGIN}/blog/` }, body, 'blog/'));
}

// ---------- run ----------
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
fs.cpSync(path.join(ROOT, 'public'), DIST, { recursive: true });
fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'assets/site.css'), fs.readFileSync(path.join(ROOT, 'src/site.css'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'src/components.css'), 'utf8'));
fs.copyFileSync(path.join(ROOT, 'src/site.js'), path.join(DIST, 'assets/site.js'));

renderHome();
renderVideos();
Object.values(pages).forEach(renderPage);
posts.forEach(renderPost);
renderBlogIndex(posts);
TOPIC_LIST.forEach(t => renderBlogIndex(posts.filter(p => p.topic.key === t.key), { topic: t }));

// CMS admin (Sveltia): templated with the site URL and the current product list
const siteUrl = process.env.SITE_URL || (process.env.CNAME ? `https://${process.env.CNAME}` : BASE === '/' ? 'http://localhost:4173' : `https://ved9871.github.io${BASE.replace(/\/$/, '')}`);
fs.mkdirSync(path.join(DIST, 'admin'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'src/admin/index.html'), path.join(DIST, 'admin/index.html'));
fs.writeFileSync(path.join(DIST, 'admin/config.yml'), fs.readFileSync(path.join(ROOT, 'src/admin/config.yml'), 'utf8').replaceAll('__SITE_URL__', siteUrl));
fs.writeFileSync(path.join(DIST, 'admin/components.js'), fs.readFileSync(path.join(ROOT, 'src/admin/components.js'), 'utf8').replace('/*__PRODUCT_OPTIONS__*/[]', JSON.stringify(PRODUCTS.map(p => ({ label: p.name, value: p.key })))));
// Site tools page (backups, restore, access): plain HTML linking to the GitHub repo
{
  const repo = (fs.readFileSync(path.join(ROOT, 'src/admin/config.yml'), 'utf8').match(/^\s*repo:\s*(\S+)/m) || [])[1];
  if (!repo) throw new Error('src/admin/config.yml: backend.repo not found');
  fs.mkdirSync(path.join(DIST, 'admin/tools'), { recursive: true });
  fs.writeFileSync(path.join(DIST, 'admin/tools/index.html'), fs.readFileSync(path.join(ROOT, 'src/admin/tools.html'), 'utf8').replaceAll('__SITE_URL__', siteUrl).replaceAll('__REPO_URL__', `https://github.com/${repo}`));
}

// search index (guides, posts, videos)
const search = [
  ...Object.values(pages).filter(r => r.slug !== 'index').map(r => ({ t: r.h1 || strip(r.seo.title), u: pageUrl(r.slug), k: 'Guide' })),
  ...posts.map(p => ({ t: p.title, u: url(`blog/${p.slug}/`), k: p.topic.label, d: (p.datePublished || '').slice(0, 10) })),
  ...videos.map(v => ({ t: v.title, u: url('videos/') + '#' + v.group, k: 'Video' })),
];
fs.writeFileSync(path.join(DIST, 'assets/search.json'), JSON.stringify(search));
fs.writeFileSync(path.join(DIST, 'robots.txt'), PROD ? `User-agent: *\nDisallow: /admin\n\nSitemap: ${ORIGIN}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
if (process.env.CNAME) fs.writeFileSync(path.join(DIST, 'CNAME'), process.env.CNAME + '\n');
fs.writeFileSync(path.join(DIST, '404.html'), doc({ seo: { title: 'Page not found | Paul Cee' }, canonical: ORIGIN }, `<div class="page-head"><div class="wrap"><h1 class="page-title">Nothing detected here</h1><p class="page-lede">That page has moved or never existed. Try the <a href="${url('blog/')}">blog</a>, the <a href="${url('videos/')}">videos</a> or the <a href="${url('')}">home page</a>.</p></div></div>`, ''));

// redirect pages for removed slugs (GitHub Pages has no server redirects): meta refresh + canonical to the target
for (const [from, to] of Object.entries(ROUTES.active)) {
  const target = ROUTES.href(to), name = ROUTES.title(to);
  fs.mkdirSync(path.join(DIST, from), { recursive: true });
  fs.writeFileSync(path.join(DIST, from, 'index.html'), `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Moved: ${esc(name)}</title><meta name="robots" content="noindex"><link rel="canonical" href="${ORIGIN}/${to}/"><meta http-equiv="refresh" content="0; url=${esc(target)}"><script>location.replace(${JSON.stringify(target)})</script></head><body><p>This page has moved to <a href="${esc(target)}">${esc(name)}</a>.</p></body></html>`);
}

// redirect map + SEO inventory (docs/)
const rows = [['old_url', 'new_path', 'type']];
Object.values(pages).forEach(r => rows.push([r.liveUrl, r.slug === 'index' ? '/' : `/${r.slug}/`, 'page']));
posts.forEach(p => rows.push([p.liveUrl, `/blog/${p.slug}/`, 'post']));
for (const [from, to] of Object.entries(ROUTES.active)) {
  const metaRel = from.startsWith('blog/') ? `content/meta/posts/${from.slice(5)}.json` : `content/meta/pages/${from}.json`;
  const oldLive = fs.existsSync(path.join(ROOT, metaRel)) ? read(metaRel).liveUrl : '';
  const kind = from.startsWith('blog/') ? 'redirect (post removed)' : 'redirect (page removed)';
  if (oldLive) rows.push([oldLive, `/${to}/`, kind]);
  rows.push([`${ORIGIN}/${from}/`, `/${to}/`, kind]);
}
fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs/redirects.csv'), rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));

// ---------- production extras: sitemap, 301 redirects (Cloudflare Pages) ----------
if (PROD) {
  const today = new Date().toISOString().slice(0, 10);
  const indexable = r => !/noindex/i.test(r.seo.robots || '');
  const urls = [
    [`${ORIGIN}/`, today],
    ...Object.values(pages).filter(r => r.slug !== 'index' && indexable(r)).map(r => [`${ORIGIN}/${r.slug}/`, '']),
    [`${ORIGIN}/videos/`, today], [`${ORIGIN}/blog/`, today],
    ...TOPIC_LIST.map(t => [`${ORIGIN}/blog/topic/${t.key}/`, '']),
    ...posts.filter(indexable).map(p => [`${ORIGIN}/blog/${p.slug}/`, String(p.dateModified || p.datePublished || '').slice(0, 10)]),
  ];
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, m]) => `  <url><loc>${esc(u)}</loc>${m ? `<lastmod>${m}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);

  // IndexNow (Bing & co): publish the key and a hash of every indexable page, then submit whatever changed since the live build
  fs.writeFileSync(path.join(DIST, INDEXNOW_KEY + '.txt'), INDEXNOW_KEY);
  const pageState = Object.fromEntries(urls.map(([u]) => { const f = path.join(DIST, decodeURIComponent(new URL(u).pathname), 'index.html'); return [u, fs.existsSync(f) ? hashHtml(fs.readFileSync(f, 'utf8')) : '']; }));
  fs.writeFileSync(path.join(DIST, 'indexnow-state.json'), JSON.stringify(pageState));
  await notifyIndexNow({ origin: ORIGIN, key: INDEXNOW_KEY, state: pageState, branch: process.env.CF_PAGES_BRANCH, enabled: process.env.INDEXNOW !== '0' && !!process.env.CF_PAGES });

  // Old live addresses -> new paths. Keys keep the query string when the old address had one (the X5 blog used
  // /blog/?<slug>). Cloudflare Pages' _redirects file ignores query strings, so _worker.js handles everything.
  const map = {}, blog = {};
  for (const [oldUrl, newPath] of rows.slice(1)) {
    let u; try { u = new URL(oldUrl); } catch { continue; }
    if (u.origin !== ORIGIN) continue;
    const key = u.pathname + u.search;
    if (key !== '/' && key !== newPath) map[key] = newPath;
    const slug = /^\/blog\/?$/.test(u.pathname) && u.search.length > 1 ? decodeURIComponent(u.search.slice(1)).replace(/^slug=/, '').toLowerCase() : '';
    if (slug) blog[slug] = newPath;
  }
  for (const [from, to] of Object.entries(ROUTES.active)) if (from.startsWith('blog/')) blog[from.slice(5).toLowerCase()] = ROUTES.href(to);
  // The X5 site served pages as /slug.html or /slug.php; catch every variant, and bare /slug, for current and redirected pages
  const pageTargets = { ...Object.fromEntries(Object.keys(pages).filter(s => s !== 'index').map(s => [s, `/${s}/`])), ...Object.fromEntries(Object.entries(ROUTES.active).filter(([f]) => !f.includes('/')).map(([f, t]) => [f, ROUTES.href(t)])) };
  for (const [slug, target] of Object.entries(pageTargets)) for (const ext of ['.php', '.html', '.htm', '']) { const k = `/${slug}${ext}`; if (!(k in map) && k !== target) map[k] = target; }
  for (const k of ['/index.php', '/index.html', '/home.php', '/home.html']) map[k] = '/';
  fs.writeFileSync(path.join(DIST, '_redirects'), Object.entries(map).filter(([k]) => !k.includes('?')).map(([k, v]) => `${k} ${v} 301`).join('\n') + '\n');
  fs.writeFileSync(path.join(DIST, '_worker.js'), `// Generated by src/build.mjs: 301s from the old WebSite X5 addresses, apex -> www, then static assets.
const R = ${JSON.stringify(map)};
const RL = Object.fromEntries(Object.entries(R).map(([k, v]) => [k.toLowerCase(), v]));
const BLOG = ${JSON.stringify(blog)};
const WWW = ${JSON.stringify(new URL(ORIGIN).hostname)};
const PAGES = ${JSON.stringify(Object.keys(pages).filter(s => s !== 'index'))};
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.hostname === WWW.replace(/^www\\./, '') && WWW.startsWith('www.')) { u.hostname = WWW; return Response.redirect(u.href, 301); }
    const full = u.pathname + u.search;
    const hit = R[full] || RL[full.toLowerCase()] || R[u.pathname] || RL[u.pathname.toLowerCase()];
    if (hit) return Response.redirect(u.origin + hit, 301);
    if (/^\\/blog\\/?(index\\.php)?$/i.test(u.pathname) && u.search.length > 1) {
      let s = ''; try { s = decodeURIComponent(u.search.slice(1)); } catch { s = u.search.slice(1); }
      s = s.replace(/^slug=/, '').split(/[&=]/)[0].toLowerCase();
      return Response.redirect(u.origin + (BLOG[s] || '/blog/'), 301);
    }
    // Any other old-style page address (.php/.html) that search engines still hold: send it to the page whose
    // name matches best (e.g. metal-detecting-rallies.php -> /detecting-rallies/), otherwise to the home page.
    const old = u.pathname.match(/^\\/([a-z0-9-]+)\\.(?:php|html?)$/i);
    if (old) {
      const want = new Set(old[1].toLowerCase().split('-').filter(Boolean));
      let best = '', score = 0;
      for (const slug of PAGES) { const have = slug.split('-'); const inter = have.filter(t => want.has(t)).length; const sc = inter / Math.max(want.size, have.length); if (sc > score) { score = sc; best = slug; } }
      return Response.redirect(u.origin + (score >= 0.5 ? '/' + best + '/' : '/'), 301);
    }
    return env.ASSETS.fetch(request);
  }
};
`);
  console.log(`Production extras: sitemap ${urls.length} URLs · ${Object.keys(map).length} old-address redirects (${Object.keys(blog).length} blog slugs) in _worker.js`);
}
const inv = [['url', 'title', 'meta_description', 'canonical', 'jsonld_types', 'ad_slots', 'affiliate_links', 'videos']];
[...Object.values(pages), ...posts].forEach(r => inv.push([r.liveUrl, r.seo.title, r.seo.description, fixOrigin(r.seo.canonical), [...new Set(r.seo.jsonld.flat().map(x => x['@type']))].join(' '), r.adSlots.join(' '), r.affiliateLinks.map(l => crawfords(l) || l).join(' '), r.videos.join(' ')]));
fs.writeFileSync(path.join(ROOT, 'docs/seo-inventory.csv'), inv.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'));
const prodRows = [['product', 'crawfords_url', 'category'], ...PRODUCTS.map(p => [p.name, cmdUrl(p.path), p.cat])];
fs.writeFileSync(path.join(ROOT, 'docs/crawfords-product-links.csv'), prodRows.map(r => r.map(c => `"${c}"`).join(',')).join('\n'));

console.log(`Built ${Object.keys(pages).length} pages, ${posts.length} posts, ${TOPIC_LIST.length} topics, ${videos.length} videos → dist/ (BASE=${BASE}, ${PROD ? 'production' : 'preview'}) · Crawfords links: ${affCount} (${rewrote} normalised to tracking)`);
for (const p of problems) console.error(`CONTENT-ERROR ${p}`);
if (problems.length) process.exitCode = 1;
