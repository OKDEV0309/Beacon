/**
 * A PDF opens in Lighthouse's own viewer (Dec 2026), not the browser's: its
 * pages drawn one under another at the window's width, with the page number
 * (typed to jump), zoom, fit to width, turn, find (the words marked) and
 * print; Esc in Find closes the Find, not the file; a file it can't read
 * says "The file could not be opened.", and why is kept in client_errors.
 *
 * Removes everything it made.
 *
 *   node tests/run.mjs tests/e2e/pdf-viewer.test.mjs
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { sql, lit } from "../support/db.mjs";
import { adminClient } from "../support/auth.mjs";
import { launchBrowser } from "../support/browser.mjs";

const TAG = `PV ${Date.now()}`;
const ADMIN = Number(sql("select id from public.users where email='admin@beacon.test'"));

// A real PDF of `pages` (lines of text each), in Helvetica: one of the 14
// fonts a PDF may name without carrying, so the viewer's own copy is used.
function makePdf(pages) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add(null);
  const tree = add(null);
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = pages.map((lines) => {
    const text = lines.map((l, i) => `BT /F1 ${i ? 14 : 24} Tf 72 ${720 - i * 28} Td (${l}) Tj ET`).join("\n");
    const content = add(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`);
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`);
  });
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const offset = Buffer.byteLength(out);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const PDF = makePdf([
  ["Lighthouse viewer test", "Page one of three"],
  ["Summary of coverage", "The premium is due each month."],
  ["Notes", "A second line naming the premium again."],
]);

const company = Number(sql(`insert into public.companies (name) values (${lit(`${TAG} Insurance`)}) returning id`));
const project = Number(sql(`insert into public.projects (name, company_id, project_type_id, status_id) values (${lit(`${TAG} Appts`)}, ${company}, (select id from public.project_types where code='APPT'), 1) returning id`));
const lead = Number(sql(`insert into public.leads (company_name, project_id) values (${lit(`${TAG} Lead`)}, ${project}) returning id`));
const storage = adminClient().storage.from("lead-files");
const paths = [`lead/${lead}/pv-good.pdf`, `lead/${lead}/pv-broken.pdf`];
await storage.upload(paths[0], PDF, { contentType: "application/pdf", upsert: true });
await storage.upload(paths[1], Buffer.from("%PDF-1.4\n% not really\n"), { contentType: "application/pdf", upsert: true });
const docOf = (name, p) => Number(sql(`insert into public.documents (name, lead_id, project_id, company_id, storage_path, file_type, uploaded_by)
  values (${lit(`${TAG} ${name}`)}, ${lead}, ${project}, ${company}, ${lit(p)}, 'PDF', ${ADMIN}) returning id`));
const good = docOf("coverage.pdf", paths[0]);
const broken = docOf("broken.pdf", paths[1]);

const browser = await launchBrowser();
try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1500, height: 1000 });
  const ev = admin.ev;
  const viewer = `[data-file-viewer="${good}"]`;
  const box = (n) => ev(`(() => { const r = document.querySelector('${viewer} [data-pdf-page="${n}"]')?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; })()`);

  section("Opening");
  await admin.go(`/documents?q=${encodeURIComponent(TAG)}`, 5000);
  await until(() => ev(`!!document.querySelector('[data-document-link]')`));
  await admin.click("[data-document-link]", "coverage.pdf");
  check("a PDF opens in Lighthouse's own viewer, not the browser's", Boolean(await until(() => ev(`document.querySelector('${viewer} [data-pdf-viewer]')?.dataset.pdfViewer === 'ready'`), { timeout: 20000 }))
    && !(await ev(`!!document.querySelector('${viewer} iframe')`)), await ev(`document.querySelector('${viewer} [data-pdf-viewer]')?.dataset.pdfViewer`));
  check("…its pages one under another", (await ev(`document.querySelectorAll('${viewer} [data-pdf-page]').length`)) === 3);
  check("…counted beside the page number", (await ev(`document.querySelector('${viewer} [data-pdf-pages]')?.textContent`)) === "of 3"
    && (await ev(`document.querySelector('${viewer} [data-pdf-page-input]')?.value`)) === "1");
  const drawn = await until(() => ev(`(() => { const c = document.querySelector('${viewer} [data-pdf-page="1"] canvas'); if (!c || !c.width) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) ink++; return ink > 200; })()`), { timeout: 15000 });
  check("…the first page drawn, its words in ink", Boolean(drawn));
  check("…its words there to select and copy", Boolean(await until(() => ev(`(document.querySelector('${viewer} [data-pdf-page="1"] .textLayer')?.textContent ?? '').includes('Lighthouse viewer test')`), { timeout: 10000 })));
  const fit = await box(1);
  const room = await ev(`document.querySelector('${viewer} [data-pdf-scroller]').clientWidth`);
  check("…at the window's width", fit && Math.abs(fit.w - (room - 32)) <= 2, `${fit?.w} in ${room}`);
  check("…Open in new tab and Download still beside it", (await ev(`[document.querySelector('${viewer} [data-file-open-tab]')?.getAttribute('href'), document.querySelector('${viewer} [data-file-download]')?.getAttribute('href')].join(' ')`))
    === `/api/files/${good} /api/files/${good}?download=1`);
  await admin.screenshot("/tmp/claude-1000/s/738083219101/scratchpad/pdf-viewer.png").catch(() => {});

  section("Zoom, page, turn");
  const before = await ev(`document.querySelector('${viewer} [data-pdf-zoom]').textContent`);
  await admin.click(`${viewer} [data-pdf-zoom-in]`);
  await sleep(300);
  const zoomed = await box(1);
  check("zoom in makes the pages bigger", zoomed.w > fit.w && (await ev(`document.querySelector('${viewer} [data-pdf-zoom]').textContent`)) !== before, `${fit.w} → ${zoomed.w}`);
  await admin.click(`${viewer} [data-pdf-fit]`);
  await sleep(300);
  check("…and fit to width brings them back", (await box(1)).w === fit.w);
  await admin.fill(`${viewer} [data-pdf-page-input]`, "3");
  await admin.key("Enter");
  check("a page number typed goes to that page", Boolean(await until(() => ev(`(() => { const s = document.querySelector('${viewer} [data-pdf-scroller]'), p = document.querySelector('${viewer} [data-pdf-page="3"]');
    return Math.abs(p.getBoundingClientRect().top - s.getBoundingClientRect().top) < 40 || s.scrollTop + s.clientHeight >= s.scrollHeight - 2; })()`))));
  check("…and the page number follows", Boolean(await until(() => ev(`document.querySelector('${viewer} [data-pdf-page-input]').value === '3'`))));
  await admin.click(`${viewer} [data-pdf-turn]`);
  await sleep(300);
  const turned = await box(1);
  check("turn lays the pages on their side", turned.w > turned.h, JSON.stringify(turned));
  await admin.click(`${viewer} [data-pdf-turn]`);
  await admin.click(`${viewer} [data-pdf-turn]`);
  await admin.click(`${viewer} [data-pdf-turn]`);

  section("Find");
  await admin.click(`${viewer} [data-pdf-find-open]`);
  check("find opens a box", Boolean(await until(() => ev(`!!document.querySelector('${viewer} [data-pdf-find] input')`))));
  await admin.fill(`${viewer} [data-pdf-find] input`, "premium");
  check("…counts the matches in the whole file", (await until(() => ev(`document.querySelector('${viewer} [data-pdf-found]')?.textContent || null`))) === "1 of 2");
  check("…and marks the one it's on", Boolean(await until(() => ev(`(document.querySelector('${viewer} mark[data-pdf-current]')?.textContent ?? '').toLowerCase() === 'premium'`), { timeout: 10000 })));
  await admin.key("Enter");
  check("Enter goes to the next", Boolean(await until(() => ev(`document.querySelector('${viewer} [data-pdf-found]')?.textContent === '2 of 2'`))));
  check("…on its own page", Boolean(await until(() => ev(`!!document.querySelector('${viewer} [data-pdf-page="3"] mark[data-pdf-current]')`), { timeout: 10000 })));
  await admin.fill(`${viewer} [data-pdf-find] input`, "nowhere in it");
  check("a word not in the file says so", Boolean(await until(() => ev(`document.querySelector('${viewer} [data-pdf-found]')?.textContent === 'Not found'`))));
  await admin.key("Escape");
  await sleep(400);
  check("Esc closes the find, not the file", !(await ev(`!!document.querySelector('${viewer} [data-pdf-find]')`)) && (await ev(`!!document.querySelector('${viewer}')`)));
  await admin.click(`${viewer} button`, "Close");
  await until(() => ev(`!document.querySelector('[data-file-viewer]')`));

  section("A file it can't read");
  await admin.click("[data-document-link]", "broken.pdf");
  check("says \"The file could not be opened.\"", Boolean(await until(() => ev(`(document.querySelector('[data-file-viewer="${broken}"] [data-pdf-broken]')?.innerText ?? '').includes('The file could not be opened.')`), { timeout: 15000 })));
  check("…without the PDF bar, nothing in it to work", await ev(`!document.querySelector('[data-file-viewer="${broken}"] [role=toolbar]')?.checkVisibility()`));
  await admin.screenshot("/tmp/claude-1000/s/738083219101/scratchpad/pdf-broken.png").catch(() => {});
  const why = await until(() => sql(`select message || ' | ' || component from public.client_errors where message like ${lit(`PDF viewer couldn't read /api/files/${broken}:%`)} limit 1`) || null);
  check("…why it couldn't kept in client_errors, with how the file starts", /bytes, starting "%PDF-1\.4/.test(why ?? ""), why);
  check("…with Download there", (await ev(`document.querySelector('[data-file-viewer="${broken}"] [data-file-download]')?.getAttribute('href')`)) === `/api/files/${broken}?download=1`);

  section("On a phone");
  const phone = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 390, height: 844 });
  await phone.go(`/documents?q=${encodeURIComponent(TAG)}`, 5000);
  await until(() => phone.ev(`!!document.querySelector('[data-document-link]')`));
  await phone.click("[data-document-link]", "coverage.pdf");
  check("the pages fit the phone's width", Boolean(await until(() => phone.ev(`(() => { const s = document.querySelector('${viewer} [data-pdf-scroller]'), p = s?.querySelector('[data-pdf-page="1"]');
    return !!p && s.scrollWidth <= s.clientWidth + 1 && p.getBoundingClientRect().width > s.clientWidth - 40; })()`), { timeout: 20000 })));
  check("…the bar's buttons all within it", await phone.ev(`(() => { const bar = document.querySelector('${viewer} [role=toolbar]'), r = bar.getBoundingClientRect();
    return [...bar.querySelectorAll('button, input')].filter((b) => b.offsetParent).every((b) => { const q = b.getBoundingClientRect(); return q.left >= r.left - 1 && q.right <= r.right + 1; }); })()`));
  check("…in one row", await phone.ev(`new Set([...document.querySelectorAll('${viewer} [role=toolbar] button, ${viewer} [role=toolbar] input')]
    .filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().top / 10))).size === 1`));
  check("…and the first page starts below a margin, not under the bar", await phone.ev(`(() => { const s = document.querySelector('${viewer} [data-pdf-scroller]'); return s.scrollTop === 0; })()`));
  await phone.screenshot("/tmp/claude-1000/s/738083219101/scratchpad/pdf-viewer-phone.png").catch(() => {});
} finally {
  browser.close();
  await storage.remove(paths);
  sql(`delete from public.client_errors where message like ${lit(`PDF viewer couldn't read /api/files/${broken}:%`)}`);
  sql(`delete from public.documents where id in (${good}, ${broken})`);
  sql(`delete from public.leads where id = ${lead}`);
  sql(`delete from public.projects where id = ${project}`);
  sql(`delete from public.companies where id = ${company}`);
}

finish("pdf-viewer");
