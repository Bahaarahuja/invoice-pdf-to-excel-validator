const RECORD_FIELDS = [
  {key:"fileName", label:"File", type:"readonly"},
  {key:"invoiceNo", label:"Invoice No", type:"text"},
  {key:"invoiceDate", label:"Invoice Date", type:"text"},
  {key:"poNo", label:"PO No", type:"text"},
  {key:"vendorName", label:"Vendor Name", type:"text"},
  {key:"vendorGstin", label:"Vendor GSTIN", type:"text"},
  {key:"buyerName", label:"Buyer Name", type:"text"},
  {key:"buyerGstin", label:"Buyer GSTIN", type:"text"},
  {key:"shipName", label:"Ship Name", type:"text"},
  {key:"shipGstin", label:"Ship GSTIN", type:"text"},
  {key:"bookName", label:"Book Name", type:"readonly"},
  {key:"language", label:"Language", type:"readonly"},
  {key:"isbn", label:"ISBN", type:"readonly"},
  {key:"qty", label:"Qty", type:"readonly"},
  {key:"rate", label:"Rate", type:"readonly"},
  {key:"printedAmount", label:"Amount Printed", type:"readonly"},
  {key:"taxableAmount", label:"Taxable Amount", type:"number"},
  {key:"cgstRate", label:"CGST %", type:"number"},
  {key:"cgstAmount", label:"CGST Amt", type:"number"},
  {key:"sgstRate", label:"SGST %", type:"number"},
  {key:"sgstAmount", label:"SGST Amt", type:"number"},
  {key:"igstRate", label:"IGST %", type:"number"},
  {key:"igstAmount", label:"IGST Amt", type:"number"},
  {key:"adjustment", label:"Adjustment", type:"number"},
  {key:"billedTotal", label:"Final Total", type:"number"},
  {key:"amountWords", label:"Amount Words", type:"textarea"},
  {key:"signedBy", label:"Signatory", type:"text"}
];

const STATUS_ORDER = {
  OK: 0,
  REVIEW: 1,
  DUPLICATE: 2,
  ISSUES: 3
};

let recordIdCounter = 1;

function ensureEmptyState(){
  const empty = $("emptyStateRow");
  if(!empty) return;
  empty.classList.toggle("hidden", recordRows().length > 0);
}

function recordRows(){
  return [...$("recordsBody").querySelectorAll("tr[data-record-id]")];
}

