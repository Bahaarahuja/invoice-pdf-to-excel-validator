const EXPORT_COLUMNS = [
  {header:"File", key:"fileName", width:38},
  {header:"Invoice No", key:"invoiceNo", width:20},
  {header:"Invoice Date", key:"invoiceDate", width:18},
  {header:"PO No", key:"poNo", width:26},
  {header:"Vendor Name", key:"vendorName", width:30},
  {header:"Vendor GSTIN", key:"vendorGstin", width:18},
  {header:"Buyer Name", key:"buyerName", width:30},
  {header:"Buyer GSTIN", key:"buyerGstin", width:18},
  {header:"Ship Name", key:"shipName", width:30},
  {header:"Ship GSTIN", key:"shipGstin", width:18},
  {header:"Book Name", key:"bookName", width:40},
  {header:"Language", key:"language", width:16},
  {header:"ISBN", key:"isbn", width:22},
  {header:"Qty", key:"qty", width:12},
  {header:"Rate", key:"rate", width:16},
  {header:"Amount Printed", key:"printedAmount", width:18},
  {header:"Taxable Amount", key:"taxableAmount", width:18},
  {header:"CGST %", key:"cgstRate", width:12},
  {header:"CGST Amt", key:"cgstAmount", width:14},
  {header:"SGST %", key:"sgstRate", width:12},
  {header:"SGST Amt", key:"sgstAmount", width:14},
  {header:"IGST %", key:"igstRate", width:12},
  {header:"IGST Amt", key:"igstAmount", width:14},
  {header:"Adjustment", key:"adjustment", width:16},
  {header:"Final Total", key:"billedTotal", width:18},
  {header:"Amount Words", key:"amountWords", width:52},
  {header:"Signatory", key:"signedBy", width:26},
  {header:"Duplicate", key:"duplicate", width:12},
  {header:"Amount Check", key:"amountCheck", width:16},
  {header:"Total Check", key:"totalCheck", width:16},
  {header:"Words Check", key:"wordsCheck", width:16},
  {header:"Status", key:"status", width:14},
  {header:"Notes", key:"notes", width:56}
];

const HELPER_COLUMNS = [
  {header:"_WordsParsed", key:"_wordsParsed", width:14, hidden:true},
  {header:"_HasLineItems", key:"_hasLineItems", width:14, hidden:true}
];

const EXCEL_COLUMNS = [...EXPORT_COLUMNS, ...HELPER_COLUMNS];
const EXPORT_HEADERS = EXPORT_COLUMNS.map(column => column.header);

const EXCEL_FILL = {
  header:"FFF3DFB0",
  okRow:"FFE2F0D9",
  reviewRow:"FFFFF2CC",
  issueRow:"FFF9D5D3",
  errorCell:"FFF4B6B6",
  warningCell:"FFFFE599",
  neutralCell:"FFFFFFFF"
};

