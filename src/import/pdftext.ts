/**
 * The text of a PDF statement, read on this device (v0.63). pdf.js and its worker are loaded only when a
 * PDF is picked, from the app's own files (no CDN), so it works offline, in the desktop app and in the
 * installed web app. Returns lines with the columns kept in place (see layoutLines).
 */
import { layoutLines, type TextItem } from '../domain/pdfstatement';

export class PdfPasswordError extends Error {}

export async function pdfLines(data: ArrayBuffer, password?: string): Promise<string[]> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(data), password, useSystemFonts: false, disableFontFace: true, stopAtErrors: false });
  let doc;
  try { doc = await task.promise; } catch (e) {
    if ((e as { name?: string })?.name === 'PasswordException') throw new PdfPasswordError(password ? 'That password didn’t open the file.' : 'This PDF has a password.');
    throw new Error('This file couldn’t be read as a PDF.');
  }
  const items: TextItem[] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 40); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      for (const it of tc.items) if ('str' in it && it.str) items.push({ str: it.str, x: it.transform[4]!, y: it.transform[5]!, w: it.width, page: p });
      page.cleanup();
    }
  } finally { void task.destroy(); }
  return layoutLines(items);
}
