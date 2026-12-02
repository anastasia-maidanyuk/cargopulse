import Handlebars from 'handlebars';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, launch, type PDFOptions } from 'puppeteer';

const templatesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../templates');
const compiled = new Map<string, HandlebarsTemplateDelegate>();
let browserPromise: Promise<Browser> | null = null;

/** One headless Chrome for the whole process, started on the first PDF. */
function getBrowser() {
  // In containers /dev/shm is tiny, and small hosts have little memory: Chromium uses /tmp and no GPU process
  browserPromise ??= launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] }).catch((error) => {
    browserPromise = null;
    throw error;
  });
  return browserPromise;
}

export async function renderHtml(template: string, data: unknown) {
  let fn = compiled.get(template);
  if (!fn) {
    fn = Handlebars.compile(await readFile(path.join(templatesDir, `${template}.hbs`), 'utf8'));
    compiled.set(template, fn);
  }
  return fn(data);
}

export async function htmlToPdf(html: string, options: PDFOptions = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return Buffer.from(
      await page.pdf({ format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' }, ...options })
    );
  } finally {
    await page.close();
  }
}

export async function renderPdf(template: string, data: unknown, options?: PDFOptions) {
  return htmlToPdf(await renderHtml(template, data), options);
}
