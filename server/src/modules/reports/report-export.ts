import ExcelJS from 'exceljs';
import Handlebars from 'handlebars';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, launch } from 'puppeteer';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatPercent,
  ORDER_STATUS_LABELS,
  TRIP_STATUS_LABELS,
  VEHICLE_STATUS_LABELS,
} from './report-labels.js';
import type { FullReport } from './reports.service.js';

const BRAND_ARGB = 'FF4F46E5';
const HEADER_FILL_ARGB = 'FFEEF2FF';

interface SheetColumn {
  header: string;
  key: string;
  width: number;
  numFmt?: string;
}

function addTableSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  title: string,
  columns: SheetColumn[],
  rows: Record<string, unknown>[]
) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] });
  sheet.columns = columns.map(({ key, width }) => ({ key, width }));

  sheet.mergeCells(1, 1, 1, columns.length);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14, color: { argb: BRAND_ARGB } };

  const header = sheet.getRow(3);
  header.values = columns.map((c) => c.header);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND_ARGB } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  header.height = 30;

  rows.forEach((row, i) => {
    const added = sheet.addRow(columns.map((c) => row[c.key] ?? null));
    if (i % 2 === 1) {
      added.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL_ARGB } }));
    }
  });
  columns.forEach((c, i) => {
    if (c.numFmt) sheet.getColumn(i + 1).numFmt = c.numFmt;
  });
  if (rows.length) sheet.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: columns.length } };
  return sheet;
}

