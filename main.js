// 黄果短剧 v1.0.2 — 小果影视 api2 模块
// AI站 huangguoai 镜像(8频道) + 视频站 huangguo.video(5频道) + App源 cloudfront 接口(3频道,访客登录/AES)
// 2027-01-01 实测新域名：封面 pic.efzstic.cn、AI媒体 *.bustvg.cn 已纳入。
// v1.0.1 修翻页到底 404：按分页栏最大页判 hasMore，404 换镜像重试、仍 404 按到底处理。
// v1.0.2 修宿主「全部」只有3页：全部/组默认走大列表（AI最近上新84页），不再回退精选推荐。
const WEB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1';

const AI_MIRRORS = [
  'https://huangguoai.io', 'https://thu.agdkczeyx.cc', 'https://ttvoij.ediayikma.cc',
  'https://00b4b.adihsppe.cc', 'https://bsl8m.adihsppe.cc', 'https://brma.adihsppe.cc',
  'https://mzofzp.adihsppe.cc', 'https://rpb7bz.adihsppe.cc', 'https://v2tg.adihsppe.cc',
  'https://huangguoai.com', 'https://hgai12.com', 'https://huangguoai.me',
  'https://huangguoai.ai',
];
const AI_CHANNELS = [
  // 最近上新排第一：宿主「全部」若取组内第一项，拿到的也是84页大列表，不是只有3页的精选推荐
  { slug: 'newest', name: '最近上新', kind: 'html' },
  { slug: 'recommend', name: '精选推荐', kind: 'html' },
  { slug: 'hot', name: '热播榜', kind: 'rank', isRank: true },
  { slug: 'rank-recommend', name: '推荐榜', kind: 'rank', isRank: true },
  { slug: 'potential', name: '潜力榜', kind: 'rank', isRank: true },
  { slug: 'ai-duanju', name: 'AI短剧', kind: 'api' },
  { slug: 'ai-manju', name: 'AI漫剧', kind: 'api' },
  { slug: 'original', name: '黄果原创', kind: 'html' },
];
const VIDEO_BASE = 'https://huangguo.video';
const VIDEO_CHANNELS = [
  { slug: '0', name: '全部' }, { slug: '1', name: 'MV/音乐剧' },
  { slug: '2', name: '短片' }, { slug: '3', name: '连续剧' }, { slug: '4', name: '片段' },
];
const NON_CONSENT = [];

let AI = { base: '', at: 0 };

// ---------- text utils ----------
function utf8Bytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

function urlEncode(s) {
  const bytes = utf8Bytes(String(s));
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const keep = (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || (b >= 48 && b <= 57) ||
      b === 45 || b === 95 || b === 46 || b === 126;
    if (keep) out += String.fromCharCode(b);
    else if (b === 32) out += '+';
    else out += '%' + (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
  }
  return out;
}

function int(v) { const n = parseInt(v, 10); return isFinite(n) ? n : 0; }
function str(v) { return v == null ? '' : String(v); }

// ---------- HTML helpers (mirror the native regex scraper) ----------
const RE_NON_CONTENT = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;

function groups(p, s) {
  const m = new RegExp(p, 'i').exec(s);
  return m ? m : null;
}
function all(p, s) {
  const re = new RegExp(p, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    out.push(m);
    if (m[0] === '') re.lastIndex++;
  }
  return out;
}
function htmlReplace(p, s, withText) { return s.replace(new RegExp(p, 'gi'), withText); }

function unescapeHtml(s) {
  let t = String(s);
  const map = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&nbsp;': ' ', '&#x2F;': '/', '&#47;': '/' };
  for (const k in map) t = t.split(k).join(map[k]);
  t = t.replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(parseInt(n, 10)); } catch (e) { return m; } });
  return t;
}

function cleanText(s) {
  let t = htmlReplace(RE_NON_CONTENT.source, String(s), ' ');
  t = t.replace(/<[^>]+>/g, ' ');
  t = unescapeHtml(t);
  return t.replace(/[\s\u00a0\u3000]+/g, ' ').trim();
}

