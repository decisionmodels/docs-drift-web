(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const send = (name) => {
    const id = document.body.dataset.umami; if (!id || navigator.webdriver || navigator.doNotTrack === '1') return;
    const q = new URLSearchParams(location.search), keep = new URLSearchParams();
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (q.get(k)) keep.set(k, q.get(k).slice(0, 60));
    let ref = ''; try { const r = new URL(document.referrer); if (r.host !== location.host) ref = r.origin + r.pathname; } catch {}
    const url = location.pathname + (keep.size ? '?' + keep : '');
    fetch('https://bh-analytics.app.mintapis.com/api/send', { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'event', payload: { website: id, hostname: location.hostname, language: navigator.language, screen: '', title: document.title, url, referrer: ref, ...(name ? { name } : {}) } }) }).catch(() => {});
  };
  send();
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-ev]'); if (t) send(t.dataset.ev);
    const c = e.target.closest('[data-copy]'); if (!c) return;
    const src = $(c.dataset.copy); navigator.clipboard.writeText(src.innerText).then(() => { const o = c.textContent; c.textContent = c.dataset.done; setTimeout(() => (c.textContent = o), 1600); });
  });
  document.querySelectorAll('form[data-ev-submit]').forEach((f) => f.addEventListener('submit', () => { send(f.dataset.evSubmit); const u = new URLSearchParams(location.search); for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (u.get(k)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = u.get(k).slice(0, 60); f.append(i); } }));

  const form = $('#check'); if (!form) return;
  const T = JSON.parse($('#ui').textContent), EX = JSON.parse($('#example').textContent);
  const change = $('#change'), docs = $('#docs'), out = $('#result'), btn = $('#run');
  const label = btn.textContent;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const fill = (s, o) => s.replace(/\{(\w)\}/g, (_, k) => o[k]);
  const own = () => { $('#clear').hidden = !(change.value === EX.change && docs.value === EX.docs); $('#reset').hidden = !$('#clear').hidden; };
  change.addEventListener('input', own); docs.addEventListener('input', own); own();
  $('#clear').onclick = () => { change.value = docs.value = ''; own(); out.replaceChildren(); change.focus(); };
  $('#reset').onclick = () => { change.value = EX.change; docs.value = EX.docs; own(); out.replaceChildren(); };
  const fail = (msg) => { const p = el('p', 'error', msg); p.setAttribute('role', 'alert'); out.replaceChildren(p); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const example = change.value === EX.change && docs.value === EX.docs;
    send(example ? 'check_example' : 'check_own');
    btn.disabled = true; btn.textContent = T.running; form.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch('/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ change: change.value, docs: docs.value }) });
      const d = await res.json().catch(() => ({ error: 'other' }));
      if (!res.ok) { fail(fill(T.err[d.error] || T.err.other, { d: d.detail || '', m: Math.max(1, Math.ceil((d.retry || 60) / 60)) })); return; }
      render(d); send(d.passages.some((p) => p.status !== 'ok') ? 'check_found' : 'check_clear');
    } catch { fail(T.err.network); } finally { btn.disabled = false; btn.textContent = label; form.removeAttribute('aria-busy'); }
  });
  function render(d) {
    const bad = d.passages.filter((p) => p.status !== 'ok'), box = el('div', 'sheet');
    const head = el('div', 'sheet-head'); const ti = el('h2', bad.length ? 'bad' : 'good', bad.length ? (bad.length === 1 ? T.found1 : fill(T.foundN, { n: bad.length })) : d.stats.checked ? T.none : T.unrelated); ti.tabIndex = -1;
    head.append(ti, el('p', 'meta', fill(T.meta, { c: d.stats.checked, a: d.stats.sentences, k: d.stats.changes, s: (d.ms / 1000).toFixed(1) })));
    if (d.source) { const a = el('a', 'src', d.title || d.source); a.href = d.source; a.rel = 'nofollow noopener'; a.target = '_blank'; const p = el('p', 'meta', T.page + ': '); p.append(a); head.append(p); }
    box.append(head);
    const rest = d.stats.sentences - d.stats.checked - d.stats.dropped, notes = [];
    if (d.stats.changes > d.stats.changesUsed) notes.push(fill(T.cut, { n: d.stats.changes - d.stats.changesUsed }));
    if (rest > 0) notes.push(fill(T.skipped, { n: rest })); if (d.stats.dropped) notes.push(fill(T.dropped, { n: d.stats.dropped }));
    const doc = el('div', 'doc'); let last = null; const long = d.passages.length > 40;
    for (const p of d.passages) {
      if (long && p.status === 'ok') continue;
      if (p.heading !== last) { last = p.heading; if (last) doc.append(el('p', 'doc-h', last)); }
      const row = el('div', 'row ' + p.status), txt = el('p', 'txt');
      if (p.status === 'ok') { txt.textContent = p.text; row.append(txt); doc.append(row); continue; }
      txt.append(el('mark', '', p.text)); row.append(txt);
      const n = el('div', 'note'), l = el('p', 'verdict'), pc = Math.min(99, Math.round(p.drift * 100));
      l.append(el('b', '', pc + ' %'), ' ' + T.prob + ' · ' + T[p.status]); n.append(l);
      if (p.change) {
        const w = el('p', 'why', T.conflict + (p.change.file ? ' ' + p.change.file : '') + ': ');
        if (p.change.before || p.change.after) { if (p.change.before) w.append(el('del', '', p.change.before.slice(0, 200))); if (p.change.after) w.append(' ', el('ins', '', p.change.after.slice(0, 200))); } else w.append(el('ins', '', p.change.text));
        n.append(w);
      }
      row.append(n); doc.append(row);
    }
    if (!bad.length) doc.prepend(el('p', 'clear', d.stats.checked ? T.noneText : T.unrelatedText));
    box.append(doc); if (notes.length) box.append(el('p', 'meta pad', notes.join(' ')));
    const cta = $('#after').content.cloneNode(true);
    const y = cta.querySelector('pre code'); if (y && d.source) y.textContent = y.textContent.replace(/\n*$/, `\n          docs-urls: ${d.source}\n`);
    out.replaceChildren(box, cta); ti.focus({ preventScroll: true });
    out.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
})();