export async function reportToXlsx(report: FullReport): Promise<Buffer> {
  const { period, summary } = report;
  const periodLabel = `${formatDate(period.from)} — ${formatDate(period.to)}`;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CargoPulse';
  workbook.created = new Date();

  const summaryRows = [
    { name: 'Замовлень за період', value: summary.ordersTotal },
    ...Object.entries(ORDER_STATUS_LABELS).map(([status, label]) => ({ name: `  ${label}`, value: summary.byStatus[status] ?? 0 })),
    { name: 'Доставлено вчасно, %', value: summary.onTimeRate },
    { name: 'Вага вантажу, кг', value: summary.totalWeightKg },
    { name: 'Рейсів', value: summary.tripsTotal },
    { name: 'Завершених рейсів', value: summary.tripsCompleted },
    { name: 'Пробіг, км', value: summary.distanceKm },
    { name: 'Середнє завантаження авто, %', value: summary.avgLoadPercent },
  ];
  addTableSheet(workbook, 'Зведення', `Зведений звіт CargoPulse за ${periodLabel}`, [
    { header: 'Показник', key: 'name', width: 36 },
    { header: 'Значення', key: 'value', width: 16, numFmt: '#,##0.##' },
  ], summaryRows);

  addTableSheet(
    workbook,
    'Динаміка',
    `Динаміка замовлень за ${periodLabel}`,
    [
      { header: 'Період', key: 'period', width: 14 },
      { header: 'Заплановано', key: 'planned', width: 14 },
      { header: 'Доставлено', key: 'delivered', width: 14 },
      { header: 'Скасовано', key: 'cancelled', width: 14 },
    ],
    report.dynamics.map((d) => ({ ...d, period: formatDate(d.period) }))
  );

  addTableSheet(
    workbook,
    'Водії',
    `Робота водіїв за ${periodLabel}`,
    [
      { header: 'Водій', key: 'driverName', width: 28 },
      { header: 'Рейсів', key: 'trips', width: 10 },
      { header: 'Пробіг, км', key: 'distanceKm', width: 14, numFmt: '#,##0.00' },
      { header: 'Доставлено', key: 'delivered', width: 13 },
      { header: 'Затримано', key: 'delayed', width: 13 },
      { header: 'Вчасно, %', key: 'onTimeRate', width: 12, numFmt: '0.0' },
    ],
    report.drivers as unknown as Record<string, unknown>[]
  );

  addTableSheet(
    workbook,
    'Транспорт',
    `Використання транспорту за ${periodLabel}`,
    [
      { header: 'Модель', key: 'model', width: 22 },
      { header: 'Номер', key: 'licensePlate', width: 12 },
      { header: 'Рейсів', key: 'trips', width: 10 },
      { header: 'Пробіг за період, км', key: 'distanceKm', width: 18, numFmt: '#,##0.00' },
      { header: 'Сер. завантаження, %', key: 'avgLoadPercent', width: 18, numFmt: '0.0' },
      { header: 'Загальний пробіг, км', key: 'mileageKm', width: 18, numFmt: '#,##0' },
      { header: 'Статус', key: 'status', width: 12 },
    ],
    report.vehicles.map((v) => ({ ...v, status: VEHICLE_STATUS_LABELS[v.status] ?? v.status }))
  );

  addTableSheet(
    workbook,
    'Рейси',
    `Рейси за ${periodLabel}`,
    [
      { header: '№', key: 'tripId', width: 7 },
      { header: 'Виїзд', key: 'departureAt', width: 17 },
      { header: 'Маршрут', key: 'routeName', width: 22 },
      { header: 'Водій', key: 'driverName', width: 24 },
      { header: 'Транспорт', key: 'vehicle', width: 24 },
      { header: 'Зупинок', key: 'stops', width: 10 },
      { header: 'Доставлено', key: 'delivered', width: 12 },
      { header: 'Км', key: 'distanceKm', width: 10, numFmt: '#,##0.00' },
      { header: 'Завантаження, %', key: 'loadPercent', width: 15, numFmt: '0.0' },
      { header: 'Статус', key: 'status', width: 14 },
    ],
    report.trips.map((t) => ({
      ...t,
      tripId: Number(t.tripId),
      departureAt: formatDateTime(t.departureAt),
      status: TRIP_STATUS_LABELS[t.status] ?? t.status,
    }))
  );

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const templatePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../templates/report.hbs');
let compiledTemplate: HandlebarsTemplateDelegate | null = null;
let browserPromise: Promise<Browser> | null = null;

Handlebars.registerHelper('num', (v: number | null) => formatNumber(v));
Handlebars.registerHelper('pct', (v: number | null) => formatPercent(v));

/** One headless Chrome for the whole process, started on first PDF. */
function getBrowser() {
  browserPromise ??= launch({ headless: true, args: ['--no-sandbox'] }).catch((error) => {
    browserPromise = null;
    throw error;
  });
  return browserPromise;
}

export async function reportToPdf(report: FullReport): Promise<Buffer> {
  compiledTemplate ??= Handlebars.compile(await readFile(templatePath, 'utf8'));
  const { summary } = report;
  const maxDynamics = Math.max(1, ...report.dynamics.map((d) => d.planned));

  const html = compiledTemplate({
    periodLabel: `${formatDate(report.period.from)} — ${formatDate(report.period.to)}`,
    generatedAt: formatDateTime(new Date()),
    summary,
    statuses: Object.entries(ORDER_STATUS_LABELS).map(([status, label]) => ({ label, value: summary.byStatus[status] ?? 0 })),
    dynamics: report.dynamics.map((d) => ({
      ...d,
      label: formatDate(d.period).slice(0, 5),
      plannedHeight: Math.round((d.planned / maxDynamics) * 100),
      deliveredHeight: Math.round((d.delivered / maxDynamics) * 100),
    })),
    drivers: report.drivers,
    vehicles: report.vehicles.map((v) => ({ ...v, statusLabel: VEHICLE_STATUS_LABELS[v.status] ?? v.status })),
    trips: report.trips.map((t) => ({ ...t, departure: formatDateTime(t.departureAt), statusLabel: TRIP_STATUS_LABELS[t.status] ?? t.status })),
  });

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#64748B;padding:0 14mm;display:flex;justify-content:space-between">' +
        '<span>CargoPulse · аналітичний звіт</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    });
    return Buffer.from(pdf);
  } finally {
    await page.close();
  }
}