function attr(block, names) {
  for (let i = 0; i < names.length; i++) {
    const m = groups('\\b' + names[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*["\']([^"\']+)["\']', block);
    if (m) return unescapeHtml(m[1]).trim();
  }
  return '';
}

function classText(raw, cls) {
  const c = cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = groups('<[^>]+class=["\'][^"\']*\\b' + c + '\\b[^"\']*["\'][^>]*>([\\s\\S]*?)</[a-z0-9]+>', raw);
  return m ? cleanText(m[1]) : '';
}

function pageTitle(h) {
  let m = groups('<h1[^>]*>([\\s\\S]*?)</h1>', h);
  if (m) { const t = cleanText(m[1]); if (t) return t; }
  m = groups('<meta\\b[^>]*property=["\']og:title["\'][^>]*content=["\']([^"\']+)["\'][^>]*>', h);
  if (m) return unescapeHtml(m[1]).trim();
  m = groups('<title[^>]*>([\\s\\S]*?)</title>', h);
  if (m) return cleanText(m[1]);
  return '';
}
function metaDescription(h) {
  const m = groups('<meta\\b[^>]*(?:name|property)=["\'](?:description|og:description)["\'][^>]*content=["\']([^"\']+)["\'][^>]*>', h);
  return m ? unescapeHtml(m[1]) : '';
}
function ogImage(h) {
  const m = groups('<meta\\b[^>]*property=["\']og:image["\'][^>]*content=["\']([^"\']+)["\'][^>]*>', h);
  return m ? m[1].trim() : '';
}
function episodeIndex(s, fallback) {
  const m = groups('(?:第\\s*0*(\\d+)\\s*(?:集|话|期)|(?:更新至|共|全)\\s*0*(\\d+)\\s*(?:集|话|期)|(?:episode|ep)\\s*#?\\s*0*(\\d+))', s);
  if (m) for (let i = 1; i < m.length; i++) if (m[i]) { const n = int(m[i]); if (n > 0) return n; }
  return fallback;
}
// 选集卡片专用：只认「第N集/ep N」，绝不把「共N集/更新至N集」的总集数当集号
// （第1集卡片常只写总集数，旧解析因此把第1集错编成最后一集、与真末集重复）。
function strictEpisodeIndex(s, fallback) {
  const m = groups('(?:第\\s*0*(\\d+)\\s*(?:集|话|期)|(?:episode|ep)\\s*#?\\s*0*(\\d+))', s);
  if (m) for (let i = 1; i < m.length; i++) if (m[i]) { const n = int(m[i]); if (n > 0) return n; }
  return fallback;
}
function durationTextSeconds(s) {
  const m = groups('(?:^|[^\\d])(?:(\\d{1,2}):)?([0-5]?\\d):([0-5]\\d)(?![\\d])', s);
  if (!m) return 0;
  return int(m[1]) * 3600 + int(m[2]) * 60 + int(m[3]);
}
function cleanID(s) {
  let t = unescapeHtml(String(s)).replace(/^[ \/\t\r\n"']+|[ \/\t\r\n"']+$/g, '');
  const i = t.search(/[?#]/);
  if (i >= 0) t = t.slice(0, i);
  return t;
}
function detailID(s) {
  const p = pathParts(s);
  for (let i = 0; i < p.length - 1; i++) if (p[i] === 'detail') return cleanID(p[i + 1]);
  return '';
}
function titleNeedsRepair(t, id) {
  const x = String(t || '').trim();
  return !x || x === id || x === '短剧' || x === '搜索' ||
    /(?:\b(?:class|type|title|aria-label)\s*=|(?:data|ata)-search-input|hg-search(?:__|-))/.test(x);
}
function resolveURL(base, rel) {
  const r = unescapeHtml(String(rel || '')).trim().split('\\/').join('/');
  if (!r) return '';
  if (/^https?:\/\//i.test(r)) return r;
  if (r.indexOf('//') === 0) return 'https:' + r;
  try { if (typeof host.resolveUrl === 'function') return host.resolveUrl(base, r); } catch (e) {}
  const m = String(base).match(/^(https?:\/\/[^\/]+)(\/[^?#]*)?/i);
  if (!m) return r;
  if (r.charAt(0) === '/') return m[1] + r;
  const dir = (m[2] || '/').replace(/[^\/]*$/, '');
  return m[1] + dir + r;
}
function pathParts(u) {
  const m = String(u).match(/^[a-z]+:\/\/[^\/]+(\/[^?#]*)?/i);
  const p = m ? (m[1] || '/') : String(u).split(/[?#]/)[0];
  return p.split('/').filter(function (x) { return x.length > 0; });
}
function mediaURL(page, raw) {
  const t = unescapeHtml(String(raw || '')).replace(/^[ \t\r\n"']+|[ \t\r\n"']+$/g, '');
  if (!t) return '';
  const r = resolveURL(page, t);
  const l = r.toLowerCase();
  return (l.indexOf('.m3u8') >= 0 || l.indexOf('.mp4') >= 0) ? r : '';
}

// ---------- HTTP ----------
function rq(url, opt) {
  opt = opt || {};
  const headers = Object.assign({ 'User-Agent': WEB_UA, 'Accept': opt.accept || 'application/json, text/javascript, */*; q=0.01', 'Accept-Language': 'zh-CN,zh;q=0.9' }, opt.headers || {});
  if (opt.referer) headers['Referer'] = opt.referer;
  const o = { method: opt.method || (opt.body !== undefined ? 'POST' : 'GET'), url: url, headers: headers,
    timeoutMs: opt.timeout || 10000, followRedirects: true, anyStatus: true };
  if (opt.body !== undefined) o.body = typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body);
  const r = host.fetch(o);
  const body = r.body == null ? '' : String(r.body);
  if (r.status === 403 && /cloudflare|attention required|just a moment/i.test(body)) {
    throw new Error('Cloudflare 403 人机验证拦截，请点下方打开网站验证后重试');
  }
  return { status: r.status, url: str(r.url) || url, body: body, raw: r.body };
}
function rqJson(url, opt) {
  const r = rq(url, opt);
  if (r.status !== 200) throw new Error('黄果接口 HTTP ' + r.status);
  try { return JSON.parse(r.body); } catch (e) { throw new Error('黄果接口返回非 JSON'); }
}
function hostOf(u) { const m = String(u).match(/^https?:\/\/([^\/]+)/i); return m ? m[1] : ''; }

// ---------- items ----------
function remarksOf(total, finished) {
  if (!total) return finished ? '已完结' : '';
  return finished ? '全' + total + '集' : '更新至' + total + '集';
}
function coverTransformFor(u) {
  const l = String(u || '').toLowerCase();
  if (l.indexOf('efzstic.') >= 0 || l.indexOf('adjykj.') >= 0 || l.indexOf('jshdwz.') >= 0 || l.indexOf('drleao.') >= 0 || l.indexOf('qnlycc.') >= 0 || l.indexOf('gwvoos.') >= 0 || l.indexOf('hfdqcn.') >= 0 || (l.indexOf('//pic.') >= 0 && l.indexOf('/upload_01/') >= 0)) {
    return { type: 'aes', mode: 'cbc', key: 'f5d965df75336270', iv: '97b60394abc2fbe1', keyEncoding: 'utf8', padding: 'none' };
  }
  if (l.indexOf('lkkwip.cn') >= 0 || (l.indexOf('/cf') >= 0 && l.indexOf('/image/') >= 0)) {
    return { type: 'xor', key: '2019ysapp7527', maxBytes: 100 };
  }
  return null;
}
function makeItem(id, title, cover, remarks, tags) {
  let sourceId = String(id);
  if (sourceId.indexOf('v:') === 0) sourceId = 'video:' + sourceId.slice(2);
  else if (sourceId.indexOf('l:') === 0) sourceId = 'app:' + sourceId.slice(2);
  else sourceId = 'ai:' + sourceId;
  const it = { id: host.dramaId(sourceId), source: host.source, sourceId: sourceId,
    title: title, name: title, cover: cover || '', coverUrl: cover || '',
    remark: remarks || '', tags: (tags && tags.length) ? tags : null,
    kind: 'video', layout: 'vertical', open: 'detail' };
  return it;
}
function blocked(title) {
  const t = String(title || '');
  for (let i = 0; i < NON_CONSENT.length; i++) if (t.toLowerCase().indexOf(NON_CONSENT[i].toLowerCase()) >= 0) return true;
  return false;
}

// ================= AI site =================
function aiStoredBase() { try { return str(host.loadState('huangguo-sanyuan-ai-base')); } catch (e) { return ''; } }
function aiStoredMirrors() { try { const v = JSON.parse(host.loadState('huangguo-sanyuan-ai-mirrors') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function aiSaveBase(base) { try { host.saveState('huangguo-sanyuan-ai-base', base); } catch (e) {} }
function aiInvalidate() { AI.base = ''; AI.at = 0; }

function aiProbe(base) {
  try {
    const r1 = rq(base + '/', { accept: 'text/html', timeout: 3500 });
    if (r1.status !== 200) return { base: '', err: 'HTTP ' + r1.status };
    const body = r1.body;
    if (body.indexOf('hg-drama-card') < 0 && body.indexOf('videoInitialData') < 0 && body.indexOf('/ai-duanju/') < 0) {
      return { base: '', err: '非目录页' };
    }
    const origin = (r1.url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || base;
    const r2 = rq(origin + '/api/videos/category/ai-duanju?sort=hot&page=1&size=1', { referer: origin + '/', timeout: 3500 });
    if (r2.status !== 200) return { base: '', err: 'API HTTP ' + r2.status };
    const j = JSON.parse(r2.body);
    if (!j || !j.data || !Array.isArray(j.data.items)) return { base: '', err: 'API 结构不符' };
    const r3 = rq(origin + '/newest/2/', { accept: 'text/html', referer: origin + '/newest/', timeout: 3500 });
    if (r3.status !== 200 || r3.body.indexOf('hg-drama-card') < 0) return { base: '', err: '翻页 HTTP ' + r3.status };
    const final = (r2.url.match(/^(https?:\/\/[^\/]+)/) || [])[1] || origin;
    return { base: final, err: '' };
  } catch (e) {
    return { base: '', err: e && e.message ? String(e.message) : String(e || '请求失败') };
  }
}

function aiLearnMirrors(base) {
  let at = 0;
  try { at = int(host.loadState('huangguo-sanyuan-ai-mirrors-at')); } catch (e) {}
  if (at && Date.now() - at < 12 * 3600 * 1000) return;
  try {
    const r = rq(base + '/go-home/', { accept: 'text/html', referer: base + '/', timeout: 4000 });
    if (r.status !== 200) return;
    const found = [];
    const re = /https:\/\/((?:[a-z0-9-]+\.)?(?:adihsppe\.cc|huangguoai\.(?:com|io|me|ai)|hgai\d*\.com))(?=[\/"'\s<])/gi;
    let m;
    while ((m = re.exec(r.body)) !== null) {
      const o = 'https://' + m[1];
      if (found.indexOf(o) < 0) found.push(o);
    }
    if (found.length) host.saveState('huangguo-sanyuan-ai-mirrors', JSON.stringify(found.slice(0, 24)));
    host.saveState('huangguo-sanyuan-ai-mirrors-at', String(Date.now()));
  } catch (e) {}
}

function ensureAIBase() {
  if (AI.base && Date.now() - AI.at < 10 * 60 * 1000) return AI.base;
  const cands = [];
  function add(x) { if (x && cands.indexOf(x) < 0) cands.push(x); }
  add(aiStoredBase());
  AI_MIRRORS.forEach(add);
  aiStoredMirrors().forEach(add);
  const started = Date.now();
  let tried = 0;
  let lastErr = '';
  for (let i = 0; i < cands.length; i++) {
    if (tried >= 4 && Date.now() - started > 12000) break;
    tried++;
    const res = aiProbe(cands[i]);
    if (res.base) {
      AI.base = res.base; AI.at = Date.now(); aiSaveBase(res.base);
      aiLearnMirrors(res.base);
      void('[黄果] AI 站镜像 ' + res.base);
      return res.base;
    }
    if (res.err) {
      lastErr = cands[i] + ': ' + res.err;
      void('[黄果] 跳过镜像 ' + cands[i] + ' · ' + res.err);
    }
  }
  const detail = lastErr ? '（已试 ' + tried + ' 个；' + lastErr + '）' : '（已试 ' + tried + ' 个）';
  throw new Error('黄果 AI 站镜像均不可用' + detail);
}

function aiJSONCards(root, base) {
  const out = [];
  const seen = {};
  function walk(v) {
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) walk(v[i]); return; }
    if (!v || typeof v !== 'object') return;
    if (v.id != null) {
      let id = cleanID(str(v.id) || str(v.videoId) || str(v.slug));
      const d = detailID(id); if (d) id = d;
      const title = str(v.title) || str(v.name) || str(v.videoTitle);
      if (id && !titleNeedsRepair(title, id) && !seen[id]) {
        seen[id] = 1;
        const cover = str(v.cover) || str(v.coverUrl) || str(v.cover_url) || str(v.coverImage) || str(v.image) || str(v.thumbnail) || str(v.poster);
        const eps = int(v.episode_count || v.episodeCount || v.total_episodes || v.totalEpisodes || (typeof v.episodes === 'number' ? v.episodes : 0));
        const fin = v.is_finished === true || int(v.is_finished) === 1;
        out.push(makeItem(id, title, resolveURL(base + '/', cover), remarksOf(eps, fin), []));
      }
      return;
    }
    for (const k in v) walk(v[k]);
  }
  walk(root);
  return out;
}

function aiCardsHTML(html, pageURL) {
  const markup = htmlReplace(RE_NON_CONTENT.source, html, '');
  const out = [];
  const seen = {};
  function add(it) { if (it && !seen[it.id]) { seen[it.id] = 1; out.push(it); } }
  const starts = all('<div\\b[^>]*class=["\'][^"\']*\\bhg-drama-card\\b[^"\']*["\'][^>]*>', markup);
  for (let i = 0; i < starts.length; i++) {
    const st = starts[i].index;
    const end = i + 1 < starts.length ? starts[i + 1].index : markup.length;
    const block = markup.slice(st, end);
    let id = cleanID(attr(block, ['data-track-id']));
    if (!id) { const m = groups('href=["\']([^"\']*?/(?:video|detail)/([^"\'\/?#]+)[^"\']*)["\']', block); if (m) id = cleanID(m[2]); }
    if (!id) continue;
    let title = attr(block, ['data-track-title']);
    if (titleNeedsRepair(title, id)) title = classText(block, 'hg-drama-card__title');
    if (titleNeedsRepair(title, id)) title = attr(block, ['alt', 'title']);
    if (titleNeedsRepair(title, id)) continue;
    let cover = resolveURL(pageURL, attr(block, ['data-src', 'data-original', 'src']));
    if (cover.indexOf('cover-placeholder') >= 0) cover = '';
    const epText = classText(block, 'hg-drama-card__episode');
    const eps = int(attr(block, ['data-ep-base'])) || episodeIndex(epText, 0);
    const tags = [];
    const tms = all('<a\\b[^>]*class=["\'][^"\']*\\bhg-tag\\b[^"\']*["\'][^>]*>([\\s\\S]*?)</a>', block);
    for (let k = 0; k < tms.length; k++) { const t = cleanText(tms[k][1]); if (t) tags.push(t); }
    add(makeItem(id, title, cover, epText || remarksOf(eps, false), tags));
  }
  if (!out.length) {
    const links = all('<a\\b[^>]*href=["\']([^"\']*?/(?:video|detail)/([^"\'\/?#]+)[^"\']*)["\'][^>]*>([\\s\\S]*?)</a>', markup);
    for (let i = 0; i < links.length; i++) {
      const id = cleanID(links[i][2]);
      let t = attr(links[i][0], ['title', 'alt', 'aria-label']);
      if (titleNeedsRepair(t, id)) t = cleanText(links[i][3]);
      if (titleNeedsRepair(t, id)) continue;
      add(makeItem(id, t, resolveURL(pageURL, attr(links[i][0], ['data-src', 'data-original', 'src'])), '', []));
    }
  }
  return out;
}

function aiRank(html, slug, base) {
  const covers = {};
  const hrefs = all('href=["\']([^"\']*/video/(\\d+)[^"\']*)["\']', html);
  for (let i = 0; i < hrefs.length; i++) {
    const id = hrefs[i][2];
    if (covers[id]) continue;
    const windowText = html.slice(hrefs[i].index, hrefs[i].index + 1200);
    const c = groups('(https://pic\\.(?:drleao\\.cn|qnlycc\\.cn|gwvoos\\.com|hfdqcn\\.cn)/[^"\'\\s<>]+|https://pic\\.[a-z0-9.-]+/upload_01/[^"\'\\s<>]+)', windowText);
    if (c) covers[id] = c[1];
  }
  const scripts = all('<script[^>]*ld\\+json[^>]*>([\\s\\S]*?)</script>', html);
  for (let i = 0; i < scripts.length; i++) {
    let o;
    try { o = JSON.parse(unescapeHtml(scripts[i][1])); } catch (e) { continue; }
    const graph = o && Array.isArray(o['@graph']) ? o['@graph'] : [];
    for (let g = 0; g < graph.length; g++) {
      const node = graph[g];
      if (!node || node['@type'] !== 'ItemList' || str(node['@id']).indexOf('/ranks/' + slug + '/#itemlist') < 0) continue;
      const els = Array.isArray(node.itemListElement) ? node.itemListElement : [];
      const out = [];
      for (let e = 0; e < els.length; e++) {
        const el = els[e] || {};
        const id = cleanID(str(el.url).replace(/^\/*/, '').indexOf('/video/') >= 0 ? pathParts(str(el.url)).slice(-1)[0] : '');
        const name = str(el.name);
        if (!id || !name) continue;
        out.push(makeItem(id, name, covers[id] || '', '', []));
        out[out.length - 1].rank = int(el.position) || 0;
      }
      return out;
    }
  }
  return [];
}

function aiMaxPage(html, slug) {
  const re = new RegExp('href=["\'][^"\']*/' + slug + '/(\\d+)/', 'gi');
  let m, max = 0;
  while ((m = re.exec(html)) !== null) { const n = int(m[1]); if (n > max) max = n; }
  return max;
}
// Returns null on HTTP 404 so the caller can rotate mirrors / treat as end.
function aiListOn(base, ch, slug, page) {
  if (ch && ch.kind === 'rank') {
    if (page > 1) return { items: [], hasMore: false };
    const r = rq(base + '/ranks/' + slug.replace('rank-', '') + '/', { accept: 'text/html', referer: base + '/', timeout: 10000 });
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error('黄果榜单 HTTP ' + r.status);
    return { items: aiRank(r.body, slug.replace('rank-', ''), base), hasMore: false };
  }
  if (ch && ch.kind === 'api') {
    const u = base + '/api/videos/category/' + slug + '?sort=hot&page=' + page + '&size=24';
    const r = rq(u, { referer: base + '/' + slug + '/', timeout: 10000 });
    if (r.status === 200) {
      let j = null;
      try { j = JSON.parse(r.body); } catch (e) {}
      if (j) {
        const items = aiJSONCards(j, base);
        const pg = j.data && j.data.pagination ? j.data.pagination : null;
        const pages = pg ? int(pg.pages) : 0;
        if (items.length || page > 1) {
          return { items: items, hasMore: pages > 0 ? (page < pages && items.length > 0) : items.length >= 24 };
        }
      }
    } else if (page > 1) {
      return r.status === 404 ? null : (function () { throw new Error('黄果频道 HTTP ' + r.status); })();
    }
    const rh = rq(base + '/' + slug + '/', { accept: 'text/html', referer: base + '/', timeout: 10000 });
    if (rh.status === 404) return null;
    if (rh.status !== 200) throw new Error('黄果频道 HTTP ' + rh.status);
    const items = aiCardsHTML(rh.body, base + '/' + slug + '/');
    const max = aiMaxPage(rh.body, slug);
    return { items: items, hasMore: max > 0 ? page < max : false };
  }
  const u = page > 1 ? base + '/' + slug + '/' + page + '/' : base + '/' + slug + '/';
  const r = rq(u, { accept: 'text/html', referer: base + '/', timeout: 10000 });
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error('黄果频道 HTTP ' + r.status);
  const items = aiCardsHTML(r.body, u);
  const max = aiMaxPage(r.body, slug);
  // 精选推荐只有 3 页：必须按分页栏最大页判到底，否则滑到底请求第 4 页 404。
  return { items: items, hasMore: max > 0 ? page < max : items.length >= 20 };
}
function aiMirrorCandidates(exclude) {
  const out = [];
  function add(x) { if (x && x !== exclude && out.indexOf(x) < 0) out.push(x); }
  add(aiStoredBase());
  AI_MIRRORS.forEach(add);
  aiStoredMirrors().forEach(add);
  return out;
}
function aiList(slug, page) {
  const ch = AI_CHANNELS.filter(function (c) { return c.slug === slug; })[0];
  const base = ensureAIBase();
  try {
    const r = aiListOn(base, ch, slug, page);
    if (r) return r;
    // 404：先换镜像重试（探活含第二页验证），记住能用的镜像。
    const cands = aiMirrorCandidates(base);
    let tried = 0;
    for (let i = 0; i < cands.length && tried < 4; i++) {
      const res = aiProbe(cands[i]);
      tried++;
      if (!res.base) continue;
      const r2 = aiListOn(res.base, ch, slug, page);
      if (r2) {
        AI.base = res.base; AI.at = Date.now(); aiSaveBase(res.base);
        return r2;
      }
    }
    // 所有镜像都 404 且不是第一页 = 已到底，不把 404 抛给用户。
    if (page > 1) return { items: [], hasMore: false };
    throw new Error('黄果频道暂时打不开，点重试');
  } catch (e) {
    aiInvalidate();
    throw e;
  }
}

const EP_BUTTON_NAMES = ['开始观看', '立即播放', '继续观看', '在线观看', '播放', '选集', '正片', '观看', 'Play', 'PLAY'];
function normalizeEpName(name, n) {
  const t = str(name).trim();
  if (!t || /^\d+$/.test(t) || EP_BUTTON_NAMES.indexOf(t) >= 0) return '第' + n + '集';
  if (/^第\s*\d+\s*(?:集|话|期)$/.test(t)) return '第' + n + '集';
  return t.replace(/^第\s*\d+\s*(集|话|期)/, '第' + n + '$1');
}
// 各组选集统一纠号：重复集号只留一条（优先带时长/集名规范/可播的），
// 被挤掉的重复项与无集号项按原顺序填入缺失集号（典型：第1集被错编成末集号时填回1）；
// 无缺号可填的真重复直接删。结果集号连续1..N、第1集排第一、集名无空格变体。
function normalizeEpisodes(eps, keepTitle) {
  const list = (eps || []).map(function (e, i) {
    const pureId = /^\d+$/.test(str(e.id)) ? int(e.id) : 0;
    e._orig = i;
    e._n = int(e._ep) || pureId || strictEpisodeIndex(e.name, 0);
    return e;
  });
  const byNum = {};
  list.forEach(function (e) { if (e._n > 0) (byNum[e._n] = byNum[e._n] || []).push(e); });
  function keeperScore(e) {
    let s = 0;
    if (int(e.duration) > 0) s += 4;
    if (str(e.name).trim() === '第' + e._n + '集') s += 2;
    if (e.videoUrl) s += 1;
    return s;
  }
  const keepers = [], pool = [];
  Object.keys(byNum).forEach(function (k) {
    const arr = byNum[k].slice().sort(function (a, b) {
      return keeperScore(b) - keeperScore(a) || a._orig - b._orig;
    });
    keepers.push(arr[0]);
    for (let i = 1; i < arr.length; i++) pool.push(arr[i]);
  });
  list.forEach(function (e) { if (!(e._n > 0)) pool.push(e); });
  pool.sort(function (a, b) { return a._orig - b._orig; });
  const used = {};
  keepers.forEach(function (e) { used[e._n] = 1; });
  const missing = [];
  for (let n = 1; n <= list.length; n++) if (!used[n]) missing.push(n);
  const out = keepers.slice();
  pool.forEach(function (e) {
    if (!missing.length) return; // 无缺号：真重复，删
    e._n = missing.shift();
    out.push(e);
  });
  out.sort(function (a, b) { return a._n - b._n; });
  out.forEach(function (e) {
    e._ep = e._n;
    if (/^\d+$/.test(str(e.id))) e.id = String(e._n);
    e.name = keepTitle ? normalizeEpName(e.name, e._n) : '第' + e._n + '集';
    delete e._n; delete e._orig;
  });
  return out;
}
function aiDetail(id) {
  const base = ensureAIBase();
  let title = '', cover = '', desc = '', tags = [], eps = [];
  if (/^\d{1,20}$/.test(id)) {
    try {
      const j = rqJson(base + '/api/videos/' + id, { referer: base + '/video/' + id + '/', timeout: 10000 });
      const d = j && j.data ? j.data : {};
      title = str(d.title);
      cover = resolveURL(base + '/', str(d.cover) || str(d.cover_url));
      desc = str(d.description);
      const raw = Array.isArray(d.episodes) ? d.episodes : [];
      for (let i = 0; i < raw.length; i++) {
        const e = raw[i] || {};
        const n = int(e.ep_num) > 0 ? int(e.ep_num) : strictEpisodeIndex(e.name || e.title, 0);
        eps.push({ id: String(n), name: n ? '第' + n + '集' : '', duration: int(e.duration), _ep: n });
      }
    } catch (e) {}
  }
  if (!eps.length || !title) {
    const page = base + '/video/' + id + '/';
    const r = rq(page, { accept: 'text/html', referer: base + '/', timeout: 10000 });
    if (r.status !== 200) throw new Error('黄果详情 HTTP ' + r.status);
    const h = r.body;
    if (!title) title = pageTitle(h) || '';
    if (!cover) {
      for (const key of ['coverSrc', 'posterSrc', 'cover_src', 'poster', 'cover']) {
        const m = groups('"' + key + '"\\s*:\\s*"([^"]+)"', h);
        if (m) { const c = resolveURL(page, unescapeHtml(m[1].replace(/\\\//g, '/')).trim()); if (c && c.indexOf('eisees.com') < 0) { cover = c; break; } }
      }
    }
    if (!cover) { const c = groups('(https://pic\\.(?:drleao\\.cn|qnlycc\\.cn|gwvoos\\.com|hfdqcn\\.cn)/[^"\'\\s<>]+|https://pic\\.[a-z0-9.-]+/upload_01/[^"\'\\s<>]+)', h); if (c) cover = c[1]; }
    if (!cover) { const og = resolveURL(page, ogImage(h)); if (og && og.indexOf('eisees.com') < 0) cover = og; }
    if (!desc) desc = metaDescription(h);
    if (!eps.length) eps = aiEpisodesHTML(h, page, id);
  }
  if (!eps.length) throw new Error('黄果详情没有可播放分集');
  const det = {
    title: title || ('黄果 ' + id), cover: cover, desc: desc, tags: tags, actors: [],
    lines: [{ name: '黄果短剧', episodes: normalizeEpisodes(eps) }],
  };
  return det;
}

function aiEpisodesHTML(html, pageURL, sourceID) {
  const markup = htmlReplace(RE_NON_CONTENT.source, html, '');
  const links = all('<a\\b[^>]*href=["\']([^"\']*/video/[^"\']+)["\'][^>]*>([\\s\\S]*?)</a>', markup);
  function linkOf(href) {
    const full = resolveURL(pageURL, href);
    const parts = pathParts(full);
    if (parts.length < 2 || parts.length > 3 || parts[0] !== 'video' || parts[1] !== sourceID) return null;
    return { full: full, key: parts.length === 3 ? cleanID(parts[2]) : '1' };
  }
  function isControl(tag) {
    if (attr(tag, ['data-ep-id'])) return true;
    const cls = attr(tag, ['class']);
    return (' ' + cls + ' ').indexOf(' hg-web-play__ep ') >= 0;
  }
  let marked = false;
  for (let i = 0; i < links.length; i++) { if (linkOf(links[i][1]) && isControl(links[i][0])) { marked = true; break; } }
  const seen = {};
  const eps = [];
  for (let i = 0; i < links.length; i++) {
    const l = linkOf(links[i][1]);
    if (!l || (marked && !isControl(links[i][0])) || seen[l.key] || seen[l.full]) continue;
    seen[l.key] = 1; seen[l.full] = 1;
    let title = attr(links[i][0], ['title', 'aria-label']) || cleanText(links[i][2]);
    let idx = int(attr(links[i][0], ['data-ep-id']));
    if (idx <= 0) { const m = groups('/ep-(\\d+)(?:/|$)', l.full); if (m) idx = int(m[1]); }
    if (idx <= 0 && l.key === '1') idx = 1;
    if (idx <= 0) idx = strictEpisodeIndex(title, 0);
    eps.push({ id: String(idx), name: title, duration: durationTextSeconds(cleanText(links[i][2])), _ep: idx });
  }
  return normalizeEpisodes(eps);
}

function aiPlay(id, ep) {
  if (!/^\d{1,20}$/.test(id) || ep <= 0) throw new Error('黄果分集参数无效');
  const base = ensureAIBase();
  const page = base + '/video/' + id + '/';
  const headers = {};
  const referer = base + '/video/' + id + '/ep-' + ep + '/';
  const body = {};
  try {
    const env = rqJson(base + '/api/videos/' + id + '/episodes/' + ep + '/playback', {
      method: 'POST', body: body, accept: 'application/json, text/javascript, */*; q=0.01', referer: page, timeout: 10000,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Origin': base },
    });
    if (!(int(env.status) === 1 || int(env.code) === 200)) throw new Error(str(env.msg) || '黄果取流失败');
    const data = env.data || {};
    const streams = data.streams || {};
    const main = str(streams.main);
    const hevc = str(streams.hevc);
    const cdn = data.cdn || {};
    const ck = str(cdn.authKey), cv = str(cdn.authValue), app = str(cdn.app);
    const cdnOn = cdn.m3u8Enabled === true || cdn.otherEnabled === true;
    if (cdnOn && ck.toLowerCase() === 'x-cdn-auth' && cv && app && cv.length <= 2048 && app.length <= 64 && !/[\u0000-\u0020\u007f]/.test(cv + app)) {
      headers['x-cdn-auth'] = cv; headers['x-cdn-app'] = app;
    }
    const out = [];
    if (main.indexOf('https://') === 0) out.push({ url: main, format: main.toLowerCase().indexOf('.m3u8') >= 0 ? 'hls' : 'mp4', name: '高清', headers: headers });
    if (hevc.indexOf('https://') === 0) out.push({ url: hevc, format: hevc.toLowerCase().indexOf('.m3u8') >= 0 ? 'hls' : 'mp4', name: 'HEVC', headers: headers });
    if (out.length) return { streams: out };
  } catch (e) {}
  const r = rq(page, { accept: 'text/html', referer: base + '/', timeout: 10000 });
  if (r.status !== 200) throw new Error('黄果取流失败');
  const media = aiVideoURL(r.body, page);
  if (!media) throw new Error('黄果未返回播放地址');
  return { streams: [{ url: media, format: media.toLowerCase().indexOf('.m3u8') >= 0 ? 'hls' : 'mp4', name: '高清', headers: { 'Referer': page, 'Origin': base } }] };
}

function aiVideoURL(h, pageURL) {
  const m = groups('<script\\b[^>]*id=["\']videoInitialData["\'][^>]*>([\\s\\S]*?)</script>', h);
  if (m) {
    let o = null;
    try { o = JSON.parse(unescapeHtml(m[1])); } catch (e) {}
    if (o) {
      let u = mediaURL(pageURL, str(o.videoSrc) || str(o.videoUrl) || str(o.playUrl));
      if (u) return u;
      const eps = o.epPlaySrcs || {};
      let pref = str(o.ep) || str(o.episode);
      const e = groups('/ep-(\\d+)(?:/|$)', pageURL);
      if (e) pref = e[1];
      if (pref && eps[pref]) { u = mediaURL(pageURL, str(eps[pref])); if (u) return u; }
      const keys = Object.keys(eps);
      for (let i = 0; i < keys.length; i++) { u = mediaURL(pageURL, str(eps[keys[i]])); if (u) return u; }
    }
  }
  const d = groups('data-play-src=["\']([^"\']+)["\']', h);
  if (d) { const u = mediaURL(pageURL, d[1]); if (u) return u; }
  const vs = all('["\']?(?:videoSrc|videoUrl|playUrl)["\']?\\s*[:=]\\s*["\']([^"\']+\\.(?:m3u8|mp4)(?:[^"\']*)?)["\']', h);
  for (let i = 0; i < vs.length; i++) { const u = mediaURL(pageURL, vs[i][1]); if (u) return u; }
  return '';
}

// ================= 视频站 =================
function videoCardBlocks(html) {
  const arts = all('<article\\b[^>]*class=["\'][^"\']*\\bvideo-card\\b[^"\']*["\'][^>]*>[\\s\\S]*?</article>', html);
  if (arts.length) return arts.map(function (m) { return m[0]; });
  return all('<a\\b[^>]*href=["\']([^"\']*/(?:series|video)/[^"\'/?#]+[^"\']*)["\'][^>]*>[\\s\\S]*?</a>', html).map(function (m) { return m[0]; });
}
function videoRef(href) {
  const parts = pathParts(unescapeHtml(href));
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'series' || parts[i] === 'video') {
      const c = cleanID(parts[i + 1]);
      return c ? { kind: parts[i], sid: parts[i] + '/' + c } : null;
    }
  }
  return null;
}
function videoCards(html, pageURL) {
  const blocks = videoCardBlocks(html);
  const out = [];
  const seen = {};
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const l = groups('<a\\b[^>]*href=["\']([^"\']*/(?:series|video)/[^"\'/?#]+[^"\']*)["\']', b);
    if (!l) continue;
    const ref = videoRef(l[1]);
    if (!ref || seen[ref.sid]) continue;
    seen[ref.sid] = 1;
    let title = attr(b, ['title', 'alt', 'aria-label']);
    if (!title) title = cleanText(b);
    if (!title) continue;
    out.push(makeItem('v:' + ref.sid, title, resolveURL(pageURL, attr(b, ['data-src', 'data-original', 'src'])), classText(b, 'text-gold-dim'), []));
  }
  return out;
}
function videoEpisodes(html, pageURL) {
  const blocks = videoCardBlocks(html);
  const out = [];
  const seen = {};
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const l = groups('<a\\b[^>]*href=["\']([^"\']*/(?:series|video)/[^"\'/?#]+[^"\']*)["\']', b);
    if (!l) continue;
    const ref = videoRef(l[1]);
    if (!ref || ref.kind !== 'video') continue;
    const key = ref.sid.slice('video/'.length);
    if (seen[key]) continue;
    seen[key] = 1;
    const page = resolveURL(pageURL, l[1]);
    const media = dataHLS(b, pageURL);
    let title = attr(b, ['title']) || attr(b, ['alt']) || cleanText(b);
    const ep = strictEpisodeIndex(title, 0) || strictEpisodeIndex(cleanText(b), 0);
    out.push({ id: 'v1|' + key + '|' + (media || page), name: title,
      duration: durationTextSeconds(cleanText(b)), _ep: ep });
  }
  return normalizeEpisodes(out);
}
function dataHLS(block, pageURL) {
  const m = groups('data-hls=["\']([^"\']+)["\']', block);
  return m ? mediaURL(pageURL, m[1]) : '';
}

function videoList(slug, page) {
  let q = [];
  if (slug !== '0') q.push('category=' + slug);
  if (page > 1) q.push('page=' + page);
  const u = VIDEO_BASE + '/videos' + (q.length ? '?' + q.join('&') : '');
  const r = rq(u, { accept: 'text/html', referer: VIDEO_BASE + '/', timeout: 12000 });
  if (r.status !== 200) throw new Error('黄果视频站 HTTP ' + r.status);
  const items = videoCards(r.body, u);
  return { items: items, hasMore: items.length > 0 };
}

function videoSearch(q, opt) {
  opt = opt || {};
  const u = VIDEO_BASE + '/search?q=' + urlEncode(q);
  const r = rq(u, { accept: 'text/html', referer: VIDEO_BASE + '/', timeout: 7000, cloudflare: opt.cloudflare });
  if (r.status !== 200) throw new Error('黄果视频站 HTTP ' + r.status);
  let body = r.body;
  const a = body.indexOf('id="search-content"');
  if (a >= 0) body = body.slice(a);
  const b = body.indexOf('</section>');
  if (b >= 0) body = body.slice(0, b);
  return videoCards(body, u);
}

function videoDetail(sidRaw) {
  const sid = sidRaw.indexOf('series/') === 0 || sidRaw.indexOf('video/') === 0 ? sidRaw : 'series/' + sidRaw;
  const page = VIDEO_BASE + '/' + sid;
  const r = rq(page, { accept: 'text/html', referer: VIDEO_BASE + '/', timeout: 12000 });
  if (r.status !== 200) throw new Error('黄果视频站 HTTP ' + r.status);
  const h = r.body;
  let eps = sid.indexOf('video/') === 0 ? [] : videoEpisodes(h, page);
  if (!eps.length) {
    const m = dataHLS(h, page);
    if (m) eps = [{ id: 'v1||' + m, name: '第1集', duration: 0 }];
  }
  if (!eps.length) throw new Error('黄果视频站没有可播放分集');
  const cover = resolveURL(page, ogImage(h)) || '';
  return {
    title: pageTitle(h) || sid, cover: cover, desc: metaDescription(h), tags: [], actors: [],
    lines: [{ name: '视频站', episodes: normalizeEpisodes(eps) }],
  };
}

function videoPlay(episodeId) {
  const p = episodeId.split('|');
  let target = p.length >= 3 ? p.slice(2).join('|') : '';
  if (!target) throw new Error('黄果视频站分集无效');
  if (target.toLowerCase().indexOf('.m3u8') < 0 && target.toLowerCase().indexOf('.mp4') < 0) {
    const r = rq(target, { accept: 'text/html', referer: VIDEO_BASE + '/', timeout: 12000 });
    if (r.status !== 200) throw new Error('黄果视频站 HTTP ' + r.status);
    target = dataHLS(r.body, target) || '';
  }
  if (!target) throw new Error('黄果视频站未返回播放地址');
  const headers = { 'Referer': VIDEO_BASE + '/', 'Origin': VIDEO_BASE };
  if (target.toLowerCase().indexOf('.mp4') >= 0) return { streams: [{ url: target, format: 'mp4', name: '高清', headers: headers }] };
  return { streams: [resolveHLS(target, headers)] };
}

function resolveHLS(url, headers) {
  try {
    const plURL = url;
    const text = (rq(url, { accept: '*/*', referer: headers['Referer'], timeout: 6000 })).body;
    if (/^#EXT-X-STREAM-INF/m.test(text)) {
      const lines = text.split(/\r?\n/);
      let best = '', bestScore = -1, pending = null;
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t) continue;
        if (t.indexOf('#EXT-X-STREAM-INF:') === 0) {
          const h = groups('RESOLUTION\\s*=\\s*(\\d+)x(\\d+)', t);
          const bw = groups('(?:AVERAGE-)?BANDWIDTH\\s*=\\s*(\\d+)', t);
          pending = (h ? int(h[2]) * 100000 : 0) + (bw ? int(bw[1]) : 0);
          continue;
        }
        if (t.charAt(0) === '#') continue;
        if (pending != null && pending > bestScore) { bestScore = pending; best = resolveURL(plURL, t); }
        pending = null;
      }
      if (best) return { url: best, key: '', format: 'hls', name: '高清', headers: headers };
    }
  } catch (e) {}
  return { url: url, key: '', format: 'hls', name: '高清', headers: headers };
}


// ================= App源 (huangguo-old new API, renamed) =================
// Huangguo (new source) module. Direct connection, no relay, no keys.
// 2026-12-29: the old playlet API still lists dramas but every chapter's
// videoUrl was replaced with the same migration-teaching video. The new
// appFrontend script points at new API hosts serving /api/app/media/drama/*;
// this module uses that source. Guest (device) login is automatic.
const appFrontend = "https://d2pypzndaqisk.cloudfront.net";
const appFrontendHost = "d2pypzndaqisk.cloudfront.net";
const appDefaultAPIBase = "https://d31pgsjbfnn8fq.cloudfront.net";
const appFallbackAPIHosts = [
  appDefaultAPIBase,
  "https://d3g495gr5mf1dy.cloudfront.net",
  "https://adjasdhk.rlkfus.cn",
];
const appUserAgent =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1";
const appSessionFile = "huangguo-sanyuan-app-session.json";
const appPageSize = 30;
const appProtocolMaxAgeMs = 86400000;
const appZeroTime = "0001-01-01T00:00:00Z";
const appCategoryList = [
  // 最新上架排第一作组默认：与热门推荐同为32页（实测 p32=21条到底），语义上更贴「全部」
  { id: "latest", name: "最新上架" },
  { id: "hot_recommend", name: "热门推荐" },
  { id: "everyone_likes", name: "大家爱看" },
];

function appIsRecord(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function appStr(v) { return typeof v === "string" ? v.trim() : ""; }
function appFirstStr() {
  for (let i = 0; i < arguments.length; i++) {
    const t = appStr(arguments[i]);
    if (t) return t;
  }
  return "";
}
function appByteLength(v) { return host.utf8Encode(v).length; }

function appConcatBytes() {
  let len = 0;
  for (let i = 0; i < arguments.length; i++) len += arguments[i].length;
  const out = new Uint8Array(len);
  let off = 0;
  for (let i = 0; i < arguments.length; i++) { out.set(arguments[i], off); off += arguments[i].length; }
  return out;
}
function appPkcs7Pad(v) {
  const pad = 16 - (v.length % 16);
  const out = new Uint8Array(v.length + pad);
  out.set(v); out.fill(pad, v.length);
  return out;
}
function appPkcs7Unpad(v) {
  if (!v.length || v.length % 16) throw new Error("invalid padding length");
  const pad = v[v.length - 1];
  if (!pad || pad > 16 || pad > v.length) throw new Error("invalid padding");
  return v.slice(0, v.length - pad);
}
function appEncryptParam(params, access) {
  const plain = appPkcs7Pad(host.utf8Encode(JSON.stringify(params)));
  return host.base64Encode(host.aesCbcEncrypt(host.utf8Encode(access.paramKey), host.utf8Encode(access.paramIV), plain));
}
function appDecryptResponse(value, interfaceKey) {
  const packed = host.base64Decode(String(value).replace(/[\r\n]/g, ""));
  if (packed.length < 12) throw new Error("payload too short");
  const combined = appConcatBytes(host.utf8Encode(interfaceKey), packed.slice(0, 12));
  const half = combined.length >> 1;
  const salt = host.sha256(combined).slice(8, 24);
  const first = host.sha256(appConcatBytes(salt, combined.slice(0, half)));
  const second = host.sha256(appConcatBytes(combined.slice(half), salt));
  const key = appConcatBytes(first.slice(0, 8), second.slice(8, 24), first.slice(24));
  const iv = appConcatBytes(second.slice(0, 4), first.slice(12, 20), second.slice(28));
  const sealed = packed.slice(12);
  if (sealed.length % 16) throw new Error("ciphertext not block aligned");
  return appPkcs7Unpad(sealed.length ? host.aesCbcDecrypt(key, iv, sealed) : sealed);
}

function appValidProtocol(p) {
  return appIsRecord(p) && appByteLength(p.interfaceKey || "") > 0 && appByteLength(p.interfaceKey || "") <= 512 &&
    appByteLength(p.paramKey || "") === 16 && appByteLength(p.paramIV || "") === 16;
}
function appParseProtocol(script) {
  const value = (name) => {
    const m = new RegExp("[\"']" + name + "[\"']\\s*[:,]\\s*[\"']([^\"'\\\\\\r\\n]+)[\"']").exec(script);
    return m ? m[1] : "";
  };
  const protocol = {
    interfaceKey: value("interfaceKey"),
    paramKey: value("parameterKey"),
    paramIV: value("parameterIv"),
    imgKey: value("imgKey"),
  };
  if (!appValidProtocol(protocol)) throw new Error("黄果官网协议已变化，无法识别当前接口参数");
  return protocol;
}

function appEmptySession() {
  return { version: 2, deviceId: "", token: "", protocol: {}, apiBase: "", vidLine: "", imageHost: "", updatedAt: appZeroTime };
}
function appLoadSession() {
  try {
    const raw = host.loadState(appSessionFile);
    if (!raw || appByteLength(raw) > 16384) return appEmptySession();
    const s = JSON.parse(raw);
    if (!appIsRecord(s) || s.version !== 2) return appEmptySession();
    return Object.assign(appEmptySession(), s);
  } catch (e) { return appEmptySession(); }
}
function appSaveSession(state) {
  try { host.saveState(appSessionFile, JSON.stringify(state)); } catch (e) { /* session still usable */ }
}
function appSessionState() {
  const cached = host.cacheGet("state2");
  return cached !== null ? JSON.parse(cached) : appLoadSession();
}

function appFrontendScript() {
  const page = host.fetch({
    method: "GET", url: appFrontend + "/",
    headers: { Referer: appFrontend + "/", "User-Agent": appUserAgent },
    limit: 8 * 1024 * 1024, timeoutMs: 15000, followRedirects: true, direct: true,
  }).body;
  const pattern = /<(?:script|link)\b[^>]*(?:\bsrc|\bhref)=["']([^"']+)["']/gi;
  let m;
  while ((m = pattern.exec(page)) !== null) {
    const src = m[1];
    if (src.indexOf("/main-") < 0 || !src.endsWith(".js")) continue;
    let assetURL;
    try { assetURL = host.resolveUrl(appFrontend + "/", src); } catch (e) { continue; }
    let parsed;
    try { parsed = host.parseUrl(assetURL); } catch (e) { continue; }
    if (!parsed || parsed.hostname !== appFrontendHost) continue;
    return host.fetch({
      method: "GET", url: assetURL,
      headers: { Referer: appFrontend + "/", "User-Agent": appUserAgent },
      limit: 8 * 1024 * 1024, timeoutMs: 15000, followRedirects: true, direct: true,
    }).body;
  }
  throw new Error("黄果官网未提供可识别的接口脚本");
}
function appDiscoverAPIHosts(script) {
  const found = [];
  const pattern = /https:\/\/[a-z0-9.-]+\.(?:cloudfront\.net|rlkfus\.cn)/g;
  let m;
  while ((m = pattern.exec(script)) !== null) {
    if (m[0] !== appFrontend && found.indexOf(m[0]) < 0) found.push(m[0]);
    if (found.length >= 8) break;
  }
  return found;
}
function appProbeAPIHost(base) {
  const resp = host.fetch({
    method: "GET", url: base + "/api/app/ping/check",
    headers: { "User-Agent": appUserAgent },
    limit: 65536, timeoutMs: 4000, followRedirects: true, anyStatus: true, direct: true,
  });
  let ok = false;
  try { const p = JSON.parse(resp.body); ok = appIsRecord(p) && p.code === 200; } catch (e) { ok = false; }
  if (resp.status !== 200 || !ok) throw new Error(base + " API 健康检查失败 (HTTP " + resp.status + ")");
}

function appXUserAgent(deviceId) {
  return "BuildID=com.abc.Butterfly;SysType=ios;DevID=" + deviceId +
    ";Ver=1.0.0;DevType=iPhone;DeviceBrand=APPLE;DeviceModel=iPhone;SystemName=iOS;SystemVersion=18.7;Terminal=1;IsH5=1;Sid=00000000000000000000000000000000";
}
function appApiError(code, message) {
  const e = new Error("黄果 API 错误 " + code + ": " + message);
  e.apiCode = String(code);
  return e;
}
function appReadEnvelope(body, access) {
  let env;
  try { env = JSON.parse(body); } catch (e) { return { retry: e }; }
  if (!appIsRecord(env)) return { retry: new Error("API 返回格式异常") };
  const code = env.code === undefined ? "" : String(env.code);
  if (code && code !== "null" && code !== "200" && code !== "0") {
    throw appApiError(code, appFirstStr(env.msg, "请刷新登录凭证后重试").slice(0, 160));
  }
  if (!Object.prototype.hasOwnProperty.call(env, "data")) throw new Error("黄果 API 未返回数据");
  let payload = JSON.stringify(env.data);
  const hash = env.hash === true || (typeof env.hash === "string" && env.hash !== "" && env.hash !== "false" && env.hash !== "0");
  if (hash) {
    if (typeof env.data !== "string") return { retry: new Error("API 加密数据格式异常") };
    try { payload = host.utf8Decode(appDecryptResponse(env.data, access.interfaceKey)); }
    catch (e) { return { retry: e }; }
  }
  if (!payload || payload === "null") throw new Error("黄果 API 未返回数据，请稍后重试");
  return { payload };
}
function appQueryEscape(v) {
  return encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, "+");
}
function appRawRequest(base, method, apiPath, params, access) {
  let path = apiPath;
  let body = "";
  if (params !== null && params !== undefined) {
    const encrypted = appEncryptParam(params, access);
    if (method === "GET") path += (path.indexOf("?") >= 0 ? "&" : "?") + "data=" + appQueryEscape(encrypted);
    else body = JSON.stringify({ data: encrypted });
  }
  const headers = {
    Accept: "application/json", temp: "test",
    "X-User-Agent": appXUserAgent(access.deviceId),
    Origin: appFrontend, Referer: appFrontend + "/", "User-Agent": appUserAgent,
  };
  if (access.token) headers.Authorization = access.token;
  if (body) headers["Content-Type"] = "application/json";
  let resp;
  try {
    resp = host.fetch({ method, url: base + path, headers, body, limit: 20 * 1024 * 1024, timeoutMs: 15000, followRedirects: true, direct: true });
  } catch (e) {
    const status = Number(e && e.status) || 0;
    if (status === 403) throw new Error("Cloudflare 403 人机验证拦截，请点下方打开网站验证后重试");
    throw e;
  }
  const outcome = appReadEnvelope(resp.body, access);
  if (outcome.retry) throw outcome.retry;
  return JSON.parse(outcome.payload);
}

function appBootstrap(state) {
  let protocol = state.protocol;
  let script = "";
  const stale = !appValidProtocol(protocol) || !protocol.imgKey ||
    Date.now() - (Date.parse(state.updatedAt) || 0) > appProtocolMaxAgeMs;
  if (stale) {
    script = appFrontendScript();
    protocol = appParseProtocol(script);
    state.protocol = protocol;
    state.updatedAt = new Date().toISOString();
  }
  if (!state.deviceId) {
    state.deviceId = host.hexEncode(host.randomBytes(8)).toUpperCase() + String(Date.now());
  }
  const access = {
    interfaceKey: protocol.interfaceKey, paramKey: protocol.paramKey,
    paramIV: protocol.paramIV, imgKey: protocol.imgKey || "",
    token: state.token || "", deviceId: state.deviceId,
    apiBase: state.apiBase || "", vidLine: state.vidLine || "", imageHost: state.imageHost || "",
  };
  // Pick a live API host: saved -> script-discovered -> fallbacks.
  const candidates = [];
  const add = (u) => { if (u && candidates.indexOf(u) < 0) candidates.push(u); };
  add(access.apiBase);
  if (script) appDiscoverAPIHosts(script).forEach(add);
  appFallbackAPIHosts.forEach(add);
  let lastError = null;
  let base = "";
  for (const candidate of candidates) {
    if (host.cacheGet("apiFailure:" + candidate) !== null) continue;
    try { appProbeAPIHost(candidate); base = candidate; break; }
    catch (e) { lastError = e; host.cacheSet("apiFailure:" + candidate, "1", 60000); }
  }
  if (!base && script === "") {
    // Saved protocol but every known host failed: rediscover from appFrontend.
    script = appFrontendScript();
    for (const candidate of appDiscoverAPIHosts(script)) {
      if (candidates.indexOf(candidate) >= 0) continue;
      try { appProbeAPIHost(candidate); base = candidate; break; }
      catch (e) { lastError = e; }
    }
  }
  if (!base) throw new Error("黄果新 API 候选域名均不可用: " + (lastError ? lastError.message : ""));
  access.apiBase = base;
  state.apiBase = base;
  if (!access.token) {
    const waits = [0, 5000, 15000];
    let login = null;
    for (let i = 0; i < waits.length; i++) {
      if (waits[i]) host.sleep(waits[i]);
      try {
        login = appRawRequest(base, "POST", "/api/app/mine/login/h5",
          { devID: access.deviceId, isAppStore: false, sysType: "ios" }, access);
        break;
      } catch (e) {
        const frequent = e && (e.apiCode === "4007" || /4007|too frequently/i.test(e.message || ""));
        if (!frequent || i === waits.length - 1) throw new Error("黄果访客登录失败: " + e.message);
        if (i === 0) {
          state.deviceId = host.hexEncode(host.randomBytes(8)).toUpperCase() + String(Date.now());
          access.deviceId = state.deviceId;
          appSaveSession(state);
        }
      }
    }
    const token = appIsRecord(login) ? appStr(login.token) : "";
    if (!token || token.length > 4096 || /[\r\n\t ]/.test(token)) throw new Error("黄果访客登录未返回有效令牌");
    access.token = token;
    state.token = token;
  }
  if (!access.vidLine || !access.imageHost) {
    try {
      const cfg = appRawRequest(base, "GET", "/api/app/ping/domain/h5", null, access);
      for (const entry of (appIsRecord(cfg) && Array.isArray(cfg.sourceList) ? cfg.sourceList : [])) {
        const urls = (Array.isArray(entry.domain) ? entry.domain : []).map((d) => appStr(d && d.url)).filter(Boolean);
        if (entry.type === "VID" && urls.length) access.vidLine = urls[0];
        if (entry.type === "IMAGE" && urls.length) access.imageHost = urls[0];
      }
      state.vidLine = access.vidLine;
      state.imageHost = access.imageHost;
    } catch (e) { /* defaults below */ }
    if (!access.vidLine) access.vidLine = "https://mkkhsja.kuqawj.cn";
    if (!access.imageHost) access.imageHost = "https://zzxcvb.kuqawj.cn";
  }
  appSaveSession(state);
  return access;
}
function appCredentials() {
  const cached = host.cacheGet("access2");
  if (cached !== null) return JSON.parse(cached);
  return host.exclusive(() => {
    const current = host.cacheGet("access2");
    if (current !== null) return JSON.parse(current);
    const failure = host.cacheGet("accessError2");
    if (failure !== null) throw new Error(failure);
    const state = appSessionState();
    try {
      const access = appBootstrap(state);
      host.cacheSet("state2", JSON.stringify(state), 0);
      host.cacheSet("access2", JSON.stringify(access), 0);
      return access;
    } catch (e) {
      host.cacheSet("state2", JSON.stringify(state), 0);
      host.cacheSet("accessError2", e.message, /4007|too frequently/i.test(e.message || "") ? 300000 : 60000);
      throw e;
    }
  });
}
function appInvalidateToken(access) {
  host.exclusive(() => {
    const current = host.cacheGet("access2");
    if (current === null || JSON.parse(current).token !== access.token) return;
    const state = appSessionState();
    state.token = "";
    host.cacheSet("state2", JSON.stringify(state), 0);
    host.cacheSet("access2", null, 0);
    host.cacheSet("accessError2", null, 0);
    appSaveSession(state);
  });
}
function appFetchAPI(apiPath, params) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const access = appCredentials();
    try {
      return appRawRequest(access.apiBase, "GET", apiPath, params, access);
    } catch (e) {
      if (attempt === 0 && e && (e.apiCode === "5005" || e.apiCode === "5009")) {
        appInvalidateToken(access);
        continue;
      }
      // Upstream intermittently 404s right after guest login (observed
      // 2027-01-01 on media/search); one delayed retry rides it out.
      if (attempt === 0 && /HTTP 404/.test(String(e && e.message || ""))) {
        host.sleep(1200);
        continue;
      }
      throw e;
    }
  }
  throw new Error("黄果访客登录已失效，请稍后重试");
}

function appValidCategory(category) {
  return appCategoryList.some((c) => c.id === category);
}
function appCategories() {
  return appCategoryList.map((c) => ({ id: c.id, name: c.name }));
}
function appCoverURL(value) {
  const address = appStr(value);
  if (!address) return "";
  if (/^https?:\/\//i.test(address)) return address;
  let imageHost = "";
  try { imageHost = appCredentials().imageHost; } catch (e) { imageHost = ""; }
  if (!imageHost) imageHost = "https://zzxcvb.kuqawj.cn";
  return imageHost.replace(/\/+$/, "") + "/" + address.replace(/^\/+/, "");
}
function appTagNames(item) {
  const details = Array.isArray(item.tagDetails) ? item.tagDetails : [];
  const names = details.map((t) => appStr(t && t.name)).filter(Boolean);
  return names.length ? names : null;
}
function appCatalogDrama(item, categoryName) {
  const total = Number(item.totalEpisode || item.currentEpisode || 0);
  const cover = appCoverURL(appFirstStr(item.verticalCover, item.horizontalCover, item.coverUrl, item.cover));
  const drama = {
    id: host.dramaId("app:" + item.id),
    source: host.source,
    sourceId: "app:" + item.id,
    title: appFirstStr(item.title, item.name),
    name: appFirstStr(item.title, item.name),
    desc: appStr(item.summary),
    categoryName: categoryName || "",
    tags: appTagNames(item),
    totalEpisode: total,
    remark: total > 0 ? "全" + total + "集" : "",
    releaseStatus: item.updateStatus === 2 ? "finished" : "ongoing",
  };
  if (cover) { drama.cover = cover; drama.coverUrl = cover; }
  return drama;
}
function appCatalogPage(page, category) {
  page = Math.max(1, parseInt(page, 10) || 1);
  const wanted = category ? appCategoryList.filter((c) => c.id === category) : [appCategoryList[0]];
  if (!wanted.length) throw new Error("此分类已调整，请刷新分类列表");
  const items = [];
  const seen = {};
  let hasMore = false;
  for (const cat of wanted) {
    const result = appFetchAPI("/api/app/media/drama/topic/works", {
      topicId: cat.id, pageNumber: page, pageSize: appPageSize,
    });
    const list = appIsRecord(result) && Array.isArray(result.list) ? result.list : [];
    hasMore = hasMore || Boolean(result && result.hasNext);
    for (const item of list) {
      if (!appIsRecord(item) || !appStr(item.id) || seen[item.id]) continue;
      seen[item.id] = true;
      items.push(appCatalogDrama(item, cat.name));
    }
  }
  return { items, hasMore };
}
function appSearch(page, query) {
  page = Math.max(1, parseInt(page, 10) || 1);
  const keyword = appStr(query);
  if (!keyword) return { items: [], hasMore: false };
  const result = appFetchAPI("/api/app/media/appSearch", {
    keyword, kind: 4, pageNumber: page, pageSize: appPageSize, sortType: 1,
  });
  const list = appIsRecord(result) && Array.isArray(result.list) ? result.list : [];
  const items = list.filter((i) => appIsRecord(i) && appStr(i.id)).map((i) => appCatalogDrama(i, "搜索"));
  return { items, hasMore: Boolean(result && result.hasNext) };
}
function appDetail(sourceID) {
  const info = appFetchAPI("/api/app/media/info", { id: sourceID });
  const fields = appIsRecord(info) ? info : {};
  if (appStr(fields.id) && fields.id !== sourceID) throw new Error("黄果详情与请求剧集不符");
  let episodes = [];
  let page = 1;
  let hasNext = true;
  while (hasNext && page <= 20) {
    const cont = appFetchAPI("/api/app/media_content/list", {
      mediaId: sourceID, sortType: 0, pageNumber: page, pageSize: 200,
    });
    const list = appIsRecord(cont) && Array.isArray(cont.list) ? cont.list : [];
    episodes = episodes.concat(list.filter(appIsRecord));
    hasNext = Boolean(cont && cont.hasNext) && list.length > 0;
    page++;
  }
  const rawChapters = episodes.map((ep, index) => {
    const canPlay = Boolean(ep.canPlay);
    const preview = !canPlay && Boolean(ep.previewEnabled) ? appStr(ep.previewVideoUrl) : "";
    const videoUrl = canPlay ? appFirstStr(ep.videoUrl, ep.h265Url) : preview;
    const number = Number(ep.episodeNumber) > 0 ? Number(ep.episodeNumber)
      : strictEpisodeIndex(appFirstStr(ep.name, ""), 0);
    return {
      id: host.chapterId("app:" + sourceID, appFirstStr(ep.id, String(index + 1))),
      source: host.source,
      sourceId: appStr(ep.id),
      name: appFirstStr(ep.name, ""),
      duration: Number(ep.duration || ep.durationSeconds || 0),
      _ep: number,
      _preview: Boolean(preview),
      videoUrl,
      locked: !canPlay && !preview,
      price: Number(ep.price || 0),
      referer: appFrontend + "/",
    };
  });
  const chapters = normalizeEpisodes(rawChapters, true).map((ch) => {
    ch.currentEpisode = ch._ep;
    ch.title = ch.name + (ch._preview ? "（预览）" : "");
    ch.name = ch.title;
    delete ch._preview;
    return ch;
  });
  const drama = appCatalogDrama(Object.assign({ id: sourceID }, fields), "");
  drama.desc = appStr(fields.summary);
  return { drama, chapters: chapters.length ? chapters : null };
}
function appResolveMedia(task) {
  const chapter = appIsRecord(task) && appIsRecord(task.chapter) ? task.chapter : {};
  const videoURL = appStr(chapter.videoUrl);
  if (!videoURL) {
    throw new Error(chapter.locked
      ? "这一集需要解锁后才能播放（访客登录无完整权限）"
      : "此分集没有可用的播放地址");
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const access = appCredentials();
    let address = videoURL;
    if (!/^https?:\/\//i.test(address)) {
      address = access.apiBase + "/api/app/vid/h5/m3u8/" + address.replace(/^\/+/, "");
    }
    address += (address.indexOf("?") >= 0 ? "&" : "?") +
      "token=" + appQueryEscape(access.token) + "&c=" + appQueryEscape(access.vidLine);
    try {
      const result = host.fetchPlaylist({ url: address, referer: appFrontend + "/" });
      return { url: result.url, playlist: result.playlist, referer: appFrontend + "/", durationMs: result.durationMs };
    } catch (e) {
      const msg = String(e && e.message || "");
      if (attempt === 0 && /5005|5009/.test(msg)) { appInvalidateToken(access); continue; }
      if (/403/.test(msg)) throw new Error("Cloudflare 403 人机验证拦截，请回主页打开网站验证后重试");
      throw e;
    }
  }
  throw new Error("黄果播放会话已失效，请稍后重试");
}
function appCoverAddress(drama, sourceID) {
  const info = appFetchAPI("/api/app/media/info", { id: sourceID });
  const fields = appIsRecord(info) ? info : {};
  const address = appCoverURL(appFirstStr(fields.verticalCover, fields.horizontalCover, fields.coverUrl, fields.cover));
  if (address) return address;
  throw new Error("详情暂未返回海报地址");
}
function appCoverDecrypt() {
  let imgKey = "";
  try { imgKey = appCredentials().imgKey || ""; } catch (e) { imgKey = ""; }
  if (!imgKey) imgKey = "2019ysapp7527";
  return [{ type: "xor", key: host.hexEncode(host.utf8Encode(imgKey)), limit: 100 }];
}


// ================= xiaoguo adapter (api 2, grouped) =================
// 每组 defaultId 是宿主「全部」/组默认对应的大列表频道：
// AI站最近上新84页（精选推荐只有3页，不能作全部）、视频站真「全部」、
// App源最新上架32页（与热门推荐同深度）。
const GROUP_DEFS = [
  { group: 'AI站', defaultId: 'ai-newest', cats: AI_CHANNELS.map(function (c) { return { id: 'ai-' + c.slug, name: c.name, group: 'AI站', layout: 'vertical' }; }) },
  { group: '视频站', defaultId: 'video-0', cats: VIDEO_CHANNELS.map(function (c) { return { id: 'video-' + c.slug, name: c.name, group: '视频站', layout: 'vertical' }; }) },
  { group: 'App源', defaultId: 'app-latest', cats: appCategoryList.map(function (c) { return { id: 'app-' + c.id, name: c.name, group: 'App源', layout: 'vertical' }; }) },
];
const ALL_CATS = GROUP_DEFS.reduce(function (a, g) { return a.concat(g.cats); }, []);
function catById(id) { return ALL_CATS.filter(function (c) { return c.id === id; })[0] || null; }
function groupDefault(g) { return catById(g.defaultId) || g.cats[0]; }
// 宿主「全部」可能传 ''、'all'、'全部'、'latest'（现有模块证据），也可能传组名
// 或带组前缀的全部标识；全部映射到对应组的大列表默认频道。
function resolveCategory(category) {
  const c = String(category == null ? '' : category).trim();
  const exact = catById(c);
  if (exact) return exact;
  for (let i = 0; i < GROUP_DEFS.length; i++) {
    if (GROUP_DEFS[i].group === c) return groupDefault(GROUP_DEFS[i]);
  }
  const low = c.toLowerCase();
  if (c === '' || low === 'all' || c === '全部' || low === 'latest' || low === 'new' || c === '最新') {
    return groupDefault(GROUP_DEFS[0]);
  }
  const prefixGroup = { 'ai-': 0, 'video-': 1, 'app-': 2 };
  for (const p in prefixGroup) {
    if (low.indexOf(p) === 0) {
      const rest = low.slice(p.length);
      if (rest === '' || rest === 'all' || rest === '全部' || rest === 'latest') {
        return groupDefault(GROUP_DEFS[prefixGroup[p]]);
      }
    }
  }
  for (let i = 0; i < GROUP_DEFS.length; i++) {
    const gname = GROUP_DEFS[i].group;
    if (c.indexOf(gname) >= 0 && (c.indexOf('全部') >= 0 || low.indexOf('all') >= 0)) {
      return groupDefault(GROUP_DEFS[i]);
    }
  }
  return null;
}
function categories() { return ALL_CATS.map(function (c) { return { id: c.id, name: c.name, group: c.group, layout: c.layout }; }); }
function validCategory(category) { return resolveCategory(category) !== null; }
function catalogPage(page, category) {
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const cat = resolveCategory(category) || groupDefault(GROUP_DEFS[0]);
  let r;
  if (cat.id.indexOf('ai-') === 0) r = aiList(cat.id.slice(3), pg);
  else if (cat.id.indexOf('video-') === 0) r = videoList(cat.id.slice(6), pg);
  else r = appCatalogPage(pg, cat.id.slice(4));
  const items = (r.items || []).map(function (it) { it.categoryName = cat.name; return it; });
  return { items: items, hasMore: !!r.hasMore, page: pg, group: cat.group, layout: 'vertical',
    category: { id: cat.id, name: cat.name, group: cat.group, layout: 'vertical' } };
}
function search(page, keyword) {
  const pg = Math.max(1, parseInt(page, 10) || 1);
  const q = String(keyword || '').trim();
  if (!q) return { items: [], hasMore: false, page: pg };
  const groupsOut = [];
  let firstErr = null, aiHasMore = false;
  let base = '';
  try { base = ensureAIBase(); } catch (e) { firstErr = e; }
  if (base) {
    try {
      const j = rqJson(base + '/api/search?q=' + urlEncode(q) + '&page=' + pg + '&size=24', { referer: base + '/', timeout: 8000 });
      const aiItems = aiJSONCards(j, base);
      groupsOut.push(aiItems);
      const p = j && j.data && j.data.pagination ? j.data.pagination : null;
      const totalPages = p ? int(p.pages || p.total_pages || p.totalPages) : 0;
      aiHasMore = totalPages > 0 ? (pg < totalPages && aiItems.length > 0) : (aiItems.length >= 24);
    } catch (e) { if (!firstErr) firstErr = e; }
  }
  if (pg === 1) {
    try { groupsOut.push(videoSearch(q)); } catch (e) { if (!firstErr) firstErr = e; }
    try { groupsOut.push(appSearch(1, q).items); } catch (e) { if (!firstErr) firstErr = e; }
  }
  const merged = [], seen = {};
  groupsOut.forEach(function (g) { (g || []).forEach(function (it) {
    if (!it || seen[it.sourceId]) return; seen[it.sourceId] = 1; merged.push(it);
  }); });
  if (!merged.length && firstErr && !groupsOut.length) throw firstErr;
  return { items: merged, hasMore: aiHasMore, page: pg, group: 'AI站', layout: 'vertical' };
}
function parseSourceId(sourceId) {
  const s = String(sourceId || '');
  if (s.indexOf('video:') === 0) return { sub: 'video', ref: s.slice(6) };
  if (s.indexOf('app:') === 0) return { sub: 'app', ref: s.slice(4) };
  if (s.indexOf('ai:') === 0) return { sub: 'ai', ref: s.slice(3) };
  return { sub: 'ai', ref: s };
}
function detail(sourceId) {
  const sid = parseSourceId(sourceId);
  const fullId = sid.sub + ':' + sid.ref;
  if (sid.sub === 'app') {
    const d = appDetail(sid.ref);
    d.drama.kind = 'video'; d.drama.layout = 'vertical'; d.drama.open = 'detail';
    return d;
  }
  const det = sid.sub === 'video' ? videoDetail(sid.ref) : aiDetail(sid.ref);
  const eps = (det.lines && det.lines[0] && det.lines[0].episodes) || [];
  const chapters = eps.map(function (e, i) {
    const epNum = int(e._ep) || (sid.sub === 'ai' ? int(e.id) : 0) || i + 1;
    const epName = normalizeEpName(e.name, epNum);
    return { id: host.chapterId(fullId, String(e.id)), source: host.source,
      title: epName, name: epName, duration: int(e.duration),
      currentEpisode: epNum, episode: epNum,
      videoUrl: JSON.stringify(sid.sub === 'ai' ? { sub: 'ai', id: sid.ref, ep: epNum } : { sub: 'video', ep: String(e.id) }),
      referer: sid.sub === 'video' ? VIDEO_BASE + '/' : ((AI.base || '') + '/') };
  }).sort(function (a, b) { return a.currentEpisode - b.currentEpisode; });
  return { drama: { id: host.dramaId(fullId), source: host.source, sourceId: fullId,
      title: det.title, name: det.title, cover: det.cover || '', coverUrl: det.cover || '',
      desc: det.desc || '', intro: det.desc || '', tags: det.tags || null,
      totalEpisode: chapters.length, episodeCount: chapters.length,
      kind: 'video', layout: 'vertical', open: 'detail' },
    chapters: chapters };
}
function originOf(u) { const m = String(u || '').match(/^(https?:\/\/[^\/]+)/i); return m ? m[1] : ''; }
function mediaResult(stream, referer) {
  const headers = stream.headers || {};
  const ref = headers['Referer'] || referer || '';
  const credentials = { userAgent: WEB_UA, referer: ref, origin: headers['Origin'] || originOf(ref) };
  const extra = {};
  Object.keys(headers).forEach(function (k) {
    if (!/^(referer|origin|user-agent)$/i.test(k)) extra[k] = headers[k];
  });
  if (Object.keys(extra).length) credentials.headers = extra;
  const result = { url: stream.url, referer: ref, credentials: credentials };
  if (Object.keys(extra).length) result.headers = extra;
  if (/\.m3u8(\?|$)/i.test(stream.url) && typeof host.fetchPlaylist === 'function') {
    try {
      const pl = host.fetchPlaylist({ url: stream.url, referer: ref, credentials: credentials, headers: extra });
      if (pl && pl.playlist && String(pl.playlist).indexOf('#EXTM3U') >= 0) {
        result.url = pl.url || stream.url;
        result.playlist = pl.playlist;
        if (pl.durationMs) result.durationMs = pl.durationMs;
      }
    } catch (e) { /* keep direct url + credentials for the player */ }
  }
  return result;
}
function resolveMedia(task) {
  const chapter = (task && task.chapter) || {};
  let info = null;
  try { info = JSON.parse(String(chapter.videoUrl || '')); } catch (e) { info = null; }
  if (!info || !info.sub) return appResolveMedia(task);
  const out = info.sub === 'video' ? videoPlay(String(info.ep || '')) : aiPlay(String(info.id || ''), int(info.ep) || 1);
  const streams = (out && out.streams) || [];
  if (!streams.length) throw new Error('未返回播放地址');
  const referer = info.sub === 'video' ? VIDEO_BASE + '/' : ((AI.base || '') + '/video/' + info.id + '/');
  const result = mediaResult(streams[0], referer);
  if (streams.length > 1) result.variants = streams.slice(1).map(function (s) { return mediaResult(s, referer); });
  return result;
}
function coverAddress(drama, sourceId) {
  const c = drama && (drama.cover || drama.coverUrl);
  if (c) return String(c);
  const sid = parseSourceId(sourceId || (drama && drama.sourceId) || '');
  if (sid.sub === 'app' && sid.ref) return appCoverAddress(drama, sid.ref);
  throw new Error('暂未返回海报地址');
}
function hexText(t) { let o = ''; for (let i = 0; i < t.length; i++) o += ('0' + t.charCodeAt(i).toString(16)).slice(-2); return o; }
function coverDecrypt(address) {
  const t = String(address || '');
  if (!/^https?:\/\//i.test(t)) return [];
  const tf = coverTransformFor(t);
  if (!tf) return [];
  if (tf.type === 'aes') {
    // Site declares padding none; host pkcs7 strips the trailing pad block
    // the same way mrds/anwang verified on device for this cover family.
    return [{ type: 'aes-cbc', key: hexText(tf.key), iv: hexText(tf.iv), padding: 'pkcs7' }];
  }
  let imgKey = tf.key;
  try { imgKey = appCredentials().imgKey || imgKey; } catch (e) {}
  return [{ type: 'xor', key: hexText(imgKey), limit: tf.maxBytes || 100 }];
}
module.exports = { categories, validCategory, catalogPage, search, detail, resolveMedia, coverAddress, coverDecrypt };
