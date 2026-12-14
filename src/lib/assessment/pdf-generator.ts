import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFForm, type PDFPage } from "pdf-lib";
import { BODY_CHART_PATHS, BODY_CHART_VIEWBOX } from "@/lib/assessment/body-chart";
import { ROM_MMT_JOINTS, type AssistFieldValue, type PtAssessmentFormData } from "@/lib/assessment/types";

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 36;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 523.28 pt

const BLACK = rgb(0, 0, 0);
const BORDER = rgb(0.15, 0.15, 0.15);
const LIGHT_RULE = rgb(0.35, 0.35, 0.35);

export type UnicodeTextPngRenderer = (params: {
  text: string;
  widthPt: number;
  heightPt: number;
  fontSizePt: number;
  multiline: boolean;
  align?: "left" | "center";
}) => Promise<Uint8Array | null>;

export type GenerateAssessmentPdfOptions = {
  logoBytes?: Uint8Array | null;
  bodyChartBytes?: Uint8Array | null;
  renderUnicodeTextToPng?: UnicodeTextPngRenderer;
};

export function isWinAnsiSafe(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || code === 0x09) continue;
    if (code < 0x20 || code > 0xff) return false;
  }
  return true;
}

function sanitizeWinAnsiFallback(text: string): string {
  return text.replace(/[^\x09\x0a\x0d\x20-\xff]/g, "").trim();
}

