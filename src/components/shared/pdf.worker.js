// The PDF engine's worker (pdfjs-dist), started by the PDF viewer
// (pdf-viewer.jsx) as `new Worker(new URL("./pdf.worker.js", import.meta.url))`
// so the bundler gives it a file of its own. Reading and drawing a PDF happens
// here, off the page's thread. The legacy build, as the viewer's: it carries
// what older Safari (iPads, Macs not yet updated) lacks.
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
