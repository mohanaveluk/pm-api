import { BadRequestException } from '@nestjs/common';
import { Readable } from 'stream';
import * as ExcelJS from 'exceljs';

/** One line of an uploaded material list (Budgetary RFQ, material source "Upload File"). */
export interface RfqMaterialListRow {
  /** Row number in the sheet (1 = header), for messages. */
  row: number;
  itemCode: string | null;
  description: string;
  uom: string;
  quantity: number;
}

export interface RfqMaterialListResult {
  items: RfqMaterialListRow[];
  /** Rows that were skipped, with the reason ("Row 7: enter the quantity"). */
  errors: string[];
}

export const MATERIAL_LIST_MAX_BYTES = 5 * 1024 * 1024;
export const MATERIAL_LIST_MAX_ROWS = 1000;

type Field = 'itemCode' | 'description' | 'uom' | 'quantity';

/** Header text (lower case, letters and digits only) → field. */
const HEADERS: Record<string, Field> = {
  itemcode: 'itemCode', code: 'itemCode', materialcode: 'itemCode', partno: 'itemCode', partnumber: 'itemCode', item: 'itemCode',
  description: 'description', materialname: 'description', materialdescription: 'description', itemdescription: 'description', material: 'description',
  uom: 'uom', unit: 'uom', unitofmeasure: 'uom', unitofmeasurement: 'uom', units: 'uom',
  quantity: 'quantity', qty: 'quantity', rfqqty: 'quantity', rfqquantity: 'quantity', requiredqty: 'quantity',
};

const LIMITS = { itemCode: 50, description: 2000, uom: 50 };

/**
 * Reads an uploaded material list (.xlsx or .csv): the first sheet, a header
 * row naming the columns (Item Code optional; Description, UOM and Quantity
 * required), one material per row. Valid rows become price-schedule lines;
 * the others are reported, not guessed.
 */
export async function parseMaterialList(file: Express.Multer.File): Promise<RfqMaterialListResult> {
  if (!file?.buffer?.length) throw new BadRequestException('No file provided');
  if (file.size > MATERIAL_LIST_MAX_BYTES) throw new BadRequestException('The material list is larger than 5 MB');
  const name = (file.originalname ?? '').toLowerCase();
  const isXlsx = name.endsWith('.xlsx');
  const isCsv = name.endsWith('.csv');
  if (!isXlsx && !isCsv) throw new BadRequestException('Upload the material list as an Excel (.xlsx) or CSV file (a PDF is attached instead)');

  const workbook = new ExcelJS.Workbook();
  const stream = Readable.from(file.buffer);
  try {
    if (isXlsx) await workbook.xlsx.read(stream);
    else await workbook.csv.read(stream);
  } catch {
    throw new BadRequestException('The file could not be read — save it as .xlsx or .csv and try again');
  } finally {
    stream.destroy();
  }
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 1) throw new BadRequestException('The material list is empty');

  // Header row: the first row naming at least Description and Quantity.
  let headerRow = 0;
  let columns = new Map<number, Field>();
  for (let r = 1; r <= Math.min(sheet.rowCount, 10) && !headerRow; r++) {
    const found = new Map<number, Field>();
    sheet.getRow(r).eachCell((cell, col) => {
      const field = HEADERS[cellText(cell.value).toLowerCase().replace(/[^a-z0-9]/g, '')];
      if (field && ![...found.values()].includes(field)) found.set(col, field);
    });
    const fields = new Set(found.values());
    if (fields.has('description') && fields.has('quantity')) { headerRow = r; columns = found; }
  }
  if (!headerRow) {
    throw new BadRequestException('No header row found — use the template columns Sr# | Material Name | Unit | RFQ Quantity');
  }
  if (![...columns.values()].includes('uom')) throw new BadRequestException('Add a Unit column (unit of measurement) to the material list');

  const items: RfqMaterialListRow[] = [];
  const errors: string[] = [];
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const values: Partial<Record<Field, string>> = {};
    for (const [col, field] of columns) values[field] = cellText(sheet.getRow(r).getCell(col).value);
    if (!Object.values(values).some((v) => v)) continue; // blank row
    if (items.length >= MATERIAL_LIST_MAX_ROWS) {
      errors.push(`Only the first ${MATERIAL_LIST_MAX_ROWS} materials are read — split the list`);
      break;
    }
    const description = values.description ?? '';
    const uom = values.uom ?? '';
    const qtyText = (values.quantity ?? '').replace(/,/g, '');
    const quantity = Number(qtyText);
    const problem = !description ? 'enter the material name'
      : !uom ? 'enter the unit'
        : !qtyText || !Number.isFinite(quantity) || quantity <= 0 ? 'enter a quantity greater than 0'
          : description.length > LIMITS.description ? `the description is longer than ${LIMITS.description} characters`
            : uom.length > LIMITS.uom ? `the UOM is longer than ${LIMITS.uom} characters`
              : (values.itemCode ?? '').length > LIMITS.itemCode ? `the item code is longer than ${LIMITS.itemCode} characters`
                : null;
    if (problem) { errors.push(`Row ${r}: ${problem}`); continue; }
    items.push({ row: r, itemCode: values.itemCode || null, description, uom, quantity: Math.round(quantity * 1000) / 1000 });
  }
  if (!items.length && !errors.length) throw new BadRequestException('The material list has no materials under the header row');
  return { items, errors };
}

