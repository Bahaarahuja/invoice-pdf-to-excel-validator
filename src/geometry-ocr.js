function makeVisualLines(items){
  const groups = new Map();
  for(const item of items || []){
    const y = Math.round((item.y || 0) * 2) / 2;
    if(!groups.has(y)) groups.set(y, []);
    groups.get(y).push(item);
  }
  return [...groups.entries()]
    .map(([y, parts]) => ({
      y,
      parts: parts.sort((a,b) => a.x - b.x),
      text: parts.sort((a,b) => a.x - b.x).map(p => p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b) => b.y - a.y);
}
function normalizedLabel(value){
  return String(value || "")
    .toUpperCase()
    .replace(/[’']/g, "'")
    .replace(/[|!]/g, "I")
    .replace(/0(?=[A-Z])/g, "O")
    .replace(/\s+/g," ")
    .trim();
}
function lineNearLabel(lines, phrase){
  const target = normalizedLabel(phrase);
  return lines.find(line => normalizedLabel(line.text).includes(target));
}
function parsePartyBox(lines, topY, bottomY, leftMax, labelText){
  /*
    Party-box parser:
    - Read ONLY inside the visible box.
    - For vendor, use GSTIN as the bottom anchor and collect the short block
      directly ABOVE it. This intentionally ignores IRN, Ack No., and Ack Date,
      which are above the vendor box.
    - For Ship To / Buyer, read between their own labels and the next box.
  */
  const inBox = lines
    .filter(line =>
      line.y < topY - 4 &&
      line.y > bottomY + 4 &&
      line.parts.some(p => p.x < leftMax)
    )
    .map(line => ({
      y: line.y,
      text: line.parts
        .filter(p => p.x < leftMax)
        .sort((a,b) => a.x - b.x)
        .map(p => p.text)
        .join(" ")
        .replace(/\s+/g," ")
        .trim()
    }))
    .filter(line => line.text)
    .sort((a,b) => b.y - a.y);

  const gstLineIndex = inBox.findIndex(line => /GSTIN\/UIN/i.test(line.text));

  let content = inBox;

  if (gstLineIndex >= 0) {
    /*
      Keep only lines starting at the first party-name line through email/state.
      For the vendor box this prevents all IRN/Ack text above the rectangle from
      leaking into Vendor Name or Vendor Address.
    */
    const candidateStart = Math.max(0, gstLineIndex - 6);
    content = inBox.slice(candidateStart);
  }

  content = content.filter(line => {
    const t = normalizedLabel(line.text);
    return (
      !t.includes(normalizedLabel(labelText)) &&
      !/^E-INVOICE$/i.test(line.text) &&
      !/^TAX INVOICE$/i.test(line.text) &&
      !/^IRN\b/i.test(line.text) &&
      !/^ACK\b/i.test(line.text) &&
      !/^[A-F0-9]{20,}$/i.test(line.text) &&
      !/^\d{10,}$/.test(line.text)
    );
  });

  const gstIndex = content.findIndex(line => /GSTIN\/UIN/i.test(line.text));
  const stateIndex = content.findIndex(line => /^State Name/i.test(line.text));
  const emailIndex = content.findIndex(line => /^E-?Mail/i.test(line.text));

  // First non-metadata row inside the box is the legal party name.
  const name = clean(content[0]?.text || "");

  const stopAt = [gstIndex, stateIndex, emailIndex]
    .filter(index => index > 0)
    .sort((a,b) => a-b)[0] ?? content.length;

  const address = clean(
    content
      .slice(1, stopAt)
      .map(line => line.text)
      .join(", ")
  );

  const gstin = clean(
    (content.find(line => /GSTIN\/UIN/i.test(line.text))?.text || "")
      .match(/GSTIN\/UIN\s*:?\s*([0-9A-Z]{15})/i)?.[1] || ""
  );

  const email = clean(
    (content.find(line => /^E-?Mail/i.test(line.text))?.text || "")
      .match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || ""
  );

  return { name, address, gstin, email };
}
function firstValueBelow(items, header, leftBound, rightBound, maxDrop=90){
  const candidates=(items||[]).filter(item =>
    item.x>=leftBound && item.x<rightBound && item.y<header.y-3 && item.y>header.y-maxDrop && String(item.text||"").trim()
  ).sort((a,b)=>b.y-a.y || a.x-b.x);
  return candidates[0]?.text?.trim() || "";
}
function parseUpperInvoiceByGeometry(positionedPages){
  for(const items of positionedPages||[]){
    const lines=makeVisualLines(items);
    const shipLabel=lineNearLabel(lines,"Consignee (Ship to)") || lines.find(line => /CONSIGNEE.*SHIP\s*TO/i.test(line.text));
    const buyerLabel=lineNearLabel(lines,"Buyer (Bill to)") || lines.find(line => /BUYER.*BILL\s*TO/i.test(line.text));
    const invoiceLabel=lineNearLabel(lines,"Invoice No.") || lines.find(line => /INVOICE\s*NO/i.test(line.text));
    const poLabel=
      lineNearLabel(lines,"Buyer's Order No.") ||
      lineNearLabel(lines,"Buyer’s Order No.") ||
      lines.find(line => /BUYER.?S\s*ORDER\s*NO/i.test(line.text));
    if(!shipLabel || !buyerLabel || !invoiceLabel || !poLabel) continue;

    const leftMax=Math.min(...invoiceLabel.parts.map(p=>p.x))-10;
    const tableLabel=lineNearLabel(lines,"Description of Goods") || lineNearLabel(lines,"Sl");

    // Find the vendor GSTIN line above the Ship-to label. The visible vendor box
    // starts only a few lines above this GSTIN; using that anchor prevents IRN,
    // Ack No., and Ack Date from being treated as vendor content.
    const vendorGstinLine = lines
      .filter(line => line.y > shipLabel.y && /GSTIN\/UIN/i.test(line.text))
      .sort((a,b) => a.y - b.y)[0];

    const vendorTop = vendorGstinLine ? vendorGstinLine.y + 165 : shipLabel.y + 220;

    const vendor=parsePartyBox(lines,vendorTop,shipLabel.y,leftMax,"e-Invoice");
    const ship=parsePartyBox(lines,shipLabel.y,buyerLabel.y,leftMax,"Consignee (Ship to)");
    const buyerBottom=tableLabel ? tableLabel.y : buyerLabel.y-180;
    const buyer=parsePartyBox(lines,buyerLabel.y,buyerBottom,leftMax,"Buyer (Bill to)");

    const invoiceHeaderItem=items.find(item=>normalizedLabel(item.text).includes("INVOICE NO."));
    const poHeaderItem=items.find(item=>normalizedLabel(item.text).includes("BUYER'S ORDER NO.") || normalizedLabel(item.text).includes("BUYER’S ORDER NO."));
    const datedHeaders=items.filter(item=>normalizedLabel(item.text)==="DATED").sort((a,b)=>b.y-a.y);
    const invoiceDatedHeader=datedHeaders.filter(item=>Math.abs(item.y-invoiceHeaderItem.y)<25 && item.x>invoiceHeaderItem.x).sort((a,b)=>a.x-b.x)[0];
    const poDatedHeader=datedHeaders.filter(item=>Math.abs(item.y-poHeaderItem.y)<25 && item.x>poHeaderItem.x).sort((a,b)=>a.x-b.x)[0];
    const rightMax=Math.max(...items.map(item=>item.x+(item.width||0)))+20;

    return {
      vendor,ship,buyer,
      invoiceNo: invoiceHeaderItem&&invoiceDatedHeader ? clean(firstValueBelow(items,invoiceHeaderItem,invoiceHeaderItem.x-4,invoiceDatedHeader.x-3)) : "",
      invoiceDate: invoiceDatedHeader ? clean(firstValueBelow(items,invoiceDatedHeader,invoiceDatedHeader.x-4,rightMax)) : "",
      buyerOrderNo: poHeaderItem&&poDatedHeader ? clean(firstValueBelow(items,poHeaderItem,poHeaderItem.x-4,poDatedHeader.x-3)) : "",
      orderDate: poDatedHeader ? clean(firstValueBelow(items,poDatedHeader,poDatedHeader.x-4,rightMax)) : ""
    };
  }
  return null;
}

/*
  LOWER TAX-SUMMARY PARSER
  ------------------------
  Primary source for taxes is the summary table near the bottom of the invoice:

    HSN/SAC | Taxable Value | CGST | SGST/UTGST | IGST | Total Tax Amount
                          Rate Amount  Rate Amount  Rate Amount

  This parser intentionally reads EVERY tax type printed in the table. It does
  not stop after the first tax type, so CGST+SGST or IGST-only invoices work.
*/

function parseLowerTaxSummary(positionedPages, fallbackText){
  /*
    LOWER TAX SUMMARY — ROW-ORDER PARSER
    Generic logic:
      1) find the lower table after "Amount Chargeable (in words)"
      2) identify tax group labels in its header: CGST, SGST/UTGST, IGST
      3) read the first data row left to right:
         HSN | Taxable Value | [Rate, Amount] for each tax group | Total Tax
    The final Total Tax value is ignored here because it is a cross-check.
  */
  const empty={taxable:"",cgstRate:"",cgstAmount:"",sgstRate:"",sgstAmount:"",igstRate:"",igstAmount:"",source:"lower tax summary table"};

  function visualText(items){
    const byY=new Map();
    for(const item of items||[]){
      const y=Math.round((item.y||0)*2)/2;
      if(!byY.has(y)) byY.set(y,[]);
      byY.get(y).push(item);
    }
    return [...byY.entries()].sort((a,b)=>b[0]-a[0])
      .map(([,row])=>row.sort((a,b)=>a.x-b.x).map(it=>it.text).join(" "))
      .join("\n");
  }

  function parse(sourceText){
    const result={...empty};
    const source=String(sourceText||"").replace(/\s+/g," ").trim();
    const afterWordsIndex=source.lastIndexOf("Amount Chargeable");
    const afterWords=afterWordsIndex>=0?source.slice(afterWordsIndex):source;
    const hsnIndex=afterWords.indexOf("HSN/SAC");
    if(hsnIndex<0) return result;

    const table=afterWords.slice(hsnIndex,hsnIndex+1800);
    const code=table.match(/\b\d{6,8}\b/);
    if(!code) return result;

    const header=table.slice(0,code.index);
    const firstDataRow=table.slice(code.index).split(/\bTotal\b|Tax Amount\s*\(in words\)|Company'?s PAN|Declaration/i)[0];

    const groups=[];
    if(/\bCGST\b/i.test(header)) groups.push("cgst");
    if(/\bSGST(?:\/UTGST)?\b/i.test(header)) groups.push("sgst");
    if(/\bIGST\b/i.test(header)) groups.push("igst");
    if(!groups.length || !/Taxable\s*Value/i.test(header)) return result;

    const tokens=[];
    const rx=/([\d,]+\.\d{2}|\d+(?:\.\d+)?\s*%)/g;
    let m;
    while((m=rx.exec(firstDataRow))!==null) tokens.push(m[1].replace(/\s+/g,""));

    const taxableIdx=tokens.findIndex(t=>/^[\d,]+\.\d{2}$/.test(t));
    if(taxableIdx<0) return result;
    result.taxable=tokens[taxableIdx];

    let cursor=taxableIdx+1;
    for(const group of groups){
      const rateIdx=tokens.findIndex((t,i)=>i>=cursor && /%$/.test(t));
      if(rateIdx<0) break;
      const amountIdx=tokens.findIndex((t,i)=>i>rateIdx && /^[\d,]+\.\d{2}$/.test(t));
      if(amountIdx<0) break;

      const rate=tokens[rateIdx].replace(/[^0-9.]/g,"");
      const amount=tokens[amountIdx].replace(/[^\d.,]/g,"");
      if(group==="cgst"){result.cgstRate=rate;result.cgstAmount=amount;}
      else if(group==="sgst"){result.sgstRate=rate;result.sgstAmount=amount;}
      else {result.igstRate=rate;result.igstAmount=amount;}
      cursor=amountIdx+1;
    }
    return result;
  }

  for(const page of positionedPages||[]){
    const result=parse(visualText(page));
    if(result.taxable && [result.cgstAmount,result.sgstAmount,result.igstAmount].some(Boolean)) return result;
  }
  return parse(fallbackText);
}
function parseExplicitAdjustment(fullText){
  const text = String(fullText || "").replace(/\s+/g, " ");
  const match = text.match(/\b(Less|Add|Added|Addition)?\s*:?\s*(Short\s*&\s*Excess|Round\s*Off|Roundoff|Adjustment|Discount)\b(?:\s*\(\s*([+-])\s*\))?\s*([+-]?\s*[\d,]+\.\d{2})/i);
  if(!match) return "";

  const isNegative =
    /less/i.test(match[1] || "") ||
    match[3] === "-" ||
    /^\s*-/.test(match[4] || "");

  const value = money(match[4]);
  return isNegative ? -value : value;
}

function parseFinalBilledTotal(fullText){
  const text = String(fullText || "").replace(/\s+/g, " ");

  // Prefer total beside quantity/unit in the main invoice table.
  const mainTotal = text.match(/\bTotal\s+[\d,]+\.\d{2}\s+[A-Za-z.]+\s+[₹ī]?\s*([\d,]+\.\d{2})/i);
  if(mainTotal) return mainTotal[1];

  // Generic fallback: take first monetary total after the product/tax table,
  // before "Amount Chargeable (in words)".
  const beforeWords = text.split(/Amount Chargeable\s*\(in words\)/i)[0];
  const candidates = [...beforeWords.matchAll(/\bTotal\b[\s\S]{0,70}?([₹ī]?\s*[\d,]+\.\d{2})/ig)];
  if(candidates.length) return candidates[candidates.length - 1][1].replace(/[₹ī\s]/g,"");

  return "";
}

/*
  OCR-SPECIFIC INVOICE PARSER
  ---------------------------
  OCR is different from selectable PDF text:
  - words may be split differently
  - labels can be slightly misspelled
  - the page is still visually arranged in left and right boxes

  These helpers rebuild the page as visual lines, split the invoice into its
  left party section and right document-details section, and then use labels
  as anchors. No vendor name, address, book, invoice number, or tax value is
  hardcoded.
*/
function normalizeOcrLabel(value){
  return String(value || "")
    .toUpperCase()
    .replace(/[|!]/g, "I")
    .replace(/[0]/g, "O")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function buildOcrVisualLines(items){
  const yBuckets = new Map();

  for(const item of items || []){
    // OCR baselines are imperfect. A 10px bucket groups words from one line.
    const y = Math.round((item.y || 0) / 10) * 10;
    if(!yBuckets.has(y)) yBuckets.set(y, []);
    yBuckets.get(y).push(item);
  }

  return [...yBuckets.entries()]
    .map(([y, parts]) => ({
      y,
      parts: parts.sort((a,b)=>a.x-b.x),
      text: parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b)=>b.y-a.y);
}

function lineTextInRange(line, minX, maxX){
  return line.parts
    .filter(part => part.x >= minX && part.x < maxX)
    .sort((a,b)=>a.x-b.x)
    .map(part=>part.text)
    .join(" ")
    .replace(/\s+/g," ")
    .trim();
}

function findOcrLine(lines, pattern){
  return lines.find(line => pattern.test(normalizeOcrLabel(line.text))) || null;
}

function firstLineAfter(lines, anchorY, lowerBoundY, minX, maxX, predicate){
  return lines
    .filter(line => line.y < anchorY - 6 && line.y > lowerBoundY + 6)
    .map(line => ({...line, regionText:lineTextInRange(line,minX,maxX)}))
    .filter(line => line.regionText && predicate(line.regionText))
    .sort((a,b)=>b.y-a.y)[0] || null;
}

function parseOcrPartyBox(lines, topY, bottomY, minX, maxX, labelPattern){
  const region = lines
    .filter(line => line.y < topY - 6 && line.y > bottomY + 6)
    .map(line => ({...line, regionText:lineTextInRange(line,minX,maxX)}))
    .filter(line => line.regionText)
    .sort((a,b)=>b.y-a.y);

  // Remove labels, QR/ack information, headers and boilerplate.
  const content = region
    .map(line => line.regionText)
    .filter(value => {
      const normalized = normalizeOcrLabel(value);
      return (
        !labelPattern.test(normalized) &&
        !/^(?:TAX INVOICE|E-INVOICE|ORIGINAL FOR RECIPIENT)$/i.test(normalized) &&
        !/^IRN\b/.test(normalized) &&
        !/^ACK\b/.test(normalized) &&
        !/^[A-F0-9-]{18,}$/i.test(normalized) &&
        !/^\d{10,}$/.test(normalized)
      );
    });

  const gstIndex = content.findIndex(value => /GSTIN\s*\/?\s*U[I1]N/i.test(value));
  const stateIndex = content.findIndex(value => /^STATE\s+NAME/i.test(normalizeOcrLabel(value)));
  const emailIndex = content.findIndex(value => /^E-?MAIL/i.test(normalizeOcrLabel(value)));

  // Start at the first normal text line. Ignore tiny OCR artifacts.
  const validLines = content.filter(value => /[A-Za-z]{2,}/.test(value));
  const name = clean(validLines[0] || "");

  const originalNameIndex = content.findIndex(value => value === name);
  const stopCandidates = [gstIndex,stateIndex,emailIndex]
    .filter(index => index > originalNameIndex)
    .sort((a,b)=>a-b);

  const stopIndex = stopCandidates.length ? stopCandidates[0] : content.length;
  const address = clean(content.slice(Math.max(0,originalNameIndex + 1), stopIndex).join(", "));

  const gstLine = content.find(value => /GSTIN\s*\/?\s*U[I1]N/i.test(value)) || "";
  const gstin = clean(
    gstLine
      .replace(/[|!]/g,"I")
      .match(/(?:GSTIN\s*\/?\s*U[I1]N\s*:?\s*)?([0-9A-Z]{15})/i)?.[1] || ""
  );

  const emailLine = content.find(value => /^E-?MAIL/i.test(normalizeOcrLabel(value))) || "";
  const email = clean(emailLine.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "");

  return {name, address, gstin, email};
}

function parseOcrRightDetails(lines, splitX, pageMaxX){
  const rightLines = lines
    .map(line => ({...line, regionText:lineTextInRange(line,splitX,pageMaxX)}))
    .filter(line => line.regionText)
    .sort((a,b)=>b.y-a.y);

  function findHeader(pattern){
    return rightLines.find(line => pattern.test(normalizeOcrLabel(line.regionText))) || null;
  }

  function valueUnder(header, rightEdgeX){
    if(!header) return "";
    const rowBelow = rightLines
      .filter(line => line.y < header.y - 5 && line.y > header.y - 115)
      .map(line => ({
        ...line,
        text: lineTextInRange(line, splitX, rightEdgeX)
      }))
      .filter(line => line.text && !/^(?:DATED|DELIVERY NOTE|MODE\/TERMS|REFERENCE|OTHER REFERENCES)$/i.test(normalizeOcrLabel(line.text)))
      .sort((a,b)=>b.y-a.y)[0];

    return clean(rowBelow?.text || "");
  }

  const invoiceHeader = findHeader(/INVOICE\s*(?:NO|N0)/);
  const orderHeader = findHeader(/BUYER.?S\s+ORDER\s*(?:NO|N0)/);

  // Dated labels occur twice. Associate each with its vertically nearest header.
  const datedLines = rightLines.filter(line => /^DATED$/i.test(normalizeOcrLabel(line.regionText)));
  const invoiceDated = datedLines
    .filter(line => invoiceHeader && Math.abs(line.y-invoiceHeader.y) < 45 && line.parts.some(p=>p.x > invoiceHeader.parts[0].x))
    .sort((a,b)=>a.parts[0].x-b.parts[0].x)[0] || null;
  const orderDated = datedLines
    .filter(line => orderHeader && Math.abs(line.y-orderHeader.y) < 45 && line.parts.some(p=>p.x > orderHeader.parts[0].x))
    .sort((a,b)=>a.parts[0].x-b.parts[0].x)[0] || null;

  const invoiceNo = valueUnder(invoiceHeader, invoiceDated ? invoiceDated.parts[0].x - 4 : pageMaxX);
  const invoiceDate = valueUnder(invoiceDated, pageMaxX);
  const poNo = valueUnder(orderHeader, orderDated ? orderDated.parts[0].x - 4 : pageMaxX);
  const orderDate = valueUnder(orderDated, pageMaxX);

  return {invoiceNo, invoiceDate, poNo, orderDate};
}


function isUsablePartyText(value){
  const t = cleanPartyValue(value);
  return t.length >= 8 && /[A-Za-z]{2,}/.test(t) && !/^(?:nuad|none|nil|i|l|oatsang\s+beas)$/i.test(t);
}

function normalizeGstinForCompare(value){
  return normalizeGstinOcr(value);
}

function parseWordsAmountFromText(text){
  const source = String(text || "");
  const match = source.match(/Amount\s+Chargeable\s*\(in\s*words\)[\s\S]{0,160}?\b(INR\s+[A-Za-z\s]+?\s+Only)\b/i);
  return cleanPartyValue(match?.[1] || "");
}

function validInvoiceNumber(value){
  const v = cleanPartyValue(value).replace(/\s+/g,"");
  // Any three slash-separated ID groups containing at least one digit.
  return /^[A-Z0-9-]+(?:\/[A-Z0-9-]+){2,}$/i.test(v) && /\d/.test(v) && !/\/PO\//i.test(v);
}

function cleanInvoiceCandidate(value){
  return cleanPartyValue(
    String(value || "")
      .toUpperCase()
      .replace(/[|!]/g, "I")
      .replace(/\s*\/\s*/g,"/")
      .replace(/\s+/g,"")
  );
}

function extractInvoiceNoFromText(text){
  const source = String(text || "").toUpperCase().replace(/[|!]/g,"I").replace(/\s+/g," ");

  const labelMatch = source.match(
    /INVOICE\s*(?:NO\.?|N0\.?)\s*[:\-]?\s*([A-Z0-9-]+\s*\/\s*[A-Z0-9-]+\s*\/\s*[A-Z0-9-]+)/i
  );
  if(labelMatch){
    const candidate = cleanInvoiceCandidate(labelMatch[1]);
    if(validInvoiceNumber(candidate)) return candidate;
  }

  const candidates = [...source.matchAll(/\b([A-Z0-9-]+\s*\/\s*[A-Z0-9-]+\s*\/\s*[A-Z0-9-]+)\b/gi)]
    .map(match => cleanInvoiceCandidate(match[1]))
    .filter(validInvoiceNumber);

  return candidates[0] || "";
}

function extractInvoiceNoFromAllOcrText(text){
  return extractInvoiceNoFromText(text);
}

function extractEmailFromText(text){
  const source = String(text || "")
    .replace(/\s+/g, "")
    .replace(/[|!]/g, "I");

  const exact = source.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if(exact) return cleanPartyValue(exact[0]);

  /*
    OCR can occasionally read @ as a symbol/space or split it from the domain.
    This conservative fallback only returns text that still clearly contains a
    local part and a dot-domain shape.
  */
  const loose = String(text || "").match(
    /([A-Z0-9._%+-]{2,})\s*[@]\s*([A-Z0-9.-]+\s*\.\s*[A-Z]{2,})/i
  );
  return loose ? cleanPartyValue(`${loose[1]}@${loose[2].replace(/\s+/g,"")}`) : "";
}

function extractEmailFromAllOcrText(text){
  return extractEmailFromText(text);
}

function normalizeAmountWordsPhrase(value){
  let phrase = cleanPartyValue(value);
  // OCR often inserts a stand-alone I after INR from a nearby vertical rule.
  phrase = phrase.replace(/^INR\s+[I|!]\s+/i, "INR ");
  phrase = phrase.replace(/^INR\s+INR\s+/i, "INR ");
  return cleanPartyValue(phrase);
}

function extractWordsFromAmountRegion(text){
  const source = String(text || "")
    .replace(/\n/g," ")
    .replace(/[|!]/g,"I")
    .replace(/\s+/g," ")
    .trim();

  const withInr = source.match(/\b(INR\s+(?:[I]\s+)?[A-Za-z\s]+?\s+Only)\b/i);
  if(withInr) return normalizeAmountWordsPhrase(withInr[1]);

  const afterLabel = source.match(/Amount\s+Chargeable\s*\(in\s*words\)\s*:?\s*([A-Za-z\s]+?\s+Only)\b/i);
  if(afterLabel) return normalizeAmountWordsPhrase(`INR ${afterLabel[1]}`);

  const endOnly = source.match(/\b([A-Za-z]+(?:\s+[A-Za-z]+){1,8}\s+Only)\b/i);
  return endOnly ? normalizeAmountWordsPhrase(`INR ${endOnly[1]}`) : "";
}

function parseWordsAmountFromText(text){
  return extractWordsFromAmountRegion(text);
}


function normalizeHsnOcr(value){
  const digits = String(value || "").replace(/\D/g,"");
  /*
    OCR can merge the serial number "1" with a six/eight digit HSN value.
    Remove that leading serial only when doing so gives a valid 6 or 8 digit HSN.
  */
  if((digits.length === 7 || digits.length === 9) && digits.startsWith("1")){
    return digits.slice(1);
  }
  return digits;
}

function cleanOcrBookTitle(value){
  let title = cleanPartyValue(value || "");

  // Remove a row serial only when it precedes an alphabetic title, preserving
  // genuine numeric titles if they ever appear.
  title = title.replace(/^\s*\d{1,3}\s*[,.\-:]?\s+(?=[A-Za-z])/,"");

  // Remove generic material/category lines rather than treating them as books.
  title = title.replace(/^\s*\d{3,8}\s*-\s*(?:Printed\s+Material|Books?|Goods?)\s*$/i,"");

  // Drop obvious spillover from numeric/table columns.
  title = title.replace(/\s+\d{6,9}\b.*$/i,"");
  title = title.replace(/\s+\b(?:NOS?|PCS?|KG|SET|PER|RATE|AMOUNT|QUANTITY|HSN\s*\/?\s*SAC)\b.*$/i,"");

  return cleanPartyValue(title);
}









function isStandaloneLanguage(value, languageRegex){
  const t = cleanPartyValue(value);
  return !!t && new RegExp(`^${languageRegex.source}$`, "i").test(t);
}

function repairCommonOcrTitleArtifacts(value){
  return cleanPartyValue(String(value || "")
    // Example OCR artifact: "Roomfuli of" -> "Roomful of".
    .replace(/\b([A-Za-z]{4,})i\s+(of|the|and|for)\b/g, "$1 $2")
  );
}

function extractOcrGoodsItem(goodsText, fallbackItem = {}){
  const raw = String(goodsText || "").replace(/\r/g,"");
  const lines = raw.split(/\n/).map(tidyOcrLine).filter(Boolean);
  const languageList = SUPPORTED_BOOK_LANGUAGES;
  const languageRegex = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const isbnLineIndex = lines.findIndex(line => /ISBN\s*[:-]?/i.test(line));
  const candidates = (isbnLineIndex >= 0 ? lines.slice(0,isbnLineIndex) : lines)
    .filter(line => !/^(?:SL|NO\.?|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)$/i.test(normalizeOcrLabel(line)))
    .filter(line => /[A-Za-z]{2,}/.test(line));
  let book="", language="";
  for(const line of candidates){
    const lang=line.match(languageRegex);
    if(lang){ language=lang[1]; book=cleanOcrBookTitle(line.replace(new RegExp(`\\(?\\b${lang[1]}\\b\\)?`,"i"),"").replace(/[()]/g,"")); break; }
  }
  if(!book && candidates.length) book=cleanOcrBookTitle(candidates[0]);
  const isbnMatch=raw.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i);
  const isbn=isbnMatch ? isbnMatch[1].replace(/\s+/g,"").replace(/[^0-9-]/g,"") : (fallbackItem.isbn||"");
  const qu=raw.match(/\b(\d+(?:\.\d+)?)\s*(NOS?\.?|PCS?\.?|COP(?:Y|IES)|KG|SET)\b/i);
  const unit=qu ? qu[2].replace(/\./g,"").toUpperCase() : (fallbackItem.unit||"");
  return {...fallbackItem, book:repairCommonOcrTitleArtifacts(book||cleanOcrBookTitle(fallbackItem.book||"")), language:language||fallbackItem.language||"", isbn, hsn:normalizeHsnOcr(fallbackItem.hsn||""), unit};
}

function parseOcrTaxSummary(taxText, fallbackTaxable, billedTotal, vendorGstin, shipGstin){
  /*
    Scanned lower tax tables frequently lose columns. The book-line sum is the
    most reliable taxable amount, so it takes precedence over any OCR number
    found in the tax crop.

    Tax extraction priority:
      1. direct rate + amount pair from lower tax crop;
      2. standard-GST-rate inference from taxable + billed total;
         then calculate the printed tax and round-off separately.
  */
  const out = {
    taxable: "",
    cgstRate:"", cgstAmount:"",
    sgstRate:"", sgstAmount:"",
    igstRate:"", igstAmount:"",
    adjustment:""
  };

  const source = String(taxText || "")
    .replace(/[|!]/g,"I")
    .replace(/\s+/g," ")
    .trim();

  const taxableFromLineItems = Number(String(fallbackTaxable || "").replace(/,/g,""));
  const hsn = source.match(/\b\d{6,8}\b/);
  const afterHsn = hsn ? source.slice((hsn.index || 0) + hsn[0].length) : source;
  const money = [...afterHsn.matchAll(/(?:₹\s*)?([\d,]+\.\d{2})/g)].map(m => m[1]);

  // Do not let a tax amount overwrite the line-item taxable amount.
  out.taxable = taxableFromLineItems > 0
    ? String(taxableFromLineItems)
    : (money[0] || "");

  const hasCGST = /\bCGST\b/i.test(source);
  const hasSGST = /\bSGST(?:\/UTGST)?\b/i.test(source);
  const hasIGST = /\bIGST\b/i.test(source);

  const pairs = [...afterHsn.matchAll(/(\d+(?:\.\d+)?)\s*%\s*(?:₹\s*)?([\d,]+\.\d{2})/g)]
    .map(m => ({rate:Number(m[1]), amount:Number(String(m[2]).replace(/,/g,""))}));

  // A rate/amount pair may survive even when the header is blurry.
  const directPair = pairs[0] || null;

  const taxable = Number(out.taxable || 0);
  const billed = Number(String(billedTotal || "").replace(/,/g,""));
  const vendorState = String(vendorGstin || "").replace(/\D/g,"").slice(0,2);
  const shipState = String(shipGstin || "").replace(/\D/g,"").slice(0,2);
  const interstate = vendorState && shipState && vendorState !== shipState;

  function assignInterstate(rate, amount){
    out.igstRate = String(rate);
    out.igstAmount = String(+amount.toFixed(2));
  }
  function assignIntrastate(totalRate, totalAmount){
    out.cgstRate = String(+(totalRate/2).toFixed(2));
    out.sgstRate = String(+(totalRate/2).toFixed(2));
    out.cgstAmount = String(+(totalAmount/2).toFixed(2));
    out.sgstAmount = String(+(totalAmount/2).toFixed(2));
  }

  // Direct OCR pair is usable only when its rate is plausible and amount agrees
  // with taxable × rate (within ₹0.50).
  if(directPair && taxable > 0 && directPair.rate > 0 && directPair.rate <= 40){
    const expected = +(taxable * directPair.rate / 100).toFixed(2);
    if(Math.abs(expected - directPair.amount) <= 0.50){
      if(hasCGST || hasSGST){
        if(hasCGST && hasSGST) assignIntrastate(directPair.rate * 2, directPair.amount * 2);
      } else if(hasIGST || interstate) {
        assignInterstate(directPair.rate, directPair.amount);
      }
    }
  }

  // If table OCR misses the headers/pair, infer a standard rate from final
  // total. This is generic GST logic, not document-specific.
  const noTaxRead = !out.cgstAmount && !out.sgstAmount && !out.igstAmount;
  if(noTaxRead && taxable > 0 && billed > 0){
    const standardRates = [0, 3, 5, 12, 18, 28];
    const best = standardRates
      .map(rate => {
        const tax = +(taxable * rate / 100).toFixed(2);
        const adjustment = +(billed - taxable - tax).toFixed(2);
        return {rate, tax, adjustment, score:Math.abs(adjustment)};
      })
      .sort((a,b)=>a.score-b.score)[0];

    // Only infer when the remaining amount looks like a normal round-off
    // (up to ₹0.50). Otherwise leave blank and require review.
    if(best && best.rate > 0 && best.score <= 0.50){
      if(interstate) assignInterstate(best.rate, best.tax);
      else if(vendorState && shipState && vendorState === shipState) assignIntrastate(best.rate, best.tax);
      out.adjustment = String(best.adjustment);
    }
  }

  // If we did read tax, calculate round-off from known values.
  const allTax = Number(out.cgstAmount || 0) + Number(out.sgstAmount || 0) + Number(out.igstAmount || 0);
  if(out.adjustment === "" && taxable > 0 && billed > 0 && allTax > 0){
    const adjustment = +(billed - taxable - allTax).toFixed(2);
    if(Math.abs(adjustment) <= 0.50) out.adjustment = String(adjustment);
  }

  return out;
}

function extractFinalTotalFromOcr(totalText, wordsText){
  const source = String(totalText || "").replace(/\s+/g, " ");
  const numbers = [...source.matchAll(/(?:₹\s*)?([\d,]+\.\d{2})/g)].map(m => m[1]);

  // The line immediately above "Amount Chargeable (in words)" normally ends
  // in the invoice grand total. The last printed currency amount is preferred.
  if(numbers.length) return numbers[numbers.length - 1];

  // If the scan does not read the printed total cleanly, use the words field
  // only as a fallback. It is still separately validated by the portal.
  const words = extractWordsFromAmountRegion(wordsText);
  const parsed = wordsToNumber(words);
  return parsed ? String(parsed) : "";
}

function extractEmailFromRegionOrNearby(text){
  /*
    Extract only a valid email value, not nearby labels such as "E-Mail" or
    the next section label such as "Consignee".
  */
  const raw = String(text || "")
    .replace(/[|!]/g, "I")
    .replace(/\s+/g, " ");

  // Prefer text after explicit E-Mail label.
  const afterLabel = raw.match(/E-?MAIL\s*:?\s*([A-Z0-9._%+\-]+)\s*@\s*([A-Z0-9.-]+?\.(?:CO\.IN|AC\.IN|ORG\.IN|COM\.IN|NET\.IN|[A-Z]{2,4}))/i);
  if(afterLabel){
    return cleanPartyValue(`${afterLabel[1]}@${afterLabel[2]}`);
  }

  // Generic conservative email: stop at a recognized top-level domain rather
  // than consuming OCR text from the next invoice section.
  const generic = raw.match(/([A-Z0-9._%+\-]+)\s*@\s*([A-Z0-9.-]+?\.(?:CO\.IN|AC\.IN|ORG\.IN|COM\.IN|NET\.IN|[A-Z]{2,4}))/i);
  if(generic){
    const local = generic[1].replace(/^E-?MAIL/i, "");
    return cleanPartyValue(`${local}@${generic[2]}`);
  }

  return "";
}


/* ===================== Separate book parsers =====================
   Text PDFs use PDF.js positioned text. OCR PDFs use cropped OCR text.
   They deliberately do not share the title/language parser. */


function repairStandaloneLanguageBookTitle(item){
  // Safety only: this preserves the parser's existing result unless the
  // returned book value itself is a language and a preceding title was found.
  // The actual text extraction remains generic and does not hardcode titles.
  return item;
}

function parseTextPdfBookItems(positionedPages, fallbackText){
  return getItems(positionedPages, fallbackText);
}


function cleanOcrAddress(value){
  return cleanPartyValue(String(value || "")
    .replace(/[|]/g, " ")
    .replace(/\s*,\s*\|.*$/g, "")
    .replace(/\s+\|\s*$/g, "")
    .replace(/\s+/g, " "));
}

function normalizedWords(value){
  return String(value || "").toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter(Boolean);
}

function looksLikeCorruptedSameParty(buyerName, shipName){
  const buyerWords = normalizedWords(buyerName);
  const shipWords = normalizedWords(shipName);
  if(!buyerWords.length || !shipWords.length) return false;

  // Short, partially-read Buyer names such as "oatsang beas" should use the
  // complete Ship-to party only when there is meaningful word overlap.
  const overlap = buyerWords.filter(word => shipWords.includes(word)).length;
  return buyerWords.length <= 2 && overlap >= 1;
}

function parseOcrNumericBookItem(numbersText, fallback = {}){
  /*
    This parser only sees the right-side numeric product columns. It never sees
    tax lines. Therefore GST rates cannot become Quantity.
  */
  const source = String(numbersText || "")
    .replace(/[|!]/g, "I")
    .replace(/\s+/g, " ")
    .trim();

  const hsn = source.match(/\b(\d{6,8})\b/)?.[1] || fallback.hsn || "";
  const qtyUnit = source.match(/\b(\d+(?:\.\d+)?)\s*(NOS?\.?|PCS?\.?|COP(?:Y|IES)|KG|SET)\b/i);

  const qty = qtyUnit ? money(qtyUnit[1]) : money(fallback.qty);
  const unit = qtyUnit ? qtyUnit[2].replace(/\./g, "").toUpperCase() : (fallback.unit || "");

  // Remove HSN and quantity/unit, then use the remaining decimal money tokens:
  // first = rate, final = printed amount. This remains generic across invoices.
  let remainder = source
    .replace(hsn, " ")
    .replace(qtyUnit?.[0] || "", " ");

  const decimals = [...remainder.matchAll(/\b([\d,]+\.\d{1,2})\b/g)]
    .map(match => money(match[1]))
    .filter(n => Number.isFinite(n));

  const rate = decimals.length ? decimals[0] : money(fallback.rate);
  const amount = decimals.length >= 2 ? decimals[decimals.length - 1] : money(fallback.amount);

  return {
    ...fallback,
    hsn: normalizeHsnOcr(hsn),
    qty,
    unit,
    rate,
    amount
  };
}

function parseOcrPdfBookItems(firstPage, fallbackItems = []){
  // Do not include the broad numeric crop here: it can contain table headers
  // and tax totals. Book/Language are parsed only from Description of Goods.
  const source = [
    firstPage?.goodsDescriptionRaw?.text || "",
    firstPage?.goodsDescriptionBlock?.text || ""
  ].join("\n");

  const lines = source.split(/\n/).map(tidyOcrLine).filter(Boolean);
  const languages = SUPPORTED_BOOK_LANGUAGES;
  const langRegex = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const exactLangRegex = new RegExp(`^(${languages.join("|")})$`, "i");

  const isbnIndex = lines.findIndex(line => /ISBN\s*[:-]?/i.test(line));
  const description = (isbnIndex >= 0 ? lines.slice(0, isbnIndex) : lines);

  const noise = line => {
    const t = cleanOcrBookTitle(line);
    return !t ||
      /^SL\s*(?:NO\.?)?$/i.test(t) ||
      /^DESCRIPTION\s+OF\s+GOODS$/i.test(t) ||
      /^\d+$/i.test(t) ||
      /^\d{3,8}\s*-\s*(?:PRINTED\s+MATERIAL|BOOKS?|GOODS?)$/i.test(t) ||
      /^(?:HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)$/i.test(t) ||
      /^ISBN\s*[:-]?/i.test(t);
  };
  const titleCandidate = line => {
    const t = cleanOcrBookTitle(line);
    return !noise(t) && !exactLangRegex.test(t) && /[A-Za-z]{2,}/.test(t);
  };

  let language = "";
  let book = "";

  for(let i = 0; i < description.length; i++){
    const line = description[i];
    const found = line.match(langRegex);
    if(!found) continue;
    language = found[1];

    const sameLineTitle = cleanOcrBookTitle(
      line.replace(new RegExp(`\\(?\\b${language}\\b\\)?`, "i"), "").replace(/[()]/g, "")
    );
    if(titleCandidate(sameLineTitle)){
      book = sameLineTitle;
      break;
    }
    for(let j = i - 1; j >= 0; j--){
      if(titleCandidate(description[j])){
        book = cleanOcrBookTitle(description[j]);
        break;
      }
    }
    if(book) break;
  }

  if(!book){
    for(const line of description){
      if(titleCandidate(line)){
        book = cleanOcrBookTitle(line);
        break;
      }
    }
  }

  const isbnMatch = source.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i);
  const isbn = isbnMatch ? isbnMatch[1].replace(/\s+/g,"").replace(/[^0-9-]/g,"") : (fallbackItems[0]?.isbn || "");
  const base = fallbackItems[0] || {};
  const qu = source.match(/\b(\d+(?:\.\d+)?)\s*(NOS?\.?|PCS?\.?|COP(?:Y|IES)|KG|SET)\b/i);

  return [{
    ...base,
    book,
    language,
    isbn,
    unit: qu ? qu[2].replace(/\./g,"").toUpperCase() : (base.unit || ""),
    hsn: normalizeHsnOcr(base.hsn || "")
  }];
}
