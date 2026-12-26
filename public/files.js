// Turns picked files into something the model can read: extracted text for documents, a shrunk JPEG for images.
const Files = (() => {
  const loaded = {};
  const lib = url => loaded[url] ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = url; s.onload = ok;
    s.onerror = () => { delete loaded[url]; no(new Error('The file reader could not load. Check your connection and try again.')); };
    document.head.append(s);
  });
  const PDF = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  const ZIP = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
  const IMG_MAX = 220000; // base64 characters; must fit one database document
  const TEXT_MAX = 180000; // JSON bytes per document
  const bytes = s => new TextEncoder().encode(s).length;

  function shrink(source, w, h) {
    let side = Math.min(1400, Math.max(w, h)), q = .85, url;
    for (let i = 0; i < 9; i++) {
      const k = side / Math.max(w, h), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(source, 0, 0, c.width, c.height);
      url = c.toDataURL('image/jpeg', q);
      if (url.length < IMG_MAX) break;
      side *= .85; q = Math.max(.6, q - .06);
    }
    return url.split(',')[1];
  }
  async function image(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); }
    catch { throw new Error(`${file.name} can't be opened as an image here. Try a JPEG or PNG.`); }
    const data = shrink(bmp, bmp.width, bmp.height);
    bmp.close();
    return [{ kind: 'image', name: file.name, data }];
  }

  async function pdf(file) {
    await lib(PDF + 'pdf.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF + 'pdf.worker.min.js';
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise; }
    catch (e) { throw new Error(e?.name === 'PasswordException' ? `${file.name} is password protected. Remove the password and attach it again.` : `${file.name} couldn't be read as a PDF.`); }
    const pages = [];
    let chars = 0, size = 0;
    for (let n = 1; n <= doc.numPages && size < TEXT_MAX; n++) {
      const items = (await (await doc.getPage(n)).getTextContent()).items;
      const t = items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('');
      chars += t.trim().length; size += bytes(t);
      pages.push(`[Page ${n}]\n${t}`);
    }
    if (chars > 20 * pages.length) return text(file, pages.join('\n\n'), doc.numPages > pages.length);
    // Scanned document: no text layer, so send pictures of the first pages.
    const out = [], count = Math.min(doc.numPages, 4);
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n), v0 = page.getViewport({ scale: 1 });
      const v = page.getViewport({ scale: 1400 / Math.max(v0.width, v0.height) });
      const c = document.createElement('canvas');
      c.width = v.width; c.height = v.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
      out.push({ kind: 'image', name: `${file.name}, page ${n} of ${doc.numPages}`, data: shrink(c, c.width, c.height) });
    }
    if (doc.numPages > count) out[0].warn = `Scanned file: only the first ${count} of ${doc.numPages} pages were attached.`;
    return out;
  }

  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const all = (n, t) => [...n.getElementsByTagNameNS('*', t)];
  async function office(file, ext) {
    await lib(ZIP);
    let zip;
    try { zip = await JSZip.loadAsync(file); } catch { throw new Error(`${file.name} is damaged or password protected.`); }
    const read = async p => { const f = zip.file(p); return f ? xml(await f.async('string')) : null; };
    const para = p => all(p, '*').map(n => n.localName === 't' ? n.textContent : n.localName === 'tab' && n.parentNode.localName === 'r' ? '\t' : n.localName === 'br' ? '\n' : '').join('');
    if (ext === 'docx') {
      const d = await read('word/document.xml');
      if (!d) throw new Error(`${file.name} isn't a readable Word document.`);
      const block = n => [...n.children].map(c =>
        c.localName === 'p' ? para(c) :
        c.localName === 'tbl' ? all(c, 'tr').map(r => all(r, 'tc').map(x => all(x, 'p').map(para).join(' ')).join(' | ')).join('\n') :
        c.localName === 'sdt' || c.localName === 'sdtContent' ? block(c) : '').join('\n');
      return text(file, block(all(d, 'body')[0]));
    }
    if (ext === 'pptx') {
      const names = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
      const out = [];
      for (const [i, n] of names.entries()) out.push(`[Slide ${i + 1}]\n` + all(await read(n), 'p').map(para).filter(Boolean).join('\n'));
      return text(file, out.join('\n\n'));
    }
    const strings = await read('xl/sharedStrings.xml');
    const shared = strings ? all(strings, 'si').map(s => all(s, 't').map(t => t.textContent).join('')) : [];
    const wb = await read('xl/workbook.xml'), rels = await read('xl/_rels/workbook.xml.rels');
    if (!wb || !rels) throw new Error(`${file.name} isn't a readable workbook.`);
    const target = Object.fromEntries(all(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target').replace(/^\/xl\/|^\//, '')]));
    const col = ref => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
    const out = [];
    for (const s of all(wb, 'sheet')) {
      const id = [...s.attributes].find(a => a.localName === 'id' && a.name !== 'id')?.value;
      const d = await read('xl/' + target[id]);
      if (!d) continue;
      const rows = all(d, 'row').map(r => {
        const cells = [];
        all(r, 'c').forEach((c, i) => {
          const v = all(c, 'v')[0]?.textContent ?? '', at = c.getAttribute('r');
          cells[at ? col(at) : i] = c.getAttribute('t') === 's' ? shared[v] : c.getAttribute('t') === 'inlineStr' ? all(c, 't').map(t => t.textContent).join('') : v;
        });
        return Array.from(cells, x => x ?? '').join('\t');
      });
      out.push(`[Sheet: ${s.getAttribute('name')}] (dates may appear as Excel serial numbers)\n${rows.join('\n')}`);
    }
    return text(file, out.join('\n\n'));
  }

  function text(file, full, cut = false) {
    if (!full.trim()) throw new Error(`${file.name} has no readable text.`);
    let t = full;
    while (bytes(JSON.stringify(t)) > TEXT_MAX) t = t.slice(0, Math.floor(t.length * Math.min(.95, TEXT_MAX / bytes(JSON.stringify(t)))));
    const f = { kind: 'doc', name: file.name, text: t };
    if (cut || t.length < full.length) f.warn = 'Too long to read in full: only the first part was attached.';
    return [f];
  }

  async function read(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (file.size > 40e6) throw new Error(`${file.name} is over 40 MB. Attach a smaller file.`);
    if (ext === 'svg') return text(file, await file.text());
    if (file.type.startsWith('image/')) return image(file);
    if (ext === 'pdf' || file.type === 'application/pdf') return pdf(file);
    if (['docx', 'xlsx', 'pptx'].includes(ext)) return office(file, ext);
    if (['doc', 'xls', 'ppt'].includes(ext)) throw new Error(`${file.name} uses an old Office format. Save it as .${ext}x and attach it again.`);
    const t = await file.text();
    if (t.slice(0, 4000).includes('\0')) throw new Error(`ex-t can't read ${file.name}. Attach a PDF, Office file, image or text file.`);
    return text(file, t);
  }
  const blob = b64 => new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/jpeg' });
  return { read, blob, bytes };
})();