function csvEscape(value){
  const text = String(value ?? "");
  if(/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function exportRows(){
  const visibleRows = recordRows().filter(row => row.style.display !== "none");
  return visibleRows.length ? visibleRows : recordRows();
}

function diagnosticsLabel(ok, known){
  if(ok) return "MATCHED";
  return known ? "MISMATCH" : "REVIEW";
}

function recordStatusFill(diagnostics){
  if(diagnostics.status === "ISSUES") return EXCEL_FILL.issueRow;
  if(diagnostics.status === "REVIEW" || diagnostics.status === "DUPLICATE" || diagnostics.isDuplicate){
    return EXCEL_FILL.reviewRow;
  }
  return EXCEL_FILL.okRow;
}

function excelColumnName(colNumber){
  let name = "";
  let value = colNumber;
  while(value > 0){
    const rem = (value - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function exportEntries(rows){
  const allRecords = recordRows().map(recordValuesFromRow);
  const duplicateSourceIds = computeDuplicateSourceIds(allRecords);

  return rows.map(row => {
    const record = recordValuesFromRow(row);
    const diagnostics = computeRecordDiagnostics(record, duplicateSourceIds);
    const values = {
      fileName: record.fileName,
      invoiceNo: record.invoiceNo,
      invoiceDate: record.invoiceDate,
      poNo: record.poNo,
      vendorName: record.vendorName,
      vendorGstin: record.vendorGstin,
      buyerName: record.buyerName,
      buyerGstin: record.buyerGstin,
      shipName: record.shipName,
      shipGstin: record.shipGstin,
      bookName: record.bookName,
      language: record.language,
      isbn: record.isbn,
      qty: record.qty,
      rate: record.rate,
      printedAmount: record.printedAmount,
      taxableAmount: record.taxableAmount,
      cgstRate: record.cgstRate,
      cgstAmount: record.cgstAmount,
      sgstRate: record.sgstRate,
      sgstAmount: record.sgstAmount,
      igstRate: record.igstRate,
      igstAmount: record.igstAmount,
      adjustment: record.adjustment,
      billedTotal: record.billedTotal,
      amountWords: record.amountWords,
      signedBy: record.signedBy,
      duplicate: diagnostics.isDuplicate ? "VERIFY" : "CLEAR",
      amountCheck: diagnostics.hasLineItems ? (diagnostics.lineCheckOk ? "MATCHED" : "MISMATCH") : "REVIEW",
      totalCheck: diagnosticsLabel(diagnostics.totalCheckOk, diagnostics.totalCheckKnown),
      wordsCheck: diagnosticsLabel(diagnostics.wordsCheckOk, diagnostics.wordsCheckKnown),
      status: diagnostics.status,
      notes: diagnostics.notes.join(" ")
    };

    return {
      record,
      diagnostics,
      values,
      helpers: {
        _wordsParsed: diagnostics.wordsParsed || 0,
        _hasLineItems: diagnostics.hasLineItems ? 1 : 0
      }
    };
  });
}

function downloadRecordsCsv(){
  const rows = exportRows();
  if(!rows.length){
    show("No records available to export.");
    return;
  }

  const lines = [EXPORT_HEADERS.map(csvEscape).join(",")];
  exportEntries(rows).forEach(entry => {
    const values = EXPORT_COLUMNS.map(column => entry.values[column.key]);
    lines.push(values.map(csvEscape).join(","));
  });

  const blob = new Blob([lines.join("\n")], {type:"text/csv;charset=utf-8"});
  saveAs(blob, "invoice-records.csv");
}

function applyExcelCellStyle(cell, fillColor, bold = false){
  cell.fill = {
    type:"pattern",
    pattern:"solid",
    fgColor:{argb:fillColor}
  };
  cell.font = {
    name:"Arial",
    size:10,
    bold,
    color:{argb:"FF000000"}
  };
  cell.alignment = {
    vertical:"top",
    horizontal:"left",
    wrapText:true
  };
  cell.border = {
    top:{style:"thin", color:{argb:"FF000000"}},
    left:{style:"thin", color:{argb:"FF000000"}},
    bottom:{style:"thin", color:{argb:"FF000000"}},
    right:{style:"thin", color:{argb:"FF000000"}}
  };
}

function styleExcelRow(row, entry){
  const baseFill = recordStatusFill(entry.diagnostics);
  row.eachCell(cell => applyExcelCellStyle(cell, baseFill));

  EXPORT_COLUMNS.forEach((column, index) => {
    const cell = row.getCell(index + 1);

    if(entry.diagnostics.errors.has(column.key)){
      applyExcelCellStyle(cell, EXCEL_FILL.errorCell, true);
      return;
    }

    if(entry.diagnostics.warnings.has(column.key)){
      applyExcelCellStyle(cell, EXCEL_FILL.warningCell);
      return;
    }

    if(column.key === "duplicate" && entry.diagnostics.isDuplicate){
      applyExcelCellStyle(cell, EXCEL_FILL.warningCell, true);
      return;
    }

    if(column.key === "amountCheck" && entry.values.amountCheck === "MISMATCH"){
      applyExcelCellStyle(cell, EXCEL_FILL.errorCell, true);
      return;
    }

    if(column.key === "totalCheck" && entry.values.totalCheck === "MISMATCH"){
      applyExcelCellStyle(cell, EXCEL_FILL.errorCell, true);
      return;
    }

    if(column.key === "wordsCheck" && entry.values.wordsCheck === "MISMATCH"){
      applyExcelCellStyle(cell, EXCEL_FILL.errorCell, true);
      return;
    }

    if(column.key === "status"){
      applyExcelCellStyle(cell, baseFill, true);
      if(entry.diagnostics.status === "ISSUES"){
        cell.font = {
          ...cell.font,
          color:{argb:"FF9C0006"}
        };
      }
    }

    if(column.key === "notes" && entry.diagnostics.status === "ISSUES"){
      applyExcelCellStyle(cell, EXCEL_FILL.errorCell, true);
    }
  });
}

function workbookFormulaHelpers(columnLetters, rowNumber){
  const ref = key => `${columnLetters[key]}${rowNumber}`;
  const asNumber = key => `IF(${ref(key)}="",0,VALUE(${ref(key)}))`;
  const hasLineBreak = key => `LEN(${ref(key)})<>LEN(SUBSTITUTE(${ref(key)},CHAR(10),""))`;

  return {
    amountCheck: `IF(OR(${ref("_hasLineItems")}=0,${hasLineBreak("qty")},${hasLineBreak("rate")},${hasLineBreak("printedAmount")}),"REVIEW",IF(AND(${ref("qty")}<>"",${ref("rate")}<>"",${ref("printedAmount")}<>""),IF(IFERROR(ABS(VALUE(${ref("qty")})*VALUE(${ref("rate")})-VALUE(${ref("printedAmount")})),999999)<=0.5,"MATCHED","MISMATCH"),"REVIEW"))`,
    totalCheck: `IF(OR(${ref("taxableAmount")}="",${ref("billedTotal")}=""),"REVIEW",IF(ABS((${asNumber("taxableAmount")}+${asNumber("cgstAmount")}+${asNumber("sgstAmount")}+${asNumber("igstAmount")}+${asNumber("adjustment")})-VALUE(${ref("billedTotal")}))<=0.5,"MATCHED","MISMATCH"))`,
    wordsCheck: `IF(OR(${ref("amountWords")}="",${ref("billedTotal")}="",${ref("_wordsParsed")}<=0),"REVIEW",IF(ABS(${ref("_wordsParsed")}-VALUE(${ref("billedTotal")}))<=0.5,"MATCHED","MISMATCH"))`,
    status: `IF(OR(${ref("invoiceNo")}="",${ref("invoiceDate")}="",${ref("vendorName")}="",${ref("buyerName")}="",${ref("shipName")}="",${ref("bookName")}="",${ref("taxableAmount")}="",${ref("billedTotal")}="",${ref("amountCheck")}="MISMATCH",${ref("totalCheck")}="MISMATCH",${ref("wordsCheck")}="MISMATCH"),"ISSUES",IF(OR(${ref("duplicate")}="VERIFY",${ref("amountCheck")}="REVIEW",${ref("totalCheck")}="REVIEW",${ref("wordsCheck")}="REVIEW",${ref("vendorGstin")}="",${ref("buyerGstin")}="",${ref("shipGstin")}="",${ref("amountWords")}=""),"REVIEW","OK"))`
  };
}

function addWorkbookConditionalFormatting(sheet, lastDataRow, columnLetters){
  if(typeof sheet.addConditionalFormatting !== "function" || lastDataRow < 2) return;

  const visibleEndColumn = columnLetters.notes;
  sheet.addConditionalFormatting({
    ref: `A2:${visibleEndColumn}${lastDataRow}`,
    rules: [
      {
        priority:30,
        type:"expression",
        formulae:[`$${columnLetters.status}2="ISSUES"`],
        style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.issueRow},fgColor:{argb:EXCEL_FILL.issueRow}}}
      },
      {
        priority:31,
        type:"expression",
        formulae:[`$${columnLetters.status}2="REVIEW"`],
        style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.reviewRow},fgColor:{argb:EXCEL_FILL.reviewRow}}}
      },
      {
        priority:32,
        type:"expression",
        formulae:[`$${columnLetters.status}2="OK"`],
        style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.okRow},fgColor:{argb:EXCEL_FILL.okRow}}}
      }
    ]
  });

  [
    columnLetters.amountCheck,
    columnLetters.totalCheck,
    columnLetters.wordsCheck,
    columnLetters.status
  ].forEach(letter => {
    sheet.addConditionalFormatting({
      ref: `${letter}2:${letter}${lastDataRow}`,
      rules: [
        {
          priority:1,
          type:"containsText",
          operator:"containsText",
          text:"MISMATCH",
          style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.errorCell},fgColor:{argb:EXCEL_FILL.errorCell}}}
        },
        {
          priority:2,
          type:"containsText",
          operator:"containsText",
          text:"ISSUES",
          style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.errorCell},fgColor:{argb:EXCEL_FILL.errorCell}}}
        },
        {
          priority:3,
          type:"containsText",
          operator:"containsText",
          text:"REVIEW",
          style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.warningCell},fgColor:{argb:EXCEL_FILL.warningCell}}}
        }
      ]
    });
  });

  sheet.addConditionalFormatting({
    ref: `${columnLetters.duplicate}2:${columnLetters.duplicate}${lastDataRow}`,
    rules: [
      {
        priority:1,
        type:"containsText",
        operator:"containsText",
        text:"VERIFY",
        style:{fill:{type:"pattern",pattern:"solid",bgColor:{argb:EXCEL_FILL.warningCell},fgColor:{argb:EXCEL_FILL.warningCell}}}
      }
    ]
  });
}