function wordsToNumber(raw){
  const units = {
    zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9,
    ten:10, eleven:11, twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16,
    seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30, forty:40, fifty:50,
    sixty:60, seventy:70, eighty:80, ninety:90
  };
  const scales = {
    hundred:100,
    thousand:1000,
    lakh:100000,
    lakhs:100000,
    crore:10000000,
    crores:10000000
  };
  const words = String(raw || "")
    .toLowerCase()
    .replace(/\b(?:inr|rs|rupee|rupees|only|and|paise)\b/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  let total = 0;
  let current = 0;
  for(const word of words){
    if(Object.prototype.hasOwnProperty.call(units, word)){
      current += units[word];
      continue;
    }
    if(word === "hundred"){
      current = (current || 1) * 100;
      continue;
    }
    if(Object.prototype.hasOwnProperty.call(scales, word)){
      const scale = scales[word];
      if(scale >= 1000){
        total += (current || 1) * scale;
        current = 0;
      }
    }
  }
  return total + current;
}

function sanitizeSignatory(value){
  return /authori[sz]ed signatory|this is/i.test(value || "") ? "" : clean(value);
}

function summarizeItemField(items, key, formatter){
  return (items || [])
    .map(item => item?.[key])
    .map(value => formatter ? formatter(value) : clean(value || ""))
    .filter(value => value !== "")
    .join("\n");
}

function summarizeNumericField(items, key){
  return summarizeItemField(items, key, value => value === "" || value === undefined || value === null ? "" : formatINR(money(value)));
}

function buildRecordFromParsed(file, parsed){
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  const taxableAmount = parsed.taxableFallback !== "" && parsed.taxableFallback !== undefined
    ? money(parsed.taxableFallback)
    : items.reduce((sum, item) => sum + money(item.amount), 0);

  return {
    recordId: String(recordIdCounter++),
    sourceId: `invoice-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
    addedAt: Date.now(),
    fileName: file.name,
    invoiceNo: clean(parsed.invoiceNo || ""),
    invoiceDate: clean(parsed.invoiceDate || ""),
    poNo: clean(parsed.poNo || ""),
    vendorName: clean(parsed.vendorName || ""),
    vendorGstin: clean(parsed.vendorGstin || ""),
    buyerName: clean(parsed.buyerName || ""),
    buyerGstin: clean(parsed.buyerGstin || ""),
    shipName: clean(parsed.shipName || ""),
    shipGstin: clean(parsed.shipGstin || ""),
    bookName: summarizeItemField(items, "book"),
    language: summarizeItemField(items, "language"),
    isbn: summarizeItemField(items, "isbn"),
    qty: summarizeItemField(items, "qty", value => value === "" || value === undefined || value === null ? "" : String(money(value))),
    rate: summarizeNumericField(items, "rate"),
    printedAmount: summarizeNumericField(items, "amount"),
    taxableAmount: taxableAmount || taxableAmount === 0 ? String(taxableAmount) : "",
    cgstRate: parsed.cgstRate === "" ? "" : String(money(parsed.cgstRate)),
    cgstAmount: parsed.cgstAmount === "" ? "" : String(money(parsed.cgstAmount)),
    sgstRate: parsed.sgstRate === "" ? "" : String(money(parsed.sgstRate)),
    sgstAmount: parsed.sgstAmount === "" ? "" : String(money(parsed.sgstAmount)),
    igstRate: parsed.igstRate === "" ? "" : String(money(parsed.igstRate)),
    igstAmount: parsed.igstAmount === "" ? "" : String(money(parsed.igstAmount)),
    adjustment: parsed.adjustment === "" ? "" : String(Number(parsed.adjustment)),
    billedTotal: parsed.billedTotal === "" ? "" : String(money(parsed.billedTotal)),
    amountWords: clean(parsed.amountWords || ""),
    signedBy: sanitizeSignatory(parsed.signedBy || ""),
    rawItems: items
  };
}

function cellInputValue(input){
  return input ? input.value.trim() : "";
}

function recordValuesFromRow(tr){
  const values = {
    recordId: tr.dataset.recordId,
    sourceId: tr.dataset.sourceId,
    addedAt: Number(tr.dataset.addedAt || 0),
    rawItems: JSON.parse(tr.dataset.itemsJson || "[]")
  };

  RECORD_FIELDS.forEach(field => {
    if(field.type === "readonly"){
      values[field.key] = clean(tr.querySelector(`[data-field="${field.key}"]`)?.textContent || "");
      return;
    }
    values[field.key] = cellInputValue(tr.querySelector(`[data-field="${field.key}"] .cell-input, [data-field="${field.key}"] .cell-textarea`));
  });

  return values;
}

function duplicateKeyForRecord(record){
  const invoiceNo = norm(record.invoiceNo);
  const vendorKey = norm(record.vendorGstin) || norm(record.vendorName);
  const total = record.billedTotal === "" ? "" : money(record.billedTotal).toFixed(2);
  if(!invoiceNo) return "";
  if(vendorKey && total) return `${vendorKey}|${invoiceNo}|${total}`;
  if(vendorKey) return `${vendorKey}|${invoiceNo}`;
  return total ? `${invoiceNo}|${total}` : invoiceNo;
}

function computeDuplicateSourceIds(records){
  const groups = new Map();
  for(const record of records){
    const key = duplicateKeyForRecord(record);
    if(!key) continue;
    if(!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(record.sourceId);
  }

  const duplicates = new Set();
  for(const sourceSet of groups.values()){
    if(sourceSet.size < 2) continue;
    for(const sourceId of sourceSet) duplicates.add(sourceId);
  }
  return duplicates;
}

function isValidEmail(value){
  return /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(String(value || "").trim());
}

function computeRecordDiagnostics(record, duplicateSourceIds){
  const errors = new Set();
  const warnings = new Set();
  const notes = [];

  const lineItems = Array.isArray(record.rawItems) ? record.rawItems : [];
  const taxableAmount = money(record.taxableAmount);
  const billedTotal = money(record.billedTotal);
  const adjustment = money(record.adjustment);
  const cgstRate = money(record.cgstRate);
  const cgstAmount = money(record.cgstAmount);
  const sgstRate = money(record.sgstRate);
  const sgstAmount = money(record.sgstAmount);
  const igstRate = money(record.igstRate);
  const igstAmount = money(record.igstAmount);

  const expectedCGST = taxableAmount * cgstRate / 100;
  const expectedSGST = taxableAmount * sgstRate / 100;
  const expectedIGST = taxableAmount * igstRate / 100;
  const expectedTotal = taxableAmount + cgstAmount + sgstAmount + igstAmount + adjustment;

  const hasLineItems = lineItems.length > 0;
  const lineCheckOk = hasLineItems && lineItems.every(item => {
    const qty = money(item.qty);
    const rate = money(item.rate);
    const amount = money(item.amount);
    return qty > 0 && rate > 0 && amount > 0 && equalMoney(qty * rate, amount);
  });

  if(!record.invoiceNo) errors.add("invoiceNo");
  if(!record.invoiceDate) errors.add("invoiceDate");
  if(!record.vendorName) errors.add("vendorName");
  if(!record.buyerName) errors.add("buyerName");
  if(!record.shipName) errors.add("shipName");
  if(!record.bookName) errors.add("bookName");
  if(!record.taxableAmount && record.taxableAmount !== "0") errors.add("taxableAmount");
  if(!record.billedTotal) errors.add("billedTotal");

  if(record.vendorGstin && !v29IsChecksumValidGstin(record.vendorGstin)) errors.add("vendorGstin");
  if(record.buyerGstin && !v29IsChecksumValidGstin(record.buyerGstin)) errors.add("buyerGstin");
  if(record.shipGstin && !v29IsChecksumValidGstin(record.shipGstin)) errors.add("shipGstin");

  if(hasLineItems && !lineCheckOk){
    ["bookName","qty","rate","printedAmount","taxableAmount"].forEach(key => errors.add(key));
    notes.push("Amount check failed for one or more rows: Qty x Rate does not match the printed amount.");
  }

  if(record.taxableAmount !== "" && record.cgstRate !== "" && record.cgstAmount !== "" && !equalMoney(expectedCGST, cgstAmount)){
    errors.add("cgstRate");
    errors.add("cgstAmount");
    notes.push(`CGST mismatch. Expected ${formatINR(expectedCGST)}.`);
  }
  if(record.taxableAmount !== "" && record.sgstRate !== "" && record.sgstAmount !== "" && !equalMoney(expectedSGST, sgstAmount)){
    errors.add("sgstRate");
    errors.add("sgstAmount");
    notes.push(`SGST mismatch. Expected ${formatINR(expectedSGST)}.`);
  }
  if(record.taxableAmount !== "" && record.igstRate !== "" && record.igstAmount !== "" && !equalMoney(expectedIGST, igstAmount)){
    errors.add("igstRate");
    errors.add("igstAmount");
    notes.push(`IGST mismatch. Expected ${formatINR(expectedIGST)}.`);
  }

  const totalCheckKnown = record.taxableAmount !== "" && record.billedTotal !== "";
  const totalCheckOk = totalCheckKnown && equalMoney(expectedTotal, billedTotal);
  if(totalCheckKnown && !totalCheckOk){
    ["taxableAmount","billedTotal","adjustment"].forEach(key => errors.add(key));
    if(record.cgstAmount !== "") errors.add("cgstAmount");
    if(record.sgstAmount !== "") errors.add("sgstAmount");
    if(record.igstAmount !== "") errors.add("igstAmount");
    notes.push(`Final total mismatch. Expected ${formatINR(expectedTotal)}.`);
  }

  const wordsParsed = wordsToNumber(record.amountWords);
  const wordsCheckKnown = record.amountWords !== "" && record.billedTotal !== "" && wordsParsed > 0;
  const wordsCheckOk = wordsCheckKnown && equalMoney(wordsParsed, billedTotal);
  if(record.amountWords !== "" && record.billedTotal !== "" && !wordsCheckOk){
    errors.add("amountWords");
    errors.add("billedTotal");
    notes.push(`Amount words mismatch. Read as ${formatINR(wordsParsed)}.`);
  }

  if(record.shipName && record.buyerName && norm(record.shipName) !== norm(record.buyerName)){
    errors.add("shipName");
    errors.add("buyerName");
    notes.push("Ship name and buyer name do not match.");
  }
  if(record.shipGstin && record.buyerGstin && norm(record.shipGstin) !== norm(record.buyerGstin)){
    errors.add("shipGstin");
    errors.add("buyerGstin");
    notes.push("Ship GSTIN and buyer GSTIN do not match.");
  }

  if(record.sourceId && duplicateSourceIds.has(record.sourceId)){
    ["invoiceNo","vendorGstin","billedTotal"].forEach(key => warnings.add(key));
    notes.push("Duplicate invoice found. Verify before export.");
  }

  if(record.vendorGstin === "" && record.vendorName) warnings.add("vendorGstin");
  if(record.buyerGstin === "" && record.buyerName) warnings.add("buyerGstin");
  if(record.shipGstin === "" && record.shipName) warnings.add("shipGstin");
  if(record.amountWords === "") warnings.add("amountWords");
  if(!record.bookName) warnings.add("bookName");

  const vendorEmail = record.vendorEmail || "";
  if(vendorEmail && !isValidEmail(vendorEmail)) errors.add("vendorEmail");

  let status = "OK";
  if(errors.size) status = "ISSUES";
  else if(record.sourceId && duplicateSourceIds.has(record.sourceId)) status = "DUPLICATE";
  else if(warnings.size) status = "REVIEW";

  return {
    status,
    isDuplicate: Boolean(record.sourceId && duplicateSourceIds.has(record.sourceId)),
    errors,
    warnings,
    notes,
    hasLineItems,
    lineCheckOk,
    totalCheckOk,
    totalCheckKnown,
    wordsCheckOk,
    wordsCheckKnown,
    expectedTotal,
    wordsParsed
  };
}

function setFieldClass(tr, fieldKey, className, active){
  const field = tr.querySelector(`[data-field="${fieldKey}"] .cell-input, [data-field="${fieldKey}"] .cell-textarea, [data-field="${fieldKey}"] .readonly-value`);
  if(field) field.classList.toggle(className, active);
  const cell = tr.querySelector(`[data-field="${fieldKey}"]`);
  if(cell) cell.classList.toggle(className, active);
}

function applyDiagnosticsToRow(tr, record, diagnostics){
  tr.classList.remove("record-ok", "record-review", "record-error", "record-duplicate");
  tr.classList.add(
    diagnostics.status === "OK" ? "record-ok" :
    diagnostics.status === "ISSUES" ? "record-error" :
    "record-review"
  );
  tr.classList.toggle("record-duplicate", diagnostics.isDuplicate);
  tr.dataset.status = diagnostics.status;
  tr.dataset.duplicate = diagnostics.isDuplicate ? "1" : "0";

  RECORD_FIELDS.forEach(field => {
    setFieldClass(tr, field.key, "field-error", diagnostics.errors.has(field.key));
    setFieldClass(tr, field.key, "field-warning", !diagnostics.errors.has(field.key) && diagnostics.warnings.has(field.key));
  });

  tr.querySelector('[data-meta="duplicate"]').innerHTML = diagnostics.isDuplicate
    ? '<span class="status-pill review">VERIFY</span>'
    : '<span class="status-pill ok">CLEAR</span>';

  tr.querySelector('[data-meta="lineCheck"]').innerHTML = diagnostics.lineCheckOk
    ? '<span class="status-pill ok">MATCHED</span>'
    : diagnostics.hasLineItems
      ? '<span class="status-pill bad">MISMATCH</span>'
      : '<span class="status-pill review">REVIEW</span>';

  tr.querySelector('[data-meta="totalCheck"]').innerHTML = diagnostics.totalCheckKnown
    ? (diagnostics.totalCheckOk ? '<span class="status-pill ok">MATCHED</span>' : '<span class="status-pill bad">MISMATCH</span>')
    : '<span class="status-pill review">REVIEW</span>';

  tr.querySelector('[data-meta="wordsCheck"]').innerHTML = diagnostics.wordsCheckKnown
    ? (diagnostics.wordsCheckOk ? '<span class="status-pill ok">MATCHED</span>' : '<span class="status-pill bad">MISMATCH</span>')
    : '<span class="status-pill review">REVIEW</span>';

  tr.querySelector('[data-meta="status"]').innerHTML =
    diagnostics.status === "OK"
      ? '<span class="status-pill ok">OK</span>'
      : diagnostics.status === "ISSUES"
        ? '<span class="status-pill bad">ISSUES</span>'
        : '<span class="status-pill review">REVIEW</span>';

  tr.querySelector('[data-meta="notes"]').textContent = diagnostics.notes.length
    ? diagnostics.notes.join(" ")
    : diagnostics.status === "OK"
      ? "Ready."
      : "Needs review.";
}

function refreshAllRecords(options = {}){
  const rows = recordRows();
  const records = rows.map(recordValuesFromRow);
  const duplicateSourceIds = computeDuplicateSourceIds(records);

  rows.forEach((tr, index) => {
    applyDiagnosticsToRow(tr, records[index], computeRecordDiagnostics(records[index], duplicateSourceIds));
  });

  applyRecordFiltersAndSort();
  updateRecordsSummary();
  if(options.showMessage) show("Validation refreshed for all records.");
}

function updateRecordsSummary(){
  const rows = recordRows();
  const visibleRows = rows.filter(row => row.style.display !== "none");
  const duplicateCount = rows.filter(row => row.dataset.duplicate === "1").length;
  const issueCount = rows.filter(row => row.dataset.status === "ISSUES").length;
  const reviewCount = rows.filter(row => row.dataset.status === "REVIEW" || row.dataset.status === "DUPLICATE").length;
  $("recordsSummary").textContent =
    `${visibleRows.length} visible record(s) | ${rows.length} total | ${duplicateCount} duplicate row(s) | ${issueCount} issue row(s) | ${reviewCount} review row(s)`;
}

function sortValueForRow(tr, sortBy){
  if(sortBy === "status") return STATUS_ORDER[tr.dataset.status || "REVIEW"] ?? 99;
  const record = recordValuesFromRow(tr);
  if(["billedTotal","taxableAmount","adjustment"].includes(sortBy)) return money(record[sortBy]);
  if(sortBy === "addedAt") return Number(record.addedAt || 0);
  return clean(record[sortBy] || "").toUpperCase();
}

function applyRecordFiltersAndSort(){
  const search = clean($("tableFilter").value).toUpperCase();
  const filterMode = $("filterMode").value;
  const sortBy = $("sortBy").value;
  const sortDirection = $("sortDirection").value;
  const body = $("recordsBody");
  const rows = recordRows();

  rows.sort((a, b) => {
    const left = sortValueForRow(a, sortBy);
    const right = sortValueForRow(b, sortBy);
    if(left < right) return sortDirection === "asc" ? -1 : 1;
    if(left > right) return sortDirection === "asc" ? 1 : -1;
    return 0;
  }).forEach(row => body.appendChild(row));

  rows.forEach(row => {
    const textBlob = row.textContent.toUpperCase();
    const matchesSearch = !search || textBlob.includes(search);
    const matchesMode =
      filterMode === "all" ||
      (filterMode === "issues" && row.dataset.status === "ISSUES") ||
      (filterMode === "duplicates" && row.dataset.duplicate === "1") ||
      (filterMode === "ok" && row.dataset.status === "OK");
    row.style.display = matchesSearch && matchesMode ? "" : "none";
  });

  updateRecordsSummary();
}

function createFieldCell(field, value){
  const td = document.createElement("td");
  td.dataset.field = field.key;

  if(field.type === "readonly"){
    const div = document.createElement("div");
    div.className = "readonly-value";
    div.textContent = value || "";
    div.title = value || "";
    td.appendChild(div);
    return td;
  }

  if(field.type === "textarea"){
    const textarea = document.createElement("textarea");
    textarea.className = "cell-textarea";
    textarea.value = value || "";
    textarea.title = value || "";
    textarea.addEventListener("input", () => {
      textarea.title = textarea.value || "";
      refreshAllRecords();
    });
    td.appendChild(textarea);
    return td;
  }

  const input = document.createElement("input");
  input.className = "cell-input";
  input.type = field.type === "number" ? "number" : "text";
  if(field.type === "number") input.step = "0.01";
  input.value = value || "";
  input.title = value || "";
  input.addEventListener("input", () => {
    input.title = input.value || "";
    refreshAllRecords();
  });
  td.appendChild(input);
  return td;
}

function addInvoiceRecord(record){
  const tr = document.createElement("tr");
  tr.dataset.recordId = record.recordId;
  tr.dataset.sourceId = record.sourceId;
  tr.dataset.addedAt = String(record.addedAt);
  tr.dataset.itemsJson = JSON.stringify(record.rawItems || []);

  RECORD_FIELDS.forEach(field => {
    tr.appendChild(createFieldCell(field, record[field.key]));
  });

  [
    ["duplicate", ""],
    ["lineCheck", ""],
    ["totalCheck", ""],
    ["wordsCheck", ""],
    ["status", ""],
    ["notes", ""]
  ].forEach(([name, text]) => {
    const td = document.createElement("td");
    td.dataset.meta = name;
    if(name === "status") td.className = "status-cell";
    if(name === "notes") td.className = "note-cell";
    td.textContent = text;
    tr.appendChild(td);
  });

  const removeTd = document.createElement("td");
  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.textContent = "Remove";
  removeButton.className = "secondary";
  removeButton.addEventListener("click", () => {
    tr.remove();
    ensureEmptyState();
    refreshAllRecords();
  });
  removeTd.appendChild(removeButton);
  tr.appendChild(removeTd);

  $("recordsBody").appendChild(tr);
  ensureEmptyState();
  refreshAllRecords();
}

function appendParsedInvoiceRecord(file, parsed){
  addInvoiceRecord(buildRecordFromParsed(file, parsed));
}
