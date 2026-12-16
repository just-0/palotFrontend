import JsBarcode from 'jsbarcode';
import type jsPDF from 'jspdf';

/** Narrowest bar: 3 dots of a 203 dpi thermal printer. */
const MODULE_MM = 0.375;
/** 2 dots, only for a code too long to fit at the normal size. */
const NARROW_MODULE_MM = 0.25;
/** Printable width of an 80 mm thermal printer. */
const MAX_BARCODE_MM = 72;
const BAR_HEIGHT_MM = 14;

/** Code 128 pattern of `text`: one character per module, "1" is a bar. */
export function code128Modules(text: string): string {
  // Given a plain object, JsBarcode only fills in the encoding: no canvas.
  const target: { encodings?: { data: string }[] } = {};
  JsBarcode(target, text, { format: 'CODE128' });
  return (target.encodings ?? []).map((e) => e.data).join('');
}

/**
 * Draws `code` as a centred Code 128 barcode whose top edge is at `y` (mm),
 * with the code as small text under it. The bars are vector rectangles, so
 * they stay sharp at whatever resolution the printer uses.
 */
export function drawTicketBarcode(doc: jsPDF, code: string, y: number): void {
  const modules = code128Modules(code);
  const moduleWidth =
    modules.length * MODULE_MM <= MAX_BARCODE_MM ? MODULE_MM : NARROW_MODULE_MM;
  const centre = doc.internal.pageSize.getWidth() / 2;
  const left = centre - (modules.length * moduleWidth) / 2;

  doc.setFillColor(0, 0, 0);
  // Each run of 1s is one rectangle: two touching ones could show a hairline.
  for (const run of modules.matchAll(/1+/g)) {
    doc.rect(
      left + run.index * moduleWidth,
      y,
      run[0].length * moduleWidth,
      BAR_HEIGHT_MM,
      'F'
    );
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(code, centre, y + BAR_HEIGHT_MM + 3.5, { align: 'center' });
}
