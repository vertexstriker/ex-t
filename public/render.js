// Markdown, maths, code and drawings. Model output is untrusted: raw HTML is escaped, then everything passes a strict allowlist.
const ICON = {
  box: 'M5 10h14v10H5zM6.500 7h11M8 4h8', books: 'M4 5h4v15H4zM8 5h4v15H8zM13.500 6l3.800-1 3.700 14-3.800 1z', spark: 'M4 14h16v6H4zM8 14v-3h8v3M6 4v4M4 6h4M13 4h.01M18 6h.01M16 9h.01', mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM5.500 11a6.500 6.500 0 0013 0M12 17.500V21',
  snow: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500', glasses: 'M3.500 8.500h5a2 2 0 012 2v1.500a4 4 0 01-8 0V9.500a1 1 0 011-1zM15.500 8.500h5a1 1 0 011 1V12a4 4 0 01-8 0v-1.500a2 2 0 012-2zM10.500 10.500q1.500-1 3 0M5 12.800l2.200-2.200M16.500 12.800l2.200-2.200',
  chev: 'M7 10l5 5 5-5', find: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5', laptop: 'M5 5h14v10H5zM2 19h20', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  gear: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4',
  panel: 'M4 5h16v14H4zM9.500 5v14', code: 'M8 7l-5 5 5 5M16 7l5 5-5 5', ball: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8l4 3-1.500 4.500h-5L8 11zM12 3v5M16 11l5-1M14.500 15.500l3 4M9.500 15.500l-3 4M8 11l-5-1',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', menu: 'M4 7h16M4 12h16M4 17h10', dots: 'M5 12h.01M12 12h.01M19 12h.01',
  clip: 'M20 11l-8.5 8.5a5 5 0 01-7-7L13 4a3.3 3.3 0 014.7 4.7l-8.5 8.5a1.7 1.7 0 01-2.4-2.4L14.500 7',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', bulb: 'M9 18h6M10 21h4M8.500 15a6 6 0 117 0c-.6.5-.8 1-.8 1.600H9.300c0-.6-.2-1.100-.8-1.600z',
  up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', stop: 'M7 7h10v10H7z', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', check: 'M5 12l5 5 9-10',
  redo: 'M20 11a8 8 0 10-2 6M20 5v6h-6', edit: 'M4 20h4L19 9l-4-4L4 16z', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', folder: 'M3 6h6l2 2h10v11H3z',
  save: 'M12 4v11M7 11l5 5 5-5M5 20h14', bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19',
  moon: 'M20 14A8.500 8.500 0 0110 4a8.500 8.500 0 1010 10z', file: 'M6 3h8l4 4v14H6zM14 3v4h4'
};
const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === 'icon' ? e.innerHTML = icon(v) : k === 'label' ? (e.setAttribute('aria-label', v), e.title = v) : e[k] = v;
  e.append(...kids.filter(k => k != null));
  return e;
}