export function createBrowserUnicodeTextRenderer(): UnicodeTextPngRenderer {
  return async ({ text, widthPt, heightPt, fontSizePt, multiline, align = "left" }) => {
    if (typeof document === "undefined" || !text.trim()) return null;
    const scale = 3;
    const pxW = Math.max(12, Math.ceil(widthPt * scale));
    const pxH = Math.max(12, Math.ceil(heightPt * scale));
    const canvas = document.createElement("canvas");
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.clearRect(0, 0, pxW, pxH);
    ctx.fillStyle = "#111111";
    const pxFont = Math.max(9, fontSizePt * scale);
    ctx.font = `${pxFont}px "PingFang HK", "Microsoft JhengHei", "PMingLiU", "Times New Roman", sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = align;

    if (!multiline) {
      const x = align === "center" ? pxW / 2 : 2 * scale;
      ctx.fillText(text.replace(/\r?\n/g, " "), x, Math.round(pxH * 0.54), pxW - 4 * scale);
    } else {
      ctx.textBaseline = "top";
      const lines: string[] = [];
      const maxW = pxW - 4 * scale;
      for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
        let current = "";
        for (const ch of rawLine) {
          const next = current + ch;
          if (ctx.measureText(next).width > maxW && current) {
            lines.push(current);
            current = ch;
          } else {
            current = next;
          }
        }
        lines.push(current);
      }
      const lineHeight = pxFont * 1.38;
      let y = 2 * scale;
      for (const line of lines) {
        if (y + pxFont * 0.8 > pxH) break;
        const x = align === "center" ? pxW / 2 : 2 * scale;
        ctx.fillText(line, x, y);
        y += lineHeight;
      }
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  };
}

class PdfFormBuilder {
  private readonly pdfDoc: PDFDocument;
  private readonly form: PDFForm;
  private readonly regular: PDFFont;
  private readonly bold: PDFFont;
  private readonly renderUnicodeTextToPng?: UnicodeTextPngRenderer;
  private fieldCounter = 0;

  constructor(
    pdfDoc: PDFDocument,
    regular: PDFFont,
    bold: PDFFont,
    renderUnicodeTextToPng?: UnicodeTextPngRenderer,
  ) {
    this.pdfDoc = pdfDoc;
    this.form = pdfDoc.getForm();
    this.regular = regular;
    this.bold = bold;
    this.renderUnicodeTextToPng = renderUnicodeTextToPng;
  }

  private uniqueName(base: string): string {
    this.fieldCounter += 1;
    return `${base}_${this.fieldCounter}`;
  }

  drawText(
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size = 9.5,
    isBold = false,
  ) {
    page.drawText(text, {
      x,
      y,
      size,
      font: isBold ? this.bold : this.regular,
      color: BLACK,
    });
  }

  drawUnderlinedText(
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size = 9.5,
    isBold = true,
  ) {
    const font = isBold ? this.bold : this.regular;
    page.drawText(text, { x, y, size, font, color: BLACK });
    const w = font.widthOfTextAtSize(text, size);
    page.drawLine({
      start: { x, y: y - 1.5 },
      end: { x: x + w, y: y - 1.5 },
      thickness: 0.65,
      color: BLACK,
    });
  }

  drawCenteredText(
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    width: number,
    size = 9.5,
    isBold = false,
  ) {
    const font = isBold ? this.bold : this.regular;
    const textW = font.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: x + Math.max(0, (width - textW) / 2),
      y,
      size,
      font,
      color: BLACK,
    });
  }

  drawLine(page: PDFPage, x1: number, y1: number, x2: number, y2: number, thickness = 0.6) {
    page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      thickness,
      color: BORDER,
    });
  }

  drawBox(page: PDFPage, x: number, y: number, w: number, h: number, thickness = 0.7) {
    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      borderColor: BORDER,
      borderWidth: thickness,
    });
  }

  async addTextField(params: {
    page: PDFPage;
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    value: string;
    fontSize?: number;
    multiline?: boolean;
    align?: "left" | "center";
    underline?: boolean;
  }) {
    const {
      page,
      name,
      x,
      y,
      width,
      height,
      value,
      fontSize = 9,
      multiline = false,
      align = "left",
      underline = false,
    } = params;

    if (underline) {
      page.drawLine({
        start: { x, y: y + 0.5 },
        end: { x: x + width, y: y + 0.5 },
        thickness: 0.55,
        color: LIGHT_RULE,
      });
    }

    const trimmed = value.trim();
    const hasNonWinAnsi = Boolean(trimmed) && !isWinAnsiSafe(trimmed);

    // For Chinese / non-WinAnsi text (e.g. Patient Name "陳大文"), stamp the crisp high-DPI
    // rendered PNG directly onto the page WITHOUT placing an AcroForm widget on top of it,
    // so PDF viewers (Chrome/Edge/Adobe) never obscure the CJK text with a blank widget box.
    if (hasNonWinAnsi && this.renderUnicodeTextToPng) {
      const pngBytes = await this.renderUnicodeTextToPng({
        text: trimmed,
        widthPt: width,
        heightPt: height,
        fontSizePt: fontSize,
        multiline,
        align,
      });
      if (pngBytes) {
        const img = await this.pdfDoc.embedPng(pngBytes);
        page.drawImage(img, { x, y, width, height });
        return;
      }
    }

    const fieldName = this.uniqueName(name);
    const tf = this.form.createTextField(fieldName);
    if (multiline) {
      tf.enableMultiline();
    }

    // Explicitly pass backgroundColor: undefined & borderColor: undefined so pdf-lib
    // does NOT default to opaque white rgb(1, 1, 1) and cover underlines/rules beneath.
    tf.addToPage(page, {
      x,
      y,
      width,
      height,
      borderWidth: 0,
      borderColor: undefined,
      backgroundColor: undefined,
      font: this.regular,
    });
    tf.setFontSize(fontSize);
    if (trimmed) {
      const safe = hasNonWinAnsi ? sanitizeWinAnsiFallback(trimmed) : trimmed;
      if (safe) {
        tf.setText(safe);
      }
    }
  }

  addCircleOption(params: {
    page: PDFPage;
    name: string;
    x: number;
    baselineY: number;
    label: string;
    checked: boolean;
    fontSize?: number;
  }): number {
    const { page, name, x, baselineY, label, checked, fontSize = 9 } = params;
    const radius = 3.6;
    const cx = x + radius;
    const cy = baselineY + 3.1;

    page.drawCircle({
      x: cx,
      y: cy,
      size: radius,
      borderColor: BORDER,
      borderWidth: 0.7,
    });

    const cb = this.form.createCheckBox(this.uniqueName(name));
    cb.addToPage(page, {
      x: cx - 4.1,
      y: cy - 4.1,
      width: 8.2,
      height: 8.2,
      borderWidth: 0,
      borderColor: undefined,
      backgroundColor: undefined,
    });
    if (checked) {
      cb.check();
    }

    const labelX = cx + radius + 2.2;
    this.drawText(page, label, labelX, baselineY, fontSize, false);
    const labelW = this.regular.widthOfTextAtSize(label, fontSize);
    return labelX + labelW;
  }

  async addAssistRow(params: {
    page: PDFPage;
    prefix: string;
    x: number;
    baselineY: number;
    value: AssistFieldValue;
    hasS: boolean;
    terminalChoice: "D" | "U";
    fontSize?: number;
  }) {
    const { page, prefix, baselineY, value, hasS, terminalChoice, fontSize = 8.6 } = params;
    let cx = params.x;

    cx = this.addCircleOption({
      page,
      name: `${prefix}_I`,
      x: cx,
      baselineY,
      label: "I",
      checked: value.choice === "I",
      fontSize,
    }) + 7;

    if (hasS) {
      cx = this.addCircleOption({
        page,
        name: `${prefix}_S`,
        x: cx,
        baselineY,
        label: "S",
        checked: value.choice === "S",
        fontSize,
      }) + 7;
    }

    // Circle + ___ + A
    cx = this.addCircleOption({
      page,
      name: `${prefix}_1A`,
      x: cx,
      baselineY,
      label: "",
      checked: value.choice === "1A",
      fontSize,
    }) + 1;
    await this.addTextField({
      page,
      name: `${prefix}_1A_txt`,
      x: cx,
      y: baselineY - 1.5,
      width: 22,
      height: 11,
      value: value.oneAssistText,
      fontSize: 7.8,
      underline: true,
    });
    cx += 23;
    this.drawText(page, "A", cx, baselineY, fontSize);
    cx += this.regular.widthOfTextAtSize("A", fontSize) + 7;

    // Circle + 2 + ___ + A
    cx = this.addCircleOption({
      page,
      name: `${prefix}_2A`,
      x: cx,
      baselineY,
      label: "2",
      checked: value.choice === "2A",
      fontSize,
    }) + 1;
    await this.addTextField({
      page,
      name: `${prefix}_2A_txt`,
      x: cx,
      y: baselineY - 1.5,
      width: 20,
      height: 11,
      value: value.twoAssistText,
      fontSize: 7.8,
      underline: true,
    });
    cx += 21;
    this.drawText(page, "A", cx, baselineY, fontSize);
    cx += this.regular.widthOfTextAtSize("A", fontSize) + 7;

    this.addCircleOption({
      page,
      name: `${prefix}_${terminalChoice}`,
      x: cx,
      baselineY,
      label: terminalChoice,
      checked: value.choice === terminalChoice,
      fontSize,
    });
  }

  finalize() {
    this.form.updateFieldAppearances(this.regular);
  }
}

async function embedOptionalLogo(
  pdfDoc: PDFDocument,
  page: PDFPage,
  logoBytes: Uint8Array | null | undefined,
  x: number,
  y: number,
  size: number,
) {
  if (!logoBytes || logoBytes.byteLength < 8) return;
  try {
    const isPng =
      logoBytes[0] === 0x89 &&
      logoBytes[1] === 0x50 &&
      logoBytes[2] === 0x4e &&
      logoBytes[3] === 0x47;
    const image = isPng
      ? await pdfDoc.embedPng(logoBytes)
      : await pdfDoc.embedJpg(logoBytes);
    const dims = image.scaleToFit(size, size);
    const offsetX = x + (size - dims.width) / 2;
    const offsetY = y + (size - dims.height) / 2;
    page.drawImage(image, {
      x: offsetX,
      y: offsetY,
      width: dims.width,
      height: dims.height,
    });
  } catch {
    // Gracefully skip unreadable logo bytes without failing PDF export
  }
}

async function embedBodyChartImage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  bodyChartBytes: Uint8Array | null | undefined,
  x: number,
  bottomY: number,
  width: number,
  height: number,
): Promise<boolean> {
  if (!bodyChartBytes || bodyChartBytes.byteLength < 8) return false;
  try {
    const isPng =
      bodyChartBytes[0] === 0x89 &&
      bodyChartBytes[1] === 0x50 &&
      bodyChartBytes[2] === 0x4e &&
      bodyChartBytes[3] === 0x47;
    const image = isPng
      ? await pdfDoc.embedPng(bodyChartBytes)
      : await pdfDoc.embedJpg(bodyChartBytes);
    const dims = image.scaleToFit(width, height);
    const offsetX = x + (width - dims.width) / 2;
    const offsetY = bottomY + (height - dims.height) / 2;
    page.drawImage(image, {
      x: offsetX,
      y: offsetY,
      width: dims.width,
      height: dims.height,
    });
    return true;
  } catch {
    return false;
  }
}

function drawBodyChart(page: PDFPage, x: number, topY: number, width: number, height: number) {
  const scale = Math.min(width / BODY_CHART_VIEWBOX.width, height / BODY_CHART_VIEWBOX.height);
  const drawW = BODY_CHART_VIEWBOX.width * scale;
  const offsetX = x + (width - drawW) / 2;
  for (const pathDef of BODY_CHART_PATHS) {
    page.drawSvgPath(pathDef.d, {
      x: offsetX,
      y: topY,
      scale,
      borderColor: BORDER,
      borderWidth: (pathDef.strokeWidth ?? 1) * 0.85,
      ...(pathDef.dashed ? { borderDashArray: [2, 2] } : {}),
    });
  }
}

function drawFooter(b: PdfFormBuilder, page: PDFPage, pageLabel: "1-2" | "2-2") {
  b.drawText(page, "HCS_RPT002a_cc3y_201803", MARGIN_X, 34, 8.5, false);
  b.drawText(page, pageLabel, PAGE_W - MARGIN_X - 18, 34, 8.5, false);
}

export async function generatePtAssessmentPdf(
  data: PtAssessmentFormData,
  options: GenerateAssessmentPdfOptions = {},
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle("Physiotherapy Assessment Form (HCS_RPT002a_cc3y_201803)");
  pdfDoc.setCreator("physiodoc");

  const regular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const bold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const b = new PdfFormBuilder(pdfDoc, regular, bold, options.renderUnicodeTextToPng);

  // =========================================================================
  // PAGE 1 (1-2)
  // =========================================================================
  const p1 = pdfDoc.addPage([PAGE_W, PAGE_H]);

  // 1. Header Box (y: 734 .. 806, height 72)
  const hdrY = 734;
  const hdrH = 72;
  const hdrLeftW = 326;
  const hdrRightX = MARGIN_X + hdrLeftW;
  const hdrRightW = CONTENT_W - hdrLeftW;
  b.drawBox(p1, MARGIN_X, hdrY, CONTENT_W, hdrH, 0.75);
  b.drawLine(p1, hdrRightX, hdrY, hdrRightX, hdrY + hdrH, 0.75);

  await embedOptionalLogo(pdfDoc, p1, options.logoBytes, MARGIN_X + 7, hdrY + 12, 48);
  const titleX = MARGIN_X + 64;
  b.drawText(p1, "ELCHK, Home Support Team of The", titleX, hdrY + 56, 10.2, true);
  b.drawText(p1, "Integrated Discharge Support Program for", titleX, hdrY + 43, 10.2, true);
  b.drawText(p1, "Elderly Patients", titleX, hdrY + 30, 10.2, true);
  b.drawText(p1, "Physiotherapy Assessment Form", titleX + 26, hdrY + 9, 10.8, true);

  // Right patient info cell
  b.drawText(p1, "Case No.:", hdrRightX + 6, hdrY + 54, 9.2);
  await b.addTextField({
    page: p1,
    name: "case_no",
    x: hdrRightX + 49,
    y: hdrY + 52,
    width: hdrRightW - 55,
    height: 13,
    value: data.caseNo,
    fontSize: 9.2,
    underline: true,
  });

  b.drawText(p1, "Name:", hdrRightX + 6, hdrY + 33, 9.2);
  await b.addTextField({
    page: p1,
    name: "patient_name",
    x: hdrRightX + 38,
    y: hdrY + 31,
    width: hdrRightW - 44,
    height: 15,
    value: data.name,
    fontSize: 9.5,
    underline: true,
  });

  b.drawText(p1, "Sex:", hdrRightX + 6, hdrY + 12, 9.2);
  let sexX = b.addCircleOption({
    page: p1,
    name: "sex_M",
    x: hdrRightX + 26,
    baselineY: hdrY + 12,
    label: "M",
    checked: data.sex === "M",
    fontSize: 8.8,
  }) + 5;
  sexX = b.addCircleOption({
    page: p1,
    name: "sex_F",
    x: sexX,
    baselineY: hdrY + 12,
    label: "F",
    checked: data.sex === "F",
    fontSize: 8.8,
  }) + 8;
  b.drawText(p1, "DOB:", sexX, hdrY + 12, 9.0);
  await b.addTextField({
    page: p1,
    name: "dob",
    x: sexX + 24,
    y: hdrY + 10,
    width: hdrRightX + hdrRightW - (sexX + 30),
    height: 13,
    value: data.dob,
    fontSize: 8.8,
    underline: true,
  });

  // 2. Assessment Type Row
  let typeX = MARGIN_X + 2;
  const typeY = 714;
  for (const label of ["Intake", "Review", "Re-open", "Incident review"] as const) {
    typeX =
      b.addCircleOption({
        page: p1,
        name: `type_${label.replace(/\s+/g, "_")}`,
        x: typeX,
        baselineY: typeY,
        label,
        checked: data.assessmentType === label,
        fontSize: 9.5,
      }) + 12;
  }

  // 3. PMH + C/O + Fall History (Left) & Body Chart (Right)
  const leftBlockW = 290;

  // PMH (3 ruled lines)
  b.drawText(p1, "PMH:", MARGIN_X, 691, 9.5);
  b.drawLine(p1, MARGIN_X + 28, 689, MARGIN_X + leftBlockW, 689, 0.5);
  b.drawLine(p1, MARGIN_X, 672, MARGIN_X + leftBlockW, 672, 0.5);
  b.drawLine(p1, MARGIN_X, 655, MARGIN_X + leftBlockW, 655, 0.5);
  await b.addTextField({
    page: p1,
    name: "pmh",
    x: MARGIN_X + 29,
    y: 655,
    width: leftBlockW - 29,
    height: 46,
    value: data.pmh,
    fontSize: 9,
    multiline: true,
  });

  // C/O (3 ruled lines)
  b.drawText(p1, "C/O:", MARGIN_X, 634, 9.5);
  b.drawLine(p1, MARGIN_X + 26, 632, MARGIN_X + leftBlockW, 632, 0.5);
  b.drawLine(p1, MARGIN_X, 615, MARGIN_X + leftBlockW, 615, 0.5);
  b.drawLine(p1, MARGIN_X, 598, MARGIN_X + leftBlockW, 598, 0.5);
  await b.addTextField({
    page: p1,
    name: "co",
    x: MARGIN_X + 27,
    y: 598,
    width: leftBlockW - 27,
    height: 46,
    value: data.co,
    fontSize: 9,
    multiline: true,
  });

  // Fall History Table (y: 498 .. 586, height 88)
  const fallX = MARGIN_X;
  const fallY = 498;
  const fallW = 276;
  const fallLabelW = 76;
  const fallRow1H = 34;
  const fallSmallH = 18;
  const fallTotalH = fallRow1H + fallSmallH * 3; // 88
  b.drawBox(p1, fallX, fallY, fallW, fallTotalH, 0.7);
  b.drawLine(p1, fallX + fallLabelW, fallY, fallX + fallLabelW, fallY + fallTotalH, 0.7);
  b.drawLine(p1, fallX, fallY + fallSmallH * 3, fallX + fallW, fallY + fallSmallH * 3, 0.6);
  b.drawLine(p1, fallX, fallY + fallSmallH * 2, fallX + fallW, fallY + fallSmallH * 2, 0.6);
  b.drawLine(p1, fallX, fallY + fallSmallH, fallX + fallW, fallY + fallSmallH, 0.6);

  b.drawCenteredText(p1, "Fall History", fallX, fallY + fallSmallH * 3 + 12, fallLabelW, 9.2, true);
  b.drawText(p1, "No. of fall in recent half year", fallX + fallLabelW + 5, fallY + fallSmallH * 3 + 21, 8.8);
  await b.addTextField({
    page: p1,
    name: "fall_half_year",
    x: fallX + fallLabelW + 124,
    y: fallY + fallSmallH * 3 + 19,
    width: fallW - fallLabelW - 130,
    height: 12,
    value: data.fallHistory.halfYear,
    fontSize: 8.8,
    underline: true,
  });
  b.drawText(p1, "No. of fall in recent year", fallX + fallLabelW + 5, fallY + fallSmallH * 3 + 5, 8.8);
  await b.addTextField({
    page: p1,
    name: "fall_recent_year",
    x: fallX + fallLabelW + 112,
    y: fallY + fallSmallH * 3 + 3,
    width: fallW - fallLabelW - 118,
    height: 12,
    value: data.fallHistory.recentYear,
    fontSize: 8.8,
    underline: true,
  });

  const fallMetaRows: Array<{ label: string; key: "date" | "place" | "reason"; rowIdx: number }> = [
    { label: "Date", key: "date", rowIdx: 2 },
    { label: "Place", key: "place", rowIdx: 1 },
    { label: "Reason", key: "reason", rowIdx: 0 },
  ];
  for (const row of fallMetaRows) {
    const ry = fallY + row.rowIdx * fallSmallH;
    b.drawCenteredText(p1, row.label, fallX, ry + 5, fallLabelW, 9, false);
    await b.addTextField({
      page: p1,
      name: `fall_${row.key}`,
      x: fallX + fallLabelW + 4,
      y: ry + 2,
      width: fallW - fallLabelW - 8,
      height: fallSmallH - 4,
      value: data.fallHistory[row.key],
      fontSize: 8.8,
    });
  }

  // Body Chart on the right (always blank outline per clinician rule — uses extracted original PDF chart when available)
  const embeddedBodyChart = await embedBodyChartImage(
    pdfDoc,
    p1,
    options.bodyChartBytes,
    MARGIN_X + leftBlockW + 8,
    494,
    CONTENT_W - leftBlockW - 8,
    212,
  );
  if (!embeddedBodyChart) {
    drawBodyChart(p1, MARGIN_X + leftBlockW + 8, 704, CONTENT_W - leftBlockW - 8, 212);
  }

  // 4. ROM & MMT Table (y: 234 .. 484, height 250)
  const romX = MARGIN_X;
  const romTop = 484;
  const romHeaderH1 = 18;
  const romHeaderH2 = 17;
  const romRowH = 29;
  const romTotalH = romHeaderH1 + romHeaderH2 + romRowH * 7; // 238
  const romBottom = romTop - romTotalH; // 246

  const colGroupW = 46;
  const colJointW = 76;
  const colLabelW = colGroupW + colJointW; // 122
  const colDataW = (CONTENT_W - colLabelW) / 6; // ~66.88 pt each

  b.drawBox(p1, romX, romBottom, CONTENT_W, romTotalH, 0.75);

  // Header horizontal lines
  const yAfterH1 = romTop - romHeaderH1;
  const yAfterH2 = yAfterH1 - romHeaderH2;
  b.drawLine(p1, romX + colLabelW, yAfterH1, romX + CONTENT_W, yAfterH1, 0.6);
  b.drawLine(p1, romX, yAfterH2, romX + CONTENT_W, yAfterH2, 0.75);

  // Header vertical lines
  const rightColStart = romX + colLabelW;
  const leftColStart = rightColStart + colDataW * 3;
  b.drawLine(p1, rightColStart, romBottom, rightColStart, romTop, 0.7);
  b.drawLine(p1, leftColStart, romBottom, leftColStart, romTop, 0.7);
  for (let c = 1; c < 6; c += 1) {
    if (c === 3) continue;
    const vx = rightColStart + colDataW * c;
    b.drawLine(p1, vx, romBottom, vx, yAfterH1, 0.55);
  }
  // Group divider vertical line (for first 6 rows only; Others spans full colLabelW)
  b.drawLine(p1, romX + colGroupW, romBottom + romRowH, romX + colGroupW, yAfterH2, 0.6);

  // Header titles
  b.drawCenteredText(p1, "ROM & MMT", romX, yAfterH2 + 13, colLabelW, 9.5, true);
  b.drawCenteredText(p1, "Right", rightColStart, yAfterH1 + 5, colDataW * 3, 9.5, false);
  b.drawCenteredText(p1, "Left", leftColStart, yAfterH1 + 5, colDataW * 3, 9.5, false);

  const subHeaders = ["AROM", "PROM", "MMT", "AROM", "PROM", "MMT"];
  for (let c = 0; c < 6; c += 1) {
    b.drawCenteredText(p1, subHeaders[c], rightColStart + colDataW * c, yAfterH2 + 5, colDataW, 8.8, false);
  }

  // Group labels ("Upper Limbs", "Lower Limbs")
  const upperMidY = yAfterH2 - romRowH * 1.5;
  b.drawCenteredText(p1, "Upper", romX, upperMidY + 4, colGroupW, 9, false);
  b.drawCenteredText(p1, "Limbs", romX, upperMidY - 8, colGroupW, 9, false);

  const lowerMidY = yAfterH2 - romRowH * 4.5;
  b.drawCenteredText(p1, "Lower", romX, lowerMidY + 4, colGroupW, 9, false);
  b.drawCenteredText(p1, "Limbs", romX, lowerMidY - 8, colGroupW, 9, false);

  // 7 ROM & MMT rows
  for (let i = 0; i < ROM_MMT_JOINTS.length; i += 1) {
    const joint = ROM_MMT_JOINTS[i];
    const rowBottom = yAfterH2 - romRowH * (i + 1);
    if (i < ROM_MMT_JOINTS.length - 1) {
      const lineStartX = i === 2 || i === 5 ? romX : romX + colGroupW;
      b.drawLine(p1, lineStartX, rowBottom, romX + CONTENT_W, rowBottom, 0.55);
    }

    if (joint.group === null) {
      b.drawCenteredText(p1, joint.label, romX, rowBottom + 10, colLabelW, 9, false);
    } else {
      b.drawCenteredText(p1, joint.label, romX + colGroupW, rowBottom + 10, colJointW, 8.8, false);
    }

    const rowData = data.romMmt[joint.key];
    const vals = [
      rowData.rightArom,
      rowData.rightProm,
      rowData.rightMmt,
      rowData.leftArom,
      rowData.leftProm,
      rowData.leftMmt,
    ];
    const colKeys = ["r_arom", "r_prom", "r_mmt", "l_arom", "l_prom", "l_mmt"];
    for (let c = 0; c < 6; c += 1) {
      await b.addTextField({
        page: p1,
        name: `rom_${joint.key}_${colKeys[c]}`,
        x: rightColStart + colDataW * c + 2,
        y: rowBottom + 2,
        width: colDataW - 4,
        height: romRowH - 4,
        value: vals[c],
        fontSize: 8.2,
        multiline: true,
        align: "center",
      });
    }
  }

  // 5. Respiratory Assessment Section (y: 100 .. 226)
  let ry = 222;
  b.drawText(p1, "Respiratory assessment:", MARGIN_X, ry, 9.5, true);
  let rx = b.addCircleOption({
    page: p1,
    name: "resp_unnecessary",
    x: MARGIN_X + 106,
    baselineY: ry,
    label: "Unnecessary",
    checked: data.respiratory.status === "Unnecessary",
    fontSize: 9.2,
  }) + 10;
  b.addCircleOption({
    page: p1,
    name: "resp_necessary",
    x: rx,
    baselineY: ry,
    label: "Necessary",
    checked: data.respiratory.status === "Necessary",
    fontSize: 9.2,
  });

  // Row 1: LTOT / SpO2 / Pulse / RR
  ry -= 20;
  b.drawText(p1, "LTOT:", MARGIN_X, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_ltot",
    x: MARGIN_X + 32,
    y: ry - 1.5,
    width: 44,
    height: 12,
    value: data.respiratory.ltot,
    fontSize: 8.8,
    underline: true,
    align: "center",
  });
  b.drawText(p1, "(L/min)", MARGIN_X + 78, ry, 9.0);

  b.drawText(p1, "SpO2:", MARGIN_X + 132, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_spo2",
    x: MARGIN_X + 162,
    y: ry - 1.5,
    width: 42,
    height: 12,
    value: data.respiratory.spo2,
    fontSize: 8.8,
    underline: true,
    align: "center",
  });
  b.drawText(p1, "%", MARGIN_X + 206, ry, 9.2);

  b.drawText(p1, "Pulse:", MARGIN_X + 250, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_pulse",
    x: MARGIN_X + 278,
    y: ry - 1.5,
    width: 44,
    height: 12,
    value: data.respiratory.pulse,
    fontSize: 8.8,
    underline: true,
    align: "center",
  });
  b.drawText(p1, "/min", MARGIN_X + 324, ry, 9.0);

  b.drawText(p1, "RR:", MARGIN_X + 372, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_rr",
    x: MARGIN_X + 392,
    y: ry - 1.5,
    width: 44,
    height: 12,
    value: data.respiratory.rr,
    fontSize: 8.8,
    underline: true,
    align: "center",
  });
  b.drawText(p1, "/min", MARGIN_X + 438, ry, 9.0);

  // Row 2: Breathing pattern / Puff
  ry -= 20;
  b.drawText(p1, "Breathing pattern:", MARGIN_X, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_breathing",
    x: MARGIN_X + 76,
    y: ry - 1.5,
    width: 158,
    height: 12,
    value: data.respiratory.breathingPattern,
    fontSize: 8.8,
    underline: true,
  });
  b.drawText(p1, "Puff:", MARGIN_X + 250, ry, 9.2);
  rx = MARGIN_X + 276;
  for (const opt of ["Nil", "Volumetric", "AeroChamber"] as const) {
    rx =
      b.addCircleOption({
        page: p1,
        name: `resp_puff_${opt}`,
        x: rx,
        baselineY: ry,
        label: opt,
        checked: data.respiratory.puff === opt,
        fontSize: 8.8,
      }) + 8;
  }

  // Row 3: Cough effort / Sputum
  ry -= 20;
  b.drawText(p1, "Cough effort:", MARGIN_X, ry, 9.2);
  rx = MARGIN_X + 58;
  for (const opt of ["Sat", "Fair", "Poor", "N/A"] as const) {
    rx =
      b.addCircleOption({
        page: p1,
        name: `resp_cough_${opt.replace("/", "")}`,
        x: rx,
        baselineY: ry,
        label: opt,
        checked: data.respiratory.coughEffort === opt,
        fontSize: 8.8,
      }) + 7;
  }
  b.drawText(p1, "Sputum:", MARGIN_X + 250, ry, 9.2);
  rx = MARGIN_X + 288;
  for (const opt of ["Nil", "Small", "Fair", "Large"] as const) {
    rx =
      b.addCircleOption({
        page: p1,
        name: `resp_sputum_${opt}`,
        x: rx,
        baselineY: ry,
        label: opt,
        checked: data.respiratory.sputum === opt,
        fontSize: 8.8,
      }) + 7;
  }

  // Row 4: Color / Viscosity
  ry -= 20;
  b.drawText(p1, "Color:", MARGIN_X, ry, 9.2);
  rx = MARGIN_X + 30;
  for (const opt of ["N/A", "White", "Yellow", "Green", "Red"] as const) {
    rx =
      b.addCircleOption({
        page: p1,
        name: `resp_color_${opt.replace("/", "")}`,
        x: rx,
        baselineY: ry,
        label: opt,
        checked: data.respiratory.color === opt,
        fontSize: 8.6,
      }) + 6;
  }
  b.drawText(p1, "Viscosity:", MARGIN_X + 250, ry, 9.2);
  rx = MARGIN_X + 294;
  for (const opt of ["N/A", "Watery", "Thin", "Thick"] as const) {
    rx =
      b.addCircleOption({
        page: p1,
        name: `resp_visc_${opt.replace("/", "")}`,
        x: rx,
        baselineY: ry,
        label: opt,
        checked: data.respiratory.viscosity === opt,
        fontSize: 8.6,
      }) + 6;
  }

  // Row 5: Others
  ry -= 20;
  b.drawText(p1, "Others:", MARGIN_X, ry, 9.2);
  await b.addTextField({
    page: p1,
    name: "resp_others",
    x: MARGIN_X + 36,
    y: ry - 1.5,
    width: CONTENT_W - 36,
    height: 12,
    value: data.respiratory.others,
    fontSize: 8.8,
    underline: true,
  });

  drawFooter(b, p1, "1-2");

  // =========================================================================
  // PAGE 2 (2-2)
  // =========================================================================
  const p2 = pdfDoc.addPage([PAGE_W, PAGE_H]);

  // 1. Functional Assessment Header + Box (y: 542 .. 792)
  b.drawText(p2, "Functional Assessment", MARGIN_X, 796, 10, true);
  b.drawText(
    p2,
    "(I: Independent   S: Supervision   A: Assistant   D: Dependent   U: Unable)",
    MARGIN_X + 104,
    796,
    9,
    false,
  );

  const funcTop = 790;
  const funcH = 242;
  const funcBottom = funcTop - funcH; // 548
  const funcMidX = MARGIN_X + 244;
  b.drawBox(p2, MARGIN_X, funcBottom, CONTENT_W, funcH, 0.75);
  b.drawLine(p2, funcMidX, funcBottom, funcMidX, funcTop, 0.7);

  // Left Column of Functional Assessment
  let ly = funcTop - 16;
  const lx = MARGIN_X + 6;
  b.drawUnderlinedText(p2, "Bed mobility", lx, ly, 9.2, true);
  ly -= 19;
  b.drawText(p2, "Turning:", lx, ly, 8.8);
  await b.addAssistRow({
    page: p2,
    prefix: "bed_turning",
    x: lx + 40,
    baselineY: ly,
    value: data.functional.bedMobility.turning,
    hasS: false,
    terminalChoice: "D",
    fontSize: 8.5,
  });

  ly -= 19;
  b.drawText(p2, "Bridging:", lx, ly, 8.8);
  let bx = lx + 42;
  for (const opt of ["I", "A", "Unable"] as const) {
    bx =
      b.addCircleOption({
        page: p2,
        name: `bed_bridging_${opt}`,
        x: bx,
        baselineY: ly,
        label: opt,
        checked: data.functional.bedMobility.bridging === opt,
        fontSize: 8.6,
      }) + 12;
  }

  ly -= 20;
  b.drawUnderlinedText(p2, "Sitting balance", lx, ly, 9.2, true);
  for (const [sub, val] of [
    ["Static", data.functional.sittingBalance.static],
    ["Dynamic", data.functional.sittingBalance.dynamic],
  ] as const) {
    ly -= 18;
    b.drawText(p2, `${sub}:`, lx, ly, 8.8);
    let ox = lx + 44;
    for (const opt of ["Sat", "Fair", "Poor", "Unable"] as const) {
      ox =
        b.addCircleOption({
          page: p2,
          name: `sit_${sub.toLowerCase()}_${opt}`,
          x: ox,
          baselineY: ly,
          label: opt,
          checked: val === opt,
          fontSize: 8.6,
        }) + 9;
    }
  }

  ly -= 20;
  b.drawUnderlinedText(p2, "Standing balance", lx, ly, 9.2, true);
  for (const [sub, val] of [
    ["Static", data.functional.standingBalance.static],
    ["Dynamic", data.functional.standingBalance.dynamic],
  ] as const) {
    ly -= 18;
    b.drawText(p2, `${sub}:`, lx, ly, 8.8);
    let ox = lx + 44;
    for (const opt of ["Sat", "Fair", "Poor", "Unable"] as const) {
      ox =
        b.addCircleOption({
          page: p2,
          name: `stand_${sub.toLowerCase()}_${opt}`,
          x: ox,
          baselineY: ly,
          label: opt,
          checked: val === opt,
          fontSize: 8.6,
        }) + 9;
    }
  }

  ly -= 20;
  b.drawUnderlinedText(p2, "Stairs:", lx, ly, 9.0, true);
  await b.addAssistRow({
    page: p2,
    prefix: "stairs",
    x: lx + 34,
    baselineY: ly,
    value: data.functional.stairs,
    hasS: true,
    terminalChoice: "U",
    fontSize: 8.3,
  });

  ly -= 20;
  b.drawUnderlinedText(p2, "Wheelchair:", lx, ly, 9.0, true);
  let wx = lx + 56;
  for (const opt of ["N/A", "I", "A", "Power W/C"] as const) {
    wx =
      b.addCircleOption({
        page: p2,
        name: `wc_${opt.replace(/[^A-Za-z0-9]/g, "")}`,
        x: wx,
        baselineY: ly,
        label: opt,
        checked: data.functional.wheelchair === opt,
        fontSize: 8.5,
      }) + 8;
  }

  ly -= 20;
  b.drawText(p2, "MFAC:", lx, ly, 9.0, false);
  await b.addTextField({
    page: p2,
    name: "mfac",
    x: lx + 34,
    y: ly - 1.5,
    width: 110,
    height: 12,
    value: data.functional.mfac,
    fontSize: 9,
    underline: true,
  });

  // Right Column of Functional Assessment
  let rry = funcTop - 16;
  const rrx = funcMidX + 7;
  b.drawUnderlinedText(p2, "Transfer", rrx, rry, 9.2, true);

  const transferRows: Array<{
    label: string;
    prefix: string;
    val: AssistFieldValue;
    terminal: "D" | "U";
  }> = [
    { label: "Lying to sitting:", prefix: "tr_lie_sit", val: data.functional.transfer.lyingToSitting, terminal: "D" },
    { label: "Bed to chair:", prefix: "tr_bed_chair", val: data.functional.transfer.bedToChair, terminal: "D" },
    { label: "Sit to stand:", prefix: "tr_sit_stand", val: data.functional.transfer.sitToStand, terminal: "U" },
  ];
  for (const tr of transferRows) {
    rry -= 19;
    b.drawText(p2, tr.label, rrx, rry, 8.7);
    await b.addAssistRow({
      page: p2,
      prefix: tr.prefix,
      x: rrx + 66,
      baselineY: rry,
      value: tr.val,
      hasS: true,
      terminalChoice: tr.terminal,
      fontSize: 8.3,
    });
  }

  // Indoor & Outdoor
  const walkSections: Array<{
    title: string;
    prefix: string;
    sec: PtAssessmentFormData["functional"]["indoor"];
  }> = [
    { title: "Indoor", prefix: "indoor", sec: data.functional.indoor },
    { title: "Outdoor (>20min)", prefix: "outdoor", sec: data.functional.outdoor },
  ];
  for (const ws of walkSections) {
    rry -= 22;
    b.drawUnderlinedText(p2, ws.title, rrx, rry, 9.2, true);

    rry -= 19;
    b.drawText(p2, "Walking aid:", rrx, rry, 8.8);
    await b.addTextField({
      page: p2,
      name: `${ws.prefix}_aid`,
      x: rrx + 56,
      y: rry - 1.5,
      width: 145,
      height: 12,
      value: ws.sec.walkingAid,
      fontSize: 8.8,
      underline: true,
    });

    rry -= 19;
    b.drawText(p2, "Assistance:", rrx, rry, 8.8);
    await b.addAssistRow({
      page: p2,
      prefix: `${ws.prefix}_assist`,
      x: rrx + 50,
      baselineY: rry,
      value: ws.sec.assistance,
      hasS: true,
      terminalChoice: "D",
      fontSize: 8.3,
    });

    rry -= 19;
    b.drawText(p2, "Stability:", rrx, rry, 8.8);
    let sx = rrx + 50;
    for (const opt of ["Sat", "Fair", "Poor"] as const) {
      sx =
        b.addCircleOption({
          page: p2,
          name: `${ws.prefix}_stab_${opt}`,
          x: sx,
          baselineY: rry,
          label: opt,
          checked: ws.sec.stability === opt,
          fontSize: 8.6,
        }) + 10;
    }
  }

  // 2. Other assessment — EMS & Berg Balance Scale (Total ONLY populated; sub-items left unchecked)
  b.drawText(p2, "Other assessment", MARGIN_X, 524, 9.8, true);

  // Elderly Mobility Scale Table (4 rows x 4 cols, y: 444 .. 516)
  const emsTop = 516;
  const emsRowH = 18;
  const emsTotalH = emsRowH * 4;
  const emsBottom = emsTop - emsTotalH;
  const halfW = CONTENT_W / 2;
  const emsLabelW = 132;

  b.drawBox(p2, MARGIN_X, emsBottom, CONTENT_W, emsTotalH, 0.7);
  b.drawLine(p2, MARGIN_X + halfW, emsBottom, MARGIN_X + halfW, emsTop, 0.7);
  b.drawLine(p2, MARGIN_X + emsLabelW, emsBottom, MARGIN_X + emsLabelW, emsTop - emsRowH, 0.6);
  b.drawLine(p2, MARGIN_X + halfW + emsLabelW, emsBottom, MARGIN_X + halfW + emsLabelW, emsTop, 0.6);
  for (let r = 1; r < 4; r += 1) {
    b.drawLine(p2, MARGIN_X, emsTop - emsRowH * r, MARGIN_X + CONTENT_W, emsTop - emsRowH * r, 0.6);
  }

  // Row 0 Left: Elderly Mobility Scale (Total: ___/20)
  const emsR0Y = emsTop - emsRowH + 5;
  b.drawText(p2, "Elderly Mobility Scale (Total:", MARGIN_X + 5, emsR0Y, 9.0);
  await b.addTextField({
    page: p2,
    name: "ems_total",
    x: MARGIN_X + 124,
    y: emsR0Y - 1.5,
    width: 32,
    height: 12,
    value: data.emsTotal,
    fontSize: 9.2,
    underline: true,
    align: "center",
  });
  b.drawText(p2, "/20)", MARGIN_X + 157, emsR0Y, 9.0);

  const emsLeftRows: Array<{ label: string; scores: number[] }> = [
    { label: "Lying to sitting", scores: [0, 1, 2] },
    { label: "Sitting to lying", scores: [0, 1, 2] },
    { label: "Sitting to standing", scores: [0, 1, 2, 3] },
  ];
  for (let i = 0; i < emsLeftRows.length; i += 1) {
    const rowY = emsTop - emsRowH * (i + 2) + 5;
    b.drawText(p2, emsLeftRows[i].label, MARGIN_X + 5, rowY, 8.8);
    let sx = MARGIN_X + emsLabelW + 6;
    for (const sc of emsLeftRows[i].scores) {
      sx =
        b.addCircleOption({
          page: p2,
          name: `ems_l${i}_${sc}`,
          x: sx,
          baselineY: rowY,
          label: String(sc),
          checked: false,
          fontSize: 8.6,
        }) + 7;
    }
  }

  const emsRightRows: Array<{ label: string; scores: number[] }> = [
    { label: "Standing", scores: [0, 1, 2, 3] },
    { label: "Gait", scores: [0, 1, 2, 3] },
    { label: "Timed walk (6m)", scores: [0, 1, 2, 3] },
    { label: "Functional Reach", scores: [0, 2, 4] },
  ];
  for (let i = 0; i < emsRightRows.length; i += 1) {
    const rowY = emsTop - emsRowH * (i + 1) + 5;
    b.drawText(p2, emsRightRows[i].label, MARGIN_X + halfW + 5, rowY, 8.8);
    let sx = MARGIN_X + halfW + emsLabelW + 6;
    for (const sc of emsRightRows[i].scores) {
      sx =
        b.addCircleOption({
          page: p2,
          name: `ems_r${i}_${sc}`,
          x: sx,
          baselineY: rowY,
          label: String(sc),
          checked: false,
          fontSize: 8.6,
        }) + 7;
    }
  }

  // Berg Balance Scale Table (8 rows x 4 cols, y: 282 .. 426)
  const bbsTop = 426;
  const bbsRowH = 18;
  const bbsTotalH = bbsRowH * 8;
  const bbsBottom = bbsTop - bbsTotalH;
  const bbsLabelW = 132;

  b.drawBox(p2, MARGIN_X, bbsBottom, CONTENT_W, bbsTotalH, 0.7);
  b.drawLine(p2, MARGIN_X + halfW, bbsBottom, MARGIN_X + halfW, bbsTop - bbsRowH, 0.7);
  b.drawLine(p2, MARGIN_X + bbsLabelW, bbsBottom, MARGIN_X + bbsLabelW, bbsTop - bbsRowH, 0.6);
  b.drawLine(p2, MARGIN_X + halfW + bbsLabelW, bbsBottom, MARGIN_X + halfW + bbsLabelW, bbsTop - bbsRowH, 0.6);
  for (let r = 1; r < 8; r += 1) {
    b.drawLine(p2, MARGIN_X, bbsTop - bbsRowH * r, MARGIN_X + CONTENT_W, bbsTop - bbsRowH * r, 0.6);
  }

  const bbsR0Y = bbsTop - bbsRowH + 5;
  b.drawText(p2, "Berg Balance Scale (Total:", MARGIN_X + 5, bbsR0Y, 9.0);
  await b.addTextField({
    page: p2,
    name: "bbs_total",
    x: MARGIN_X + 114,
    y: bbsR0Y - 1.5,
    width: 32,
    height: 12,
    value: data.bbsTotal,
    fontSize: 9.2,
    underline: true,
    align: "center",
  });
  b.drawText(p2, "/56)", MARGIN_X + 147, bbsR0Y, 9.0);

  const bbsLeftItems = [
    "Sitting to standing",
    "Standing unsupported",
    "Sitting unsupported",
    "Standing to sitting",
    "Transfers",
    "Standing (eyes closed)",
    "Standing (feet together)",
  ];
  const bbsRightItems = [
    "Reaching Forward",
    "Pickup object from floor",
    "Turning to look back",
    "Turning 360 degrees",
    "Stepping on stool",
    "Tandem stance",
    "Standing on one foot",
  ];
  for (let i = 0; i < 7; i += 1) {
    const rowY = bbsTop - bbsRowH * (i + 2) + 5;
    b.drawText(p2, bbsLeftItems[i], MARGIN_X + 5, rowY, 8.6);
    let lxScore = MARGIN_X + bbsLabelW + 5;
    for (let sc = 0; sc <= 4; sc += 1) {
      lxScore =
        b.addCircleOption({
          page: p2,
          name: `bbs_l${i}_${sc}`,
          x: lxScore,
          baselineY: rowY,
          label: String(sc),
          checked: false,
          fontSize: 8.4,
        }) + 5;
    }

    b.drawText(p2, bbsRightItems[i], MARGIN_X + halfW + 5, rowY, 8.6);
    let rxScore = MARGIN_X + halfW + bbsLabelW + 5;
    for (let sc = 0; sc <= 4; sc += 1) {
      rxScore =
        b.addCircleOption({
          page: p2,
          name: `bbs_r${i}_${sc}`,
          x: rxScore,
          baselineY: rowY,
          label: String(sc),
          checked: false,
          fontSize: 8.4,
        }) + 5;
    }
  }

  // 3. Special Assessment (5 ruled lines, y: 158 .. 256)
  const spTop = 252;
  b.drawText(p2, "Special assessment:", MARGIN_X, spTop, 9.5);
  b.drawLine(p2, MARGIN_X + 82, spTop - 2, MARGIN_X + CONTENT_W, spTop - 2, 0.5);
  for (let lineIdx = 1; lineIdx <= 4; lineIdx += 1) {
    const lyRule = spTop - 2 - lineIdx * 20;
    b.drawLine(p2, MARGIN_X, lyRule, MARGIN_X + CONTENT_W, lyRule, 0.5);
  }
  await b.addTextField({
    page: p2,
    name: "special_assessment",
    x: MARGIN_X + 84,
    y: spTop - 84,
    width: CONTENT_W - 84,
    height: 94,
    value: data.specialAssessment,
    fontSize: 9,
    multiline: true,
  });

  // 4. Physiotherapist Signature & Date (y: 108)
  const sigY = 108;
  b.drawText(p2, "Physiotherapist:", MARGIN_X, sigY, 9.5);
  await b.addTextField({
    page: p2,
    name: "physiotherapist",
    x: MARGIN_X + 68,
    y: sigY - 1.5,
    width: 112,
    height: 13,
    value: data.physiotherapist,
    fontSize: 9.2,
    underline: true,
  });
  b.drawText(p2, "(", MARGIN_X + 186, sigY, 9.5);
  await b.addTextField({
    page: p2,
    name: "physiotherapist_title",
    x: MARGIN_X + 193,
    y: sigY - 1.5,
    width: 96,
    height: 13,
    value: data.physiotherapistTitle,
    fontSize: 9.0,
    align: "center",
  });
  b.drawText(p2, ")", MARGIN_X + 291, sigY, 9.5);

  b.drawText(p2, "Date:", MARGIN_X + 382, sigY, 9.5);
  await b.addTextField({
    page: p2,
    name: "assessment_date",
    x: MARGIN_X + 408,
    y: sigY - 1.5,
    width: 112,
    height: 13,
    value: data.date,
    fontSize: 9.2,
    underline: true,
    align: "center",
  });

  drawFooter(b, p2, "2-2");

  b.finalize();
  return pdfDoc.save();
}
