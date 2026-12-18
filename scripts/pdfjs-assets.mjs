// Copies the PDF engine's support files (pdfjs-dist) into public/pdfjs/, where
// the PDF viewer (src/components/shared/pdf-viewer.jsx) loads them from:
// the 14 standard fonts a PDF may name without carrying (Helvetica, Times…),
// the CMaps of Asian-language fonts, the image decoders of scanned pages
// (JBIG2, JPEG 2000) and the CMYK colour profile. Run it again after
// upgrading pdfjs-dist:  node scripts/pdfjs-assets.mjs
import { cpSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const from = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const to = join(import.meta.dirname, "..", "public", "pdfjs");
rmSync(to, { recursive: true, force: true });
for (const dir of ["standard_fonts", "cmaps", "iccs", "wasm"]) {
  // The JavaScript sandbox (quickjs) runs scripts inside a PDF; the viewer
  // never turns it on.
  cpSync(join(from, dir), join(to, dir), { recursive: true, filter: (f) => !/quickjs/.test(f) });
}
cpSync(join(from, "LICENSE"), join(to, "LICENSE"));
console.log(`pdfjs-dist assets copied to ${to}`);