const Render = (() => {
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const INLINE = [[/^\$\$([\s\S]+?)\$\$/, 1], [/^\\\[([\s\S]+?)\\\]/, 1], [/^\\\(([\s\S]+?)\\\)/, 0], [/^\$(?![\s$])((?:\\.|[^$\\\n])*?[^\s$\\])\$(?!\d)/, 0]];
  const renderer = t => `<span data-math="${t.block ? 1 : 0}">${esc(t.tex)}</span>`;
  marked.use({
    gfm: true, breaks: true,
    extensions: [
      { name: 'mathBlock', level: 'block', start: s => s.match(/(^|\n)(\$\$|\\\[)/)?.index,
        tokenizer(s) {
          const m = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(s);
          if (m) return { type: 'mathBlock', raw: m[0], tex: m[1] ?? m[2], block: true };
        }, renderer: t => `<p>${renderer(t)}</p>` },
      { name: 'math', level: 'inline', start: s => s.match(/\$|\\[([]/)?.index,
        tokenizer(s) { for (const [re, block] of INLINE) { const m = re.exec(s); if (m) return { type: 'math', raw: m[0], tex: m[1], block }; } }, renderer }
    ],
    renderer: {
      html: h => esc(typeof h === 'string' ? h : h.text),
      image: (href, t, text) => esc(text || href),
      checkbox: on => on ? '☑ ' : '☐ ',
      code: (code, lang) => `<pre data-lang="${esc((lang || '').split(/\s/)[0])}"><code>${esc(code)}</code></pre>`
    }
  });
  const CLEAN = {
    ALLOWED_TAGS: 'p br strong em del h1 h2 h3 h4 h5 h6 ul ol li a code pre blockquote hr table thead tbody tr th td span'.split(' '),
    ALLOWED_ATTR: ['href', 'align', 'start', 'data-math', 'data-lang'], ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true
  };

  async function copy(btn, text) {
    try { await navigator.clipboard.writeText(text); } catch { return toast("Your browser blocked copying. Select the text and copy it instead."); }
    btn.innerHTML = icon('check'); setTimeout(() => btn.innerHTML = icon('copy'), 1400);
  }
  function svgImage(src) {
    const at = src.indexOf('<svg'); // drop any prolog
    let s = src.slice(at);
    if (!/<svg[^>]*\sxmlns=/.test(s)) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    return { s, url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s) };
  }
  async function toPng(img) {
    const w = img.naturalWidth || 1024, h = img.naturalHeight || 1024, k = Math.max(1, 1600 / Math.max(w, h));
    const c = el('canvas', { width: w * k, height: h * k });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error()), 'image/png'));
  }

  function into(box, text, final) {
    const frag = DOMPurify.sanitize(marked.parse(text), CLEAN);
    for (const a of frag.querySelectorAll('a')) {
      if (/^https?:\/\//i.test(a.getAttribute('href') || '')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } else a.removeAttribute('href');
    }
    for (const m of frag.querySelectorAll('[data-math]')) {
      const block = m.dataset.math === '1';
      m.className = 'math'; if (block) m.dataset.d = 1;
      try { katex.render(m.textContent, m, { displayMode: block, throwOnError: false, maxExpand: 200 }); } catch {}
    }
    for (const t of frag.querySelectorAll('table')) { const w = el('div', { className: 'scroll' }); t.replaceWith(w); w.append(t); }
    for (const pre of frag.querySelectorAll('pre')) {
      const lang = pre.dataset.lang || '', code = pre.querySelector('code'), src = code?.textContent ?? pre.textContent;
      const cb = el('div', { className: 'cb' }), name = el('span', { textContent: lang || 'text' });
      const cap = el('div', { className: 'cap' }, name);
      pre.replaceWith(cb); cb.append(cap, pre);
      if (final && code && lang && window.hljs?.getLanguage(lang)) { code.innerHTML = hljs.highlight(src, { language: lang, ignoreIllegals: true }).value; }
      if (final && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(src) && /<\/svg>\s*$/.test(src)) {
        const { s, url } = svgImage(src), img = el('img', { alt: 'Drawing by ex-t' }), pic = el('div', { className: 'pic' }, img);
        img.onload = () => {
          name.textContent = 'Drawing'; pre.hidden = true; cap.after(pic);
          const code = el('button', { className: 'tx', textContent: 'Show code' });
          code.onclick = () => { pre.hidden = !pre.hidden; code.textContent = pre.hidden ? 'Show code' : 'Hide code'; };
          name.after(code);
          if (App.canSave) {
            const save = el('button', { className: 'tx', textContent: 'Save PNG' }), save2 = el('button', { className: 'tx', textContent: 'Save SVG' });
            save.onclick = async () => { try { App.save('ex-t drawing.png', await toPng(img)); } catch { toast("The PNG couldn't be made. Save the SVG instead."); } };
            save2.onclick = () => App.save('ex-t drawing.svg', s);
            code.after(save, save2);
          }
        };
        img.src = url;
      }
      const c = el('button', { className: 'ic', type: 'button', label: 'Copy code', icon: 'copy' });
      c.onclick = () => copy(c, src);
      cap.append(c);
    }
    box.replaceChildren(frag);
  }
  const findDrawing = t => /```(?:svg|xml|html)?\s*\n\s*((?:<\?xml[^>]*>\s*)?<svg[\s>][\s\S]*?<\/svg>)\s*\n?```/.exec(t)?.[1] || null;
  return { into, copy, svgImage, findDrawing };
})();