/** Template columns of the material list (Sr# is for the reader only and is not imported). */
export const MATERIAL_LIST_TEMPLATE_COLUMNS = ['Sr#', 'Material Name', 'Unit', 'RFQ Quantity'] as const;

/** The material list template (.xlsx): the four columns and an instructions sheet — no sample rows to delete. */
export async function buildMaterialListTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Project Management';
  const ws = wb.addWorksheet('Material List', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Sr#', key: 'sr', width: 8 },
    { header: 'Material Name', key: 'name', width: 60 },
    { header: 'Unit', key: 'unit', width: 12 },
    { header: 'RFQ Quantity', key: 'qty', width: 16 },
  ];
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
  header.alignment = { vertical: 'middle' };
  for (let r = 2; r <= MATERIAL_LIST_MAX_ROWS + 1; r++) {
    const qty = ws.getCell(r, 4);
    qty.dataValidation = {
      type: 'decimal', operator: 'greaterThan', formulae: [0], allowBlank: true, showErrorMessage: true,
      errorTitle: 'RFQ Quantity', error: 'Enter a quantity greater than 0',
    };
    qty.numFmt = '#,##0.###';
  }
  const help = wb.addWorksheet('Instructions');
  help.getColumn(1).width = 110;
  [
    'How to fill the material list',
    '1. Fill one material per row on the "Material List" sheet, below the header row. Do not rename or move the columns.',
    '2. Sr#: running number, for your reference only (not imported).',
    '3. Material Name: the material and its specification (required, up to 2000 characters).',
    '4. Unit: unit of measurement, e.g. EA, M, KG, SET, LOT (required).',
    '5. RFQ Quantity: the quantity to quote, greater than 0 (required).',
    `6. Up to ${MATERIAL_LIST_MAX_ROWS} materials, file size up to 5 MB. Save as .xlsx (or .csv) and upload it in the RFQ Price Schedule.`,
  ].forEach((line, i) => { const row = help.addRow([line]); if (i === 0) row.font = { bold: true, size: 13 }; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Every cell shape ExcelJS returns (plain, rich text, formula result, hyperlink) as trimmed text. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const o = v as any;
  if (Array.isArray(o.richText)) return o.richText.map((t: any) => t.text).join('').trim();
  if (o.result !== undefined) return cellText(o.result);
  if (o.text !== undefined) return cellText(o.text);
  return String(v).trim();
}