async function downloadRecordsExcel(){
  const rows = exportRows();
  if(!rows.length){
    show("No records available to export.");
    return;
  }
  if(typeof ExcelJS === "undefined"){
    show("Excel export is unavailable right now.");
    return;
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Invoice Records", {
    views: [{state:"frozen", ySplit:1}]
  });
  const entries = exportEntries(rows);
  const columnLetters = Object.fromEntries(
    EXCEL_COLUMNS.map((column, index) => [column.key, excelColumnName(index + 1)])
  );

  sheet.columns = EXCEL_COLUMNS.map(column => ({
    header:column.header,
    key:column.key,
    width:column.width,
    hidden:Boolean(column.hidden)
  }));

  entries.forEach((entry, index) => {
    const rowNumber = index + 2;
    const formulas = workbookFormulaHelpers(columnLetters, rowNumber);
    sheet.addRow({
      ...entry.values,
      amountCheck: {
        formula: formulas.amountCheck,
        result: entry.values.amountCheck
      },
      totalCheck: {
        formula: formulas.totalCheck,
        result: entry.values.totalCheck
      },
      wordsCheck: {
        formula: formulas.wordsCheck,
        result: entry.values.wordsCheck
      },
      status: {
        formula: formulas.status,
        result: entry.values.status
      },
      _wordsParsed: entry.helpers._wordsParsed,
      _hasLineItems: entry.helpers._hasLineItems
    });
  });

  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell(cell => {
    applyExcelCellStyle(cell, EXCEL_FILL.header, true);
    cell.alignment = {
      vertical:"middle",
      horizontal:"center",
      wrapText:true
    };
  });

  entries.forEach((entry, index) => {
    const row = sheet.getRow(index + 2);
    row.height = 30;
    styleExcelRow(row, entry);
  });

  addWorkbookConditionalFormatting(sheet, entries.length + 1, columnLetters);

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob(
    [buffer],
    {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
  );
  saveAs(blob, "invoice-records.xlsx");
}
