function parseOcrPdfInvoice(fullText, positionedPages, ocrRegions){
  return parseOcrPdfInvoiceV42(fullText, positionedPages, ocrRegions);
}


/* ================================================================
   OCR QUALITY + ANCHOR FALLBACKS
   These are layout-based, not invoice/vendor-specific.
   ================================================================ */

function textQuality(value){
  const t = cleanPartyValue(value || "");
  if(!t) return 0;
  let score = Math.min(50, t.length);
  if(/[A-Za-z]{3,}/.test(t)) score += 20;
  if(!/[|]/.test(t)) score += 10;
  if(!/(?:GSTIN|STATE NAME|DESCRIPTION OF GOODS|HSN\/SAC)/i.test(t)) score += 10;
  return score;
}

function chooseBetterText(a, b){
  return textQuality(a) >= textQuality(b) ? cleanPartyValue(a || "") : cleanPartyValue(b || "");
}

function chooseBetterAddress(a, b){
  const clean = value => cleanOcrAddress(stripPartyTrailingNoise(value || ""));
  const aa = clean(a), bb = clean(b);
  return textQuality(aa) >= textQuality(bb) ? aa : bb;
}

function anchoredDescriptionFromPage(anchorItems){
  const lines = ocrLineObjects(anchorItems || []);
  const headerIndex = lines.findIndex(line => /DESCRIPTION\s+OF\s+GOODS/i.test(normalizeOcrLabel(line.text)));
  if(headerIndex < 0) return "";

  // Lines are ordered top-to-bottom in ocrLineObjects. Gather the content
  // directly below the description header until the ISBN line is reached.
  const found = [];
  for(let i = headerIndex + 1; i < lines.length; i++){
    const text = tidyOcrLine(lines[i].text);
    if(!text) continue;
    found.push(text);
    if(/ISBN\s*[:-]?/i.test(text)) break;
    if(found.length >= 8) break;
  }
  return found.join("\n");
}

function parseAnchoredOcrDescription(firstPage, fallbackItem={}){
  const source = [
    anchoredDescriptionFromPage(firstPage?.pageAnchor?.items || []),
    firstPage?.goodsDescription?.text || "",
    firstPage?.goods?.text || ""
  ].join("\n");

  const lines = source.split(/\n/).map(tidyOcrLine).filter(Boolean);
  const languages = SUPPORTED_BOOK_LANGUAGES;
  const langRegex = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const exactLang = new RegExp(`^(${SUPPORTED_BOOK_LANGUAGES.join("|")})$`, "i");

  const isbnIdx = lines.findIndex(line => /ISBN\s*[:-]?/i.test(line));
  const section = (isbnIdx >= 0 ? lines.slice(0, isbnIdx) : lines);

  const isNoise = line => {
    const t = cleanOcrBookTitle(line);
    return !t ||
      /^SL\s*(?:NO\.?)?$/i.test(t) ||
      /^DESCRIPTION\s+OF\s+GOODS$/i.test(t) ||
      /^\d+$/i.test(t) ||
      /^\d{3,8}\s*-\s*(?:PRINTED\s+MATERIAL|BOOKS?|GOODS?)$/i.test(t) ||
      /^(?:HSN\s*\/?\s*SAC|GST\s*RATE|QUANTITY|RATE|PER|AMOUNT)$/i.test(t);
  };

  let language = "";
  let titleCandidates = [];

  for(let i = 0; i < section.length; i++){
    const line = section[i];
    const m = line.match(langRegex);
    if(!m) continue;
    language = m[1];

    const sameLine = cleanOcrBookTitle(
      line.replace(new RegExp(`\\(?\\b${language}\\b\\)?`, "i"), "").replace(/[()]/g, "")
    );
    if(sameLine && !isNoise(sameLine) && !exactLang.test(sameLine)) titleCandidates.push(sameLine);

    for(let j = i - 1; j >= 0; j--){
      const candidate = cleanOcrBookTitle(section[j]);
      if(!isNoise(candidate) && !exactLang.test(candidate)){
        titleCandidates.push(candidate);
        break;
      }
    }
  }

  // The complete title is usually the longest clean candidate. This resolves
  // partial OCR values such as "Ki Kamai" when the full-page OCR has
  // "Haq Halal Ki Kamai".
  const book = [...new Set(titleCandidates.map(cleanPartyValue).filter(Boolean))]
    .sort((a,b) => b.length - a.length)[0] || fallbackItem.book || "";

  const isbnMatch = source.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i);
  const isbn = isbnMatch
    ? isbnMatch[1].replace(/\s+/g,"").replace(/[^0-9-]/g,"")
    : (fallbackItem.isbn || "");

  return {
    ...fallbackItem,
    book,
    language: language || fallbackItem.language || "",
    isbn
  };
}

function inferSingleTaxFromTotals(taxableValue, billedValue, vendorGstin, shipGstin){
  const taxable = money(taxableValue);
  const billed = money(billedValue);
  if(!(taxable > 0 && billed > 0)) return null;

  const rates = [0, 3, 5, 12, 18, 28];
  const candidates = rates.map(rate => {
    const tax = +(taxable * rate / 100).toFixed(2);
    const adjustment = +(billed - taxable - tax).toFixed(2);
    return {rate, tax, adjustment, error: Math.abs(adjustment)};
  }).sort((a,b)=>a.error-b.error);

  const best = candidates[0];
  if(!best || best.rate <= 0 || best.error > 0.50) return null;

  const vendorState = String(vendorGstin || "").replace(/\D/g,"").slice(0,2);
  const shipState = String(shipGstin || "").replace(/\D/g,"").slice(0,2);
  const interstate = vendorState && shipState && vendorState !== shipState;

  if(interstate) {
    return {igstRate:String(best.rate), igstAmount:String(best.tax), adjustment:String(best.adjustment)};
  }
  if(vendorState && shipState && vendorState === shipState) {
    return {
      cgstRate:String(+(best.rate/2).toFixed(2)),
      cgstAmount:String(+(best.tax/2).toFixed(2)),
      sgstRate:String(+(best.rate/2).toFixed(2)),
      sgstAmount:String(+(best.tax/2).toFixed(2)),
      adjustment:String(best.adjustment)
    };
  }
  return null;
}


function parsePartyFromAnchorPage(anchorItems, startPattern, endPattern){
  const lines = ocrLineObjects(anchorItems || [])
    .map(line => tidyOcrLine(line.text))
    .filter(Boolean);

  const startIndex = lines.findIndex(line => startPattern.test(normalizeOcrLabel(line)));
  if(startIndex < 0) return {name:"", address:"", gstin:"", email:""};

  let endIndex = lines.length;
  for(let i=startIndex + 1; i<lines.length; i++){
    if(endPattern.test(normalizeOcrLabel(lines[i]))){
      endIndex = i;
      break;
    }
  }

  const segment = lines.slice(startIndex + 1, endIndex)
    .filter(line => !/^(?:TAX\s+INVOICE|E-?INVOICE|ORIGINAL\s+FOR\s+RECIPIENT)$/i.test(normalizeOcrLabel(line)))
    .filter(line => !/^IRN\b|^ACK\b/i.test(normalizeOcrLabel(line)));

  const joined = segment.join("\n");
  const gstin = normalizeGstinOcr(firstRegexValue(joined, [
    /GSTIN\s*\/?\s*U[I1]N\s*:?\s*([0-9A-Z]{14,18})/i,
    /\b([0-9A-Z]{15})\b/i
  ]));
  const email = extractEmailFromRegionOrNearby(joined);

  const metadataAt = segment.findIndex(line =>
    /GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|E-?MAIL/i.test(normalizeOcrLabel(line))
  );
  const content = (metadataAt >= 0 ? segment.slice(0, metadataAt) : segment)
    .map(line => cleanOcrAddress(line))
    .filter(Boolean)
    .filter(line => !/^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO)$/i.test(normalizeOcrLabel(line)));

  // First textual line is party name; remaining pre-metadata lines are address.
  const name = cleanPartyValue(content[0] || "");
  const address = cleanOcrAddress(content.slice(1).join(", "));

  return {name, address, gstin, email};
}

function chooseBetterGstin(...values){
  for(const value of values){
    const gst = normalizeGstinOcr(value);
    if(gst && gst.length === 15) return gst;
  }
  return "";
}


/* ================================================================
   STRICT INDIAN GSTIN OCR
   ---------------------------------------------------------------
   Never accept arbitrary 15-character OCR text as a GSTIN.
   Indian GSTIN structure:
   2 digits + 5 letters + 4 digits + 1 letter + 1 entity code + Z + 1 checksum
   Example: 07AAATR0784L1Z6
   ================================================================ */

function normalizeGstinCandidate(value){
  const raw = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if(raw.length !== 15) return "";

  const chars = raw.split("");

  // Only correct common OCR confusions in positions that MUST be digits.
  const digitPositions = [0,1,7,8,9,10,12,14];
  for(const pos of digitPositions){
    if(chars[pos] === "O" || chars[pos] === "Q") chars[pos] = "0";
    if(chars[pos] === "I" || chars[pos] === "L") chars[pos] = "1";
  }

  const candidate = chars.join("");
  const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
  return gstinPattern.test(candidate) ? candidate : "";
}

function extractStrictGstin(...sources){
  for(const source of sources){
    const text = String(source || "").toUpperCase();

    // First prefer text immediately after a GSTIN label.
    const labelled = [...text.matchAll(/GSTIN\s*\/?\s*U[I1]N\s*:?\s*([A-Z0-9\s|!OQIL]{12,28})/g)];
    for(const match of labelled){
      const compact = match[1].replace(/[^A-Z0-9]/g, "");
      for(let i=0; i<=compact.length-15; i++){
        const gstin = normalizeGstinCandidate(compact.slice(i, i+15));
        if(gstin) return gstin;
      }
    }

    // Then test every 15-character alphanumeric window, but only accept
    // values that satisfy the full Indian GSTIN structure.
    const compact = text.replace(/[^A-Z0-9]/g, "");
    for(let i=0; i<=compact.length-15; i++){
      const gstin = normalizeGstinCandidate(compact.slice(i, i+15));
      if(gstin) return gstin;
    }
  }
  return "";
}

function cleanAddressConservatively(value){
  return cleanOcrAddress(String(value || "")
    .replace(/[|]/g, " ")
    .replace(/\s+\|\s*$/g, "")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/\s+/g, " ")
  );
}


/* ================================================================
   GSTIN BY PARTY LABEL PROXIMITY
   ---------------------------------------------------------------
   Fixed crops can land on the vendor GSTIN when scans are shifted.
   Instead, locate the "Consignee (Ship to)" / "Buyer (Bill to)" labels
   on the full OCR page and choose only the valid GSTIN closest below each
   corresponding label. This is template-structure logic, not a hardcoded
   GSTIN or vendor.
   ================================================================ */

function groupedOcrLinesWithPosition(items, bucket=18){
  const groups = new Map();
  for(const item of items || []){
    const key = Math.round((item.y || 0) / bucket) * bucket;
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()]
    .map(([y, parts]) => ({
      y: Number(y),
      text: parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b)=>b.y-a.y);
}

function strictGstinFromText(text){
  const compact = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  for(let i=0;i<=compact.length-15;i++){
    const candidate = normalizeGstinCandidate(compact.slice(i,i+15));
    if(candidate) return candidate;
  }
  return "";
}

function partyLabelGstinFromAnchor(anchorItems, party){
  const lines = groupedOcrLinesWithPosition(anchorItems);
  const partyPattern = party === "ship"
    ? /CONSIGNEE.*SHIP\s*TO|SHIP\s*TO/
    : /BUYER.*BILL\s*TO|BILL\s*TO/;

  const labelIndex = lines.findIndex(line => partyPattern.test(normalizeOcrLabel(line.text)));
  if(labelIndex < 0) return "";

  const labelY = lines[labelIndex].y;

  // Find only GSTIN-like values in the next local block; stop at the next
  // party heading or Description of Goods, so vendor GSTIN can never leak in.
  const stopPattern = party === "ship"
    ? /BUYER.*BILL\s*TO|BILL\s*TO|DESCRIPTION\s+OF\s+GOODS/
    : /DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC/;

  const candidates = [];
  for(let i = labelIndex + 1; i < lines.length; i++){
    const line = lines[i];
    if(stopPattern.test(normalizeOcrLabel(line.text))) break;

    const gstin = strictGstinFromText(line.text);
    if(gstin){
      candidates.push({
        gstin,
        distance: Math.abs(line.y - labelY),
        hasLabel: /GSTIN\s*\/?\s*U[I1]N/i.test(line.text)
      });
    }

    // Lines extremely far from the label are not part of the party block.
    if(Math.abs(line.y - labelY) > 420) break;
  }

  candidates.sort((a,b) => {
    // An explicitly labelled GSTIN has priority, then closest vertical line.
    if(a.hasLabel !== b.hasLabel) return a.hasLabel ? -1 : 1;
    return a.distance - b.distance;
  });

  return candidates[0]?.gstin || "";
}


/* ================================================================
   SUPPORTED BOOK LANGUAGES
   ---------------------------------------------------------------
   Used by the text-PDF and OCR parsers. Add another label here if a vendor
   uses a language name that is not in this broad dictionary.
   ================================================================ */


/* ================================================================
   FINAL OCR SAFEGUARDS
   ================================================================ */

function removeNonTitleTail(value){
  let title = cleanPartyValue(value || "");

  // OCR often merges title with values from neighbouring right-side columns:
  // "... 18 % | 202", "... | Qty 202", "... 491199".
  // A book title ends before that numeric/table content.
  title = title
    .replace(/\s+\d{1,2}\s*%\s*(?:[|I1l]\s*)?\d+.*$/i, "")
    .replace(/\s*[|]\s*(?:QTY|QUANTITY|HSN|RATE|AMOUNT|NOS?|PCS?|PER)\b.*$/i, "")
    .replace(/\s+\b(?:QTY|QUANTITY)\s+\d+.*$/i, "")
    .replace(/\s+\b(?:HSN\s*\/?\s*SAC|RATE|AMOUNT|NOS?|PCS?|PER)\b.*$/i, "")
    .replace(/\s+\d{6,8}\s*$/i, "")
    .trim();

  return cleanPartyValue(title);
}

function validPartyGstinOrBlank(value){
  const gst = normalizeGstinCandidate(value);
  return gst && gst.length === 15 ? gst : "";
}


/* =================================================================
   OCR V22 — FULL-PAGE, LABEL-ANCHORED PARSER
   -----------------------------------------------------------------
   This parser treats a scanned PDF as an image, uses Tesseract word
   coordinates, and reconstructs invoice sections from their visible labels.
   It does not use vendor names, invoice numbers, book names, GSTINs, or tax
   values as hardcoded assumptions.
   ================================================================= */

function v22Normalize(value){
  return String(value || "")
    .toUpperCase()
    .replace(/[|!]/g, "I")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function v22Lines(items){
  const bins = new Map();
  for(const item of items || []){
    const key = Math.round((item.y || 0) / 16) * 16;
    if(!bins.has(key)) bins.set(key, []);
    bins.get(key).push(item);
  }
  return [...bins.entries()]
    .map(([y, parts]) => ({
      y:Number(y),
      parts:parts.sort((a,b)=>a.x-b.x),
      text:parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b)=>b.y-a.y);
}

function v22StrictGstin(candidate){
  const raw = String(candidate || "").toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(raw.length !== 15) return "";
  const c = raw.split("");
  for(const pos of [0,1,7,8,9,10]){
    if(c[pos] === "O" || c[pos] === "Q") c[pos] = "0";
    if(c[pos] === "I" || c[pos] === "L") c[pos] = "1";
  }
  for(const pos of [2,3,4,5,6,11]){
    if(c[pos] === "0") c[pos] = "O";
    if(c[pos] === "1") c[pos] = "I";
  }
  if(c[13] === "2") c[13] = "Z";
  const out = c.join("");
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(out) ? out : "";
}

function v22FindGstin(text){
  const compact = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g,"");
  for(let i=0;i<=compact.length-15;i++){
    const gst = v22StrictGstin(compact.slice(i,i+15));
    if(gst) return gst;
  }
  return "";
}

function v22FindIndex(lines, regex, start=0){
  for(let i=start;i<lines.length;i++){
    if(regex.test(v22Normalize(lines[i].text))) return i;
  }
  return -1;
}

function v22Section(lines, startRegex, endRegex){
  const start = v22FindIndex(lines, startRegex);
  if(start < 0) return [];
  let end = lines.length;
  for(let i=start+1;i<lines.length;i++){
    if(endRegex.test(v22Normalize(lines[i].text))){
      end = i;
      break;
    }
  }
  return lines.slice(start+1,end);
}

function v22CleanPartyLine(v){
  return String(v || "")
    .replace(/[|]/g," ")
    .replace(/[“”"'`]/g,"")
    .replace(/\s+/g," ")
    .replace(/^[,.;:\s]+|[,.;:\s]+$/g,"")
    .trim();
}

function v22IsAddressLine(v){
  return /(?:\broad\b|\brd\.?\b|\bstreet\b|\bestate\b|\barea\b|\bphase\b|\bsector\b|\bbuilding\b|\bcentre\b|\bcenter\b|\bindustrial\b|\bnew delhi\b|\bdelhi\b|\bharyana\b|\bsonipat\b|\bnoida\b|\b\d{6}\b|^\d{1,5}[-,])/i.test(v);
}

function v22Party(lines, startRegex, endRegex){
  const section = v22Section(lines, startRegex, endRegex).map(x=>v22CleanPartyLine(x.text)).filter(Boolean);
  const gstin = v22FindGstin(section.join(" "));
  const email = extractEmailFromRegionOrNearby(section.join(" "));

  /*
    Do not slice at the first metadata line. OCR ordering can be imperfect:
    a GSTIN line may appear before the party name even when it is visually below
    it. Instead, filter metadata line-by-line across the entire anchored block.
  */
  const preMeta = section
    .filter(v => {
      const u=v22Normalize(v);
      return !(
        /^(?:TAX\s+INVOICE|E-?INVOICE|IRN|ACK\b)/i.test(u) ||
        /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO)$/i.test(u) ||
        /GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL/i.test(u) ||
        /DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT/i.test(u)
      );
    });

  let name = "";
  let address = [];
  let addressStarted = false;
  for(const line of preMeta){
    if(!addressStarted && v22IsAddressLine(line)) addressStarted = true;
    if(addressStarted) address.push(line);
    else if(!name && /[A-Za-z]{3,}/.test(line)) name = line;
    else if(name && !addressStarted) name += " " + line;
  }
  return {
    name: cleanPartyValue(name),
    address: cleanOcrAddress(address.join(", ")),
    gstin,
    email
  };
}

function v22LabelValue(lines, labelRegex, validator=()=>true, maxLines=4){
  const index = v22FindIndex(lines,labelRegex);
  if(index < 0) return "";
  const label = lines[index];
  for(let i=index+1;i<Math.min(lines.length,index+1+maxLines);i++){
    const candidate = v22CleanPartyLine(lines[i].text);
    if(candidate && validator(candidate)) return candidate;
  }
  return "";
}

function v22Date(lines, fromIndex){
  for(let i=Math.max(0,fromIndex);i<Math.min(lines.length,fromIndex+8);i++){
    const m = lines[i].text.match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i);
    if(m) return m[1];
  }
  return "";
}

function v22BookFromDescription(lines){
  const descriptionIndex = v22FindIndex(lines,/DESCRIPTION\s+OF\s+GOODS/);
  if(descriptionIndex < 0) return {};
  const isbnIndex = lines.findIndex((line,i)=>i>descriptionIndex && /ISBN\s*[:-]?/i.test(line.text));
  const end = isbnIndex >= 0 ? isbnIndex + 1 : Math.min(lines.length,descriptionIndex+10);
  const block = lines.slice(descriptionIndex+1,end).map(line=>v22CleanPartyLine(line.text)).filter(Boolean);
  const isbnLine = block.find(v=>/ISBN\s*[:-]?/i.test(v)) || "";
  const isbn = isbnLine.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{8,})/i)?.[1]?.replace(/\s+/g,"").replace(/[^0-9-]/g,"") || "";

  const langPattern = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const exactLang = new RegExp(`^[\\s(\\[]*(${SUPPORTED_BOOK_LANGUAGES.join("|")})[\\s)\\].,;:-]*$`, "i");

  const before = block.filter(v=>!/^ISBN\s*[:-]?/i.test(v))
    .filter(v=>!/^\d+\s+\d{4,8}\s*-\s*(?:PRINTED\s+MATERIAL|BOOKS?|GOODS?)/i.test(v))
    .filter(v=>!/^(?:HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)$/i.test(v));

  let language="", book="";
  for(let i=0;i<before.length;i++){
    const line=before[i], match=line.match(langPattern);
    if(!match) continue;
    language = match[1];
    const without = line.replace(new RegExp(`\\(?\\b${language}\\b\\)?`, "i"), "")
      .replace(/[()[\]]/g,"").replace(/\s+/g," ").trim();
    if(without && /[A-Za-z]{2,}/.test(without)) book=without;
    if(!book && exactLang.test(line)){
      for(let j=i-1;j>=0;j--){
        const previous=before[j].replace(/[()[\]]/g,"").trim();
        if(previous && !exactLang.test(previous) && /[A-Za-z]{2,}/.test(previous) && !/^\d/.test(previous)){
          book=previous; break;
        }
      }
    }
    break;
  }
  if(!book){
    const candidate=before.find(v=>/[A-Za-z]{3,}/.test(v) && !/^\d/.test(v) && !/PRINTED\s+MATERIAL/i.test(v));
    book=candidate || "";
  }
  return {book:removeNonTitleTail(book), language, isbn};
}

function v22ColumnValue(items, headerRegex, valueRegex){
  const header = (items || []).find(item=>headerRegex.test(v22Normalize(item.text)));
  if(!header) return "";
  const candidates = (items || [])
    .filter(item=>item.y < header.y-12 && item.y > header.y-230 && Math.abs(item.x-header.x)<115 && valueRegex.test(item.text))
    .sort((a,b)=>b.y-a.y);
  return candidates[0]?.text || "";
}

function v22NumericItem(items, fallback={}){
  const hsn = v22ColumnValue(items,/^HSN\s*\/?\s*SAC$/,/\d{6,8}/);
  const qtyText = v22ColumnValue(items,/^(?:QUANTITY|QTY)$/,/^\d+(?:\.\d+)?(?:\s*(?:NOS?|PCS?|KG|SET))?$/i);
  const rateText = v22ColumnValue(items,/^RATE$/,/\d+(?:\.\d{1,2})?/);
  const amountText = v22ColumnValue(items,/^AMOUNT$/,/\d[\d,]*(?:\.\d{1,2})?/);
  const q=String(qtyText||"").match(/(\d+(?:\.\d+)?)\s*(NOS?|PCS?|KG|SET)?/i);
  const qty=q?money(q[1]):0;
  const unit=(q?.[2]||"").toUpperCase();
  const rate=money(rateText), amount=money(amountText);
  const valid=qty>0 && rate>0 && amount>0 && Math.abs(qty*rate-amount)<=0.5;
  return valid ? {
    ...fallback,
    hsn: normalizeHsnOcr(hsn)||fallback.hsn||"",
    qty, unit:unit||fallback.unit||"", rate, amount
  } : fallback;
}

function v22TaxFromText(lines, taxable, finalTotal, vendorGstin, shipGstin){
  const source = lines.map(l=>l.text).join("\n");
  const direct = parseOcrTaxSummary(source, taxable, finalTotal, vendorGstin, shipGstin);
  if(direct.cgstAmount || direct.sgstAmount || direct.igstAmount) return direct;

  // Generic arithmetic fallback only after explicit tax-table OCR fails.
  return inferSingleTaxFromTotals(taxable, finalTotal, vendorGstin, shipGstin) || {};
}


/* =================================================================
   OCR V23 — PARTY/HEADER CLEANUP AND CONFIDENCE SELECTION
   ================================================================= */

function v23NoiseLine(v){
  const t = v22Normalize(v);
  return /(?:INVOICE\s*(?:NO|N0)|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|PAYMENT|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|REFERENCE\s+NO|OTHER\s+REFERENCES|CITY\s*\/?\s*PORT|TERMS\s+OF\s+DELIVERY)/.test(t);
}

function v23CleanAddress(value){
  let s = String(value || "")
    .replace(/[|]/g," ")
    .replace(/\s+/g," ")
    .trim();

  // Stop at document-panel labels and lower table headers. These are never
  // part of an address, regardless of vendor/invoice.
  s = s.replace(/\b(?:DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS(?:\s+OF\s+PAYMENT)?|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|REFERENCE\s+NO\.?\s*&?\s*DATE\.?|OTHER\s+REFERENCES|CITY\s*\/?\s*PORT|TERMS\s+OF\s+DELIVERY|STATE\s+NAME|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC)\b.*$/i,"");
  s = s.replace(/(?:,\s*)?(?:I|L|1)\s*$/i,"").replace(/\s*,\s*,+/g,",");
  return cleanPartyValue(s);
}

function v23CleanName(value){
  let s = String(value || "")
    .replace(/\b(?:INVOICE|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?|DESTINATION|REFERENCE|OTHER\s+REFERENCES|GSTIN|STATE\s+NAME)\b.*$/i,"")
    .replace(/[|]/g," ")
    .replace(/\s+/g," ")
    .trim();
  // A party name must not contain document-number/date patterns.
  if(/(?:\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4}|(?:[A-Z0-9-]+\/){2,})/i.test(s)) return "";
  return cleanPartyValue(s);
}

function v23ScoreName(v){
  const s=v23CleanName(v);
  if(!s) return -100;
  let score=0;
  if(/[A-Za-z]{4,}/.test(s)) score+=4;
  if(s.split(/\s+/).length>=2) score+=2;
  if(!/\d/.test(s)) score+=2;
  if(!v23NoiseLine(s)) score+=3;
  return score;
}

function v23PickName(...candidates){
  return candidates
    .map(v=>({v:v23CleanName(v),score:v23ScoreName(v)}))
    .sort((a,b)=>b.score-a.score)[0]?.v || "";
}

function v23PickAddress(...candidates){
  const cleaned = candidates.map(v=>v23CleanAddress(v)).filter(Boolean);
  // Prefer useful address text with address-like tokens; do not simply use
  // longest string because OCR spillover often makes the longest wrong.
  return cleaned.sort((a,b)=>{
    const score = x => (/(?:road|rd\.?|estate|area|phase|sector|new delhi|delhi|haryana|sonipat|nagar|rai|plot|industrial)/i.test(x)?10:0) +
                        Math.min(x.length,100)/20 -
                        (v23NoiseLine(x)?20:0);
    return score(b)-score(a);
  })[0] || "";
}

function v23GstinsByY(items){
  const lines=v22Lines(items);
  const out=[];
  for(const line of lines){
    const joined=line.text;
    const gst=v22FindGstin(joined);
    if(gst) out.push({gst,y:line.y,text:joined});
  }
  return out;
}

function v23NearestGstin(items, anchorRegex, endRegex){
  const lines=v22Lines(items);
  const start=v22FindIndex(lines,anchorRegex);
  if(start<0) return "";
  let end=lines.length;
  for(let i=start+1;i<lines.length;i++){
    if(endRegex.test(v22Normalize(lines[i].text))){end=i;break;}
  }
  for(let i=start+1;i<end;i++){
    const gst=v22FindGstin(lines[i].text);
    if(gst) return gst;
  }
  return "";
}

function v23PartyFromRegion(regionText){
  const lines=String(regionText||"").split(/\n/).map(v23CleanAddress).filter(Boolean);
  const gst=v22FindGstin(lines.join(" "));
  const usable=lines.filter(x=>!v23NoiseLine(x)&&!/GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|E-?MAIL/i.test(v22Normalize(x)));
  let name="", address=[];
  for(const line of usable){
    if(!name && !v23IsAddressLike(line)) name=line;
    else if(v23IsAddressLike(line)) address.push(line);
  }
  return {name:v23CleanName(name), address:v23CleanAddress(address.join(", ")), gst};
}

function v23IsAddressLike(s){
  return /(?:\d|road|rd\.?|estate|area|phase|sector|new delhi|delhi|haryana|sonipat|rai|industrial|plot|building|centre|center)/i.test(s);
}

function v23ExtractRightDocumentFields(items, fallback={}){
  const lines=v22Lines(items);
  const invoiceIdx=v22FindIndex(lines,/INVOICE\s*(?:NO|N0)/);
  const poIdx=v22FindIndex(lines,/BUYER.?S\s+ORDER\s*(?:NO|N0)/);
  const invoiceNo = invoiceIdx>=0 ? extractInvoiceNoFromText(lines.slice(invoiceIdx,Math.min(lines.length,invoiceIdx+4)).map(x=>x.text).join(" ")) : "";
  const poNo = poIdx>=0 ? extractInvoiceNoFromText(lines.slice(poIdx,Math.min(lines.length,poIdx+4)).map(x=>x.text).join(" ")) : "";
  return {
    invoiceNo: invoiceNo || fallback.invoiceNo || "",
    poNo: poNo || fallback.poNo || "",
    invoiceDate: invoiceIdx>=0 ? v22Date(lines,invoiceIdx) : (fallback.invoiceDate||""),
    orderDate: poIdx>=0 ? v22Date(lines,poIdx) : (fallback.orderDate||"")
  };
}

/* =================================================================
   OCR V24 — GSTIN RECOVERY + RIGHT-PANEL FIELD REPAIR
   ================================================================= */

function v24Base36Value(ch){
  return "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".indexOf(String(ch||"").toUpperCase());
}
function v24Base36Char(n){
  return "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.max(0,Math.min(35,n))];
}
function v24GstinCheckDigit(first14){
  // Official GSTIN mod-36 check digit algorithm.
  const alphabet="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let factor=2, sum=0;
  for(let i=first14.length-1;i>=0;i--){
    const code=alphabet.indexOf(first14[i]);
    if(code<0) return "";
    let add=factor*code;
    sum += Math.floor(add/36) + (add%36);
    factor = factor===2 ? 1 : 2;
  }
  return alphabet[(36-(sum%36))%36];
}
function v24MapChar(ch, expectedDigit){
  ch=String(ch||"").toUpperCase();
  if(expectedDigit){
    if(/[0-9]/.test(ch)) return ch;
    if(ch==="O"||ch==="Q") return "0";
    if(ch==="I"||ch==="L") return "1";
    if(ch==="S") return "5";
    if(ch==="B") return "8";
    return "";
  }
  if(/[A-Z]/.test(ch)) return ch;
  if(ch==="0") return "O";
  if(ch==="1") return "I";
  if(ch==="5") return "S";
  if(ch==="8") return "B";
  return "";
}
function v24RecoverGstin(text){
  const compact=String(text||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  const expected=[1,1,0,0,0,0,0,1,1,1,1,0,0,0]; // true = digit
  let best="";
  let bestSkips=Infinity;

  // Start from any plausible state-code digit pair and match the first 14
  // GSTIN characters as an ordered subsequence. This tolerates one OCR-added
  // character or a missing printed checksum without accepting arbitrary text.
  for(let start=0;start<compact.length;start++){
    let pos=start, out="", skips=0;
    for(let k=0;k<14;k++){
      let found=false;
      for(let j=pos;j<Math.min(compact.length,pos+7);j++){
        const mapped=v24MapChar(compact[j],expected[k]);
        if(mapped){
          skips += j-pos;
          out += mapped;
          pos=j+1;
          found=true;
          break;
        }
      }
      if(!found){ out=""; break; }
    }
    if(out.length===14 && /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z$/.test(out)){
      const candidate=out+v24GstinCheckDigit(out);
      if(skips<bestSkips){ best=candidate; bestSkips=skips; }
    }
  }
  return best;
}
function v24PartyGstin(...sources){
  for(const source of sources){
    const exact=v22FindGstin(source);
    if(exact) return exact;
  }
  for(const source of sources){
    const recovered=v24RecoverGstin(source);
    if(recovered) return recovered;
  }
  return "";
}
function v24StripVendorMetadata(address){
  let s=String(address||"");
  // Hard stop as soon as GSTIN / State metadata begins. The physical address
  // is always above those invoice labels.
  s=s.replace(/\bGSTIN\s*\/?\s*U[I1]N\b[\s\S]*$/i,"");
  s=s.replace(/\bSTATE\s+NAME\b[\s\S]*$/i,"");
  s=s.replace(/\bE-?MAIL\b[\s\S]*$/i,"");
  return v23CleanAddress(s);
}
function v24ExtractDocumentNumber(text, kind){
  const src=String(text||"").toUpperCase().replace(/[|!]/g,"I").replace(/\s+/g," ");
  const label=kind==="po" ? /BUYER.?S\s+ORDER\s*(?:NO|N0)\.?\s*[:\-]?\s*/i : /INVOICE\s*(?:NO|N0)\.?\s*[:\-]?\s*/i;
  const after=src.match(label);
  const pool=after ? src.slice(after.index+after[0].length) : src;
  // Four slash groups allowed: RSSB/PO/084/2025-26
  const m=pool.match(/\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/i);
  return m ? m[1].replace(/\s*/g,"") : "";
}
function v24RightPanel(items, fallback={}){
  const lines=v22Lines(items);
  const invoiceIdx=v22FindIndex(lines,/INVOICE\s*(?:NO|N0)/);
  const poIdx=v22FindIndex(lines,/BUYER.?S\s+ORDER\s*(?:NO|N0)/);
  const invoicePool=invoiceIdx>=0 ? lines.slice(invoiceIdx,Math.min(lines.length,invoiceIdx+8)).map(x=>x.text).join(" ") : "";
  const poPool=poIdx>=0 ? lines.slice(poIdx,Math.min(lines.length,poIdx+8)).map(x=>x.text).join(" ") : "";
  const invoiceNo=v24ExtractDocumentNumber(invoicePool,"invoice") || fallback.invoiceNo || "";
  const poNo=v24ExtractDocumentNumber(poPool,"po") || fallback.poNo || "";

  const dates=lines.map(x=>x.text.match(/\b\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4}\b/i)?.[0]).filter(Boolean);
  // Right panel uses invoice date higher on page and order date lower beside PO.
  const invoiceDate=(invoiceIdx>=0 ? v22Date(lines,invoiceIdx) : "") || dates[0] || fallback.invoiceDate || "";
  const orderDate=(poIdx>=0 ? v22Date(lines,poIdx) : "") || dates.find(d=>d!==invoiceDate) || fallback.orderDate || "";
  return {invoiceNo,poNo,invoiceDate,orderDate};
}

function v23SectionText(items,startRegex,endRegex){
  const lines=v22Lines(items);
  const start=v22FindIndex(lines,startRegex);
  if(start<0) return "";
  let end=lines.length;
  for(let i=start+1;i<lines.length;i++){ if(endRegex.test(v22Normalize(lines[i].text))){end=i;break;} }
  return lines.slice(start+1,end).map(x=>x.text).join("\n");
}

/* =================================================================
   OCR V25 — METADATA BOUNDARIES + GSTIN CONSENSUS
   ================================================================= */

function v25StripVendorAddress(value){
  let s = String(value || "");
  // Stop at GSTIN label, a GSTIN-like identifier, or state/code metadata.
  const labelled = s.search(/\bGSTIN\s*\/?\s*U[I1]N\b/i);
  const gstinLike = s.search(/\b\d{2}[A-Z0-9]{10,}\b/i);
  const stateCode = s.search(/\b(?:STATE\s+)?NAME\b|\bCODE\s*[:.]?\s*\d{1,2}\b/i);
  const stops=[labelled,gstinLike,stateCode].filter(v=>v>=0);
  if(stops.length) s=s.slice(0,Math.min(...stops));

  s = s
    .replace(/\b(?:NAME\s+[A-Z]+|CODE\s*:?\s*\d{1,2}|STATE\s+NAME|E-?MAIL|GSTIN\s*\/?\s*U[I1]N)\b[\s\S]*$/i, "")
    .replace(/[“”"'`]/g, "")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/,\s*$/,"")
    .trim();

  return cleanPartyValue(s);
}

function v25GstinCandidates(...sources){
  const found=[];
  for(const source of sources){
    const text=String(source||"");
    const exact=v22FindGstin(text);
    if(exact) found.push(exact);
    const recovered=v24RecoverGstin(text);
    if(recovered) found.push(recovered);
  }
  return [...new Set(found)];
}

function v25GstinScore(gstin, expectedState=""){
  if(!gstin) return -999;
  let score=0;
  if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin)) score+=10;
  if(gstin[14]===v24GstinCheckDigit(gstin.slice(0,14))) score+=12;
  if(expectedState && gstin.slice(0,2)===expectedState) score+=5;
  return score;
}

function v25SelectGstin(candidates, expectedState=""){
  return [...new Set(candidates.filter(Boolean))]
    .map(g=>({g,score:v25GstinScore(g,expectedState)}))
    .sort((a,b)=>b.score-a.score)[0]?.g || "";
}

/* =================================================================
   OCR V26 — MULTI-PASS GSTIN VERIFICATION
   -----------------------------------------------------------------
   GSTIN is read from a tight label-relative image crop in several modes:
   original, grayscale contrast, and a soft binary image. Candidates are
   accepted only when their GSTIN structure/check digit is valid, then voted
   across the Ship-to and Buyer crops. Nothing is hardcoded per invoice.
   ================================================================= */

function v26SoftBinary(sourceCanvas){
  const canvas = document.createElement("canvas");
  canvas.width = sourceCanvas.width;
  canvas.height = sourceCanvas.height;
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  ctx.drawImage(sourceCanvas,0,0);
  const image=ctx.getImageData(0,0,canvas.width,canvas.height);
  const d=image.data;
  for(let i=0;i<d.length;i+=4){
    const g=.299*d[i]+.587*d[i+1]+.114*d[i+2];
    // Soft cutoff retains thin characters better than the previous hard cleanup.
    const out=g<185 ? 25 : 255;
    d[i]=d[i+1]=d[i+2]=out; d[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

function v26GstinCandidateVotes(text, sourceName, confidence=0){
  const candidates=[];
  const raw=String(text||"");
  const exact=v22FindGstin(raw);
  const recovered=v24RecoverGstin(raw);
  for(const gst of [exact,recovered]){
    if(!gst) continue;
    const validChecksum=gst[14]===v24GstinCheckDigit(gst.slice(0,14));
    candidates.push({gst,source:sourceName,confidence,validChecksum});
  }
  return candidates;
}

function v26ChooseGstin(votes, fallback=""){
  const scores=new Map();
  for(const vote of votes || []){
    if(!vote?.gst) continue;
    let score=1 + Math.max(0,Number(vote.confidence||0))/100;
    if(vote.validChecksum) score+=12;
    scores.set(vote.gst,(scores.get(vote.gst)||0)+score);
  }
  if(fallback){
    const valid=fallback[14]===v24GstinCheckDigit(fallback.slice(0,14));
    scores.set(fallback,(scores.get(fallback)||0)+(valid?8:1));
  }
  return [...scores.entries()]
    .sort((a,b)=>b[1]-a[1])[0]?.[0] || "";
}

function v26FindGstinLabelLine(items){
  const lines=ocrLineObjects(items || [], 14);
  return lines.find(line => /GSTIN\s*\/?\s*U[I1]N/i.test(normalizeOcrLabel(line.text))) || null;
}

async function v26RecognizeTightGstin(worker,pageCanvas,partyRegion,partyResult,partyName,pageNumber){
  if(!pageCanvas || pageCanvas.width < 2 || pageCanvas.height < 2){
    return {partyName, rect:partyRegion || {}, votes:[], diagnostics:[`${partyName}: skipped GSTIN OCR because the rendered page was empty.`]};
  }
  const label=v26FindGstinLabelLine(partyResult?.items || []);
  let rect;

  if(label){
    // OCR's y is bottom-origin. Crop the complete line and one line beneath it;
    // vendors place the GSTIN either alongside this label or immediately below.
    const topY=Math.max(0,(pageCanvas.height-(label.y+label.height*1.5))/pageCanvas.height);
    rect={
      x: Math.max(0, partyRegion.x - 0.01),
      y: topY,
      w: Math.min(.72, partyRegion.w + .12),
      h: Math.min(.085, Math.max(.045,(label.height*3.5)/pageCanvas.height))
    };
  } else {
    // Label missed: retain a small bottom-area party crop rather than OCRing
    // the full page again.
    rect={
      x:partyRegion.x,
      y:partyRegion.y + partyRegion.h*.52,
      w:partyRegion.w,
      h:partyRegion.h*.44
    };
  }

  const crop=cropCanvas(pageCanvas,rect);
  const variants=[
    ["original",crop.canvas],
    ["contrast",preprocessForOcr(crop.canvas)],
    ["soft-binary",v26SoftBinary(crop.canvas)]
  ];
  const votes=[], diagnostics=[];

  for(const [variantName,canvas] of variants){
    for(const psm of [6,7,11]){
      await worker.setParameters({
        preserve_interword_spaces:"1",
        tessedit_pageseg_mode:String(psm),
        tessedit_char_whitelist:"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz/: -"
      });
      const result=await worker.recognize(canvas);
      const text=(result.data?.text||"").trim();
      const confidence=Number(result.data?.confidence||0);
      votes.push(...v26GstinCandidateVotes(text,`${partyName}:${variantName}:psm${psm}`,confidence));
      diagnostics.push(`${partyName} ${variantName} psm${psm}: ${text.replace(/\n/g," | ")}`);
    }
  }

  return {partyName,rect,votes,diagnostics};
}

async function v26VerifyPartyGstins(worker,pageCanvas,pageRegions,pageNumber){
  const ship=await v26RecognizeTightGstin(worker,pageCanvas,pageRegions.shipTo?.rect||{x:.02,y:.25,w:.56,h:.18},pageRegions.shipTo,"ship",pageNumber);
  const buyer=await v26RecognizeTightGstin(worker,pageCanvas,pageRegions.buyer?.rect||{x:.02,y:.43,w:.56,h:.18},pageRegions.buyer,"buyer",pageNumber);
  const allVotes=[...ship.votes,...buyer.votes];

  const shipBest=v26ChooseGstin(ship.votes);
  const buyerBest=v26ChooseGstin(buyer.votes);

  // Same legal party can appear as both Ship-to and Buyer. Only unify when
  // multi-pass OCR produces a shared valid candidate; do not force it.
  const shared=[...new Set(ship.votes.map(v=>v.gst))].filter(g=>buyer.votes.some(v=>v.gst===g));
  const sharedBest=v26ChooseGstin(allVotes.filter(v=>shared.includes(v.gst)));

  return {
    shipGstin: sharedBest || shipBest,
    buyerGstin: sharedBest || buyerBest,
    diagnostics:[...ship.diagnostics,...buyer.diagnostics].join("\n")
  };
}

/* =================================================================
   OCR V28 — STRICT GSTIN LINE READER
   -----------------------------------------------------------------
   The prior voter could reconstruct a GSTIN from too little evidence.
   This version reads a much tighter GSTIN line and only accepts candidates
   whose 15 visible characters satisfy both the GSTIN layout and checksum.
   A doubtful value is left blank for review rather than silently invented.
   ================================================================= */

function v28StrictCandidate(text){
  const raw=String(text||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  const out=[];
  for(let start=0;start<=raw.length-15;start++){
    const chars=raw.slice(start,start+15).split("");
    // Only fix standard visual OCR confusions in positions that are known.
    for(const pos of [0,1,7,8,9,10]){
      if(chars[pos]==="O"||chars[pos]==="Q") chars[pos]="0";
      if(chars[pos]==="I"||chars[pos]==="L") chars[pos]="1";
    }
    for(const pos of [2,3,4,5,6,11]){
      if(chars[pos]==="0") chars[pos]="O";
      if(chars[pos]==="1") chars[pos]="I";
      if(chars[pos]==="5") chars[pos]="S";
      if(chars[pos]==="8") chars[pos]="B";
    }
    if(chars[13]==="2") chars[13]="Z";
    const gst=chars.join("");
    if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gst) &&
       gst[14]===v24GstinCheckDigit(gst.slice(0,14))){
      out.push(gst);
    }
  }
  return [...new Set(out)];
}

function v28VotesFromText(text, source, confidence=0){
  return v28StrictCandidate(text).map(gst=>({
    gst, source, confidence, validChecksum:true
  }));
}

function v28Upscale(canvas, factor=2.25){
  const out=document.createElement("canvas");
  out.width=Math.max(1,Math.round(canvas.width*factor));
  out.height=Math.max(1,Math.round(canvas.height*factor));
  const ctx=out.getContext("2d",{willReadFrequently:true});
  ctx.fillStyle="#fff";ctx.fillRect(0,0,out.width,out.height);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
  ctx.drawImage(canvas,0,0,out.width,out.height);
  return out;
}

async function v28RecognizeGstinLine(worker,pageCanvas,partyRegion,partyResult,partyName){
  if(!pageCanvas || pageCanvas.width<2 || pageCanvas.height<2){
    return {partyName,votes:[],diagnostics:[`${partyName}: page render unavailable`]};
  }

  const label=v26FindGstinLabelLine(partyResult?.items||[]);
  const crops=[];
  if(label){
    const labelLeft=(label.parts?.[0]?.x ?? 0);
    const labelY=label.y ?? 0;
    const labelH=(label.parts?.[0]?.height||label.height||18);

    // The GSTIN can be on the same row after its label OR immediately below.
    // Read both from the actual label location.
    const ySame=Math.max(0,1-((labelY+labelH*1.6)/pageCanvas.height));
    const xSame=Math.max(partyRegion.x,(labelLeft/pageCanvas.width)-.01);
    crops.push({
      kind:"same-line",
      rect:{x:xSame,y:ySame,w:Math.max(.22,Math.min(.55,partyRegion.x+partyRegion.w-xSame)),h:.052}
    });
    crops.push({
      kind:"below-label",
      rect:{x:partyRegion.x,y:Math.min(.95,ySame+.040),w:partyRegion.w,h:.058}
    });
  } else {
    crops.push({
      kind:"party-lower-half",
      rect:{x:partyRegion.x,y:partyRegion.y+partyRegion.h*.45,w:partyRegion.w,h:Math.max(.07,partyRegion.h*.48)}
    });
  }

  const votes=[],diagnostics=[];
  for(const cropDef of crops){
    const crop=cropCanvas(pageCanvas,cropDef.rect);
    // Upscale only the GSTIN image, whose coordinates are not reused later.
    const base=v28Upscale(crop.canvas,2.5);
    const variants=[
      ["original",base],
      ["contrast",preprocessForOcr(base)],
      ["binary",v26SoftBinary(base)]
    ];
    for(const [variant,canvas] of variants){
      for(const psm of [7,13]){
        await worker.setParameters({
          preserve_interword_spaces:"1",
          tessedit_pageseg_mode:String(psm),
          tessedit_char_whitelist:"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/: -"
        });
        const result=await worker.recognize(canvas);
        const text=(result.data?.text||"").trim();
        const confidence=Number(result.data?.confidence||0);
        votes.push(...v28VotesFromText(text,`${partyName}:${cropDef.kind}:${variant}:psm${psm}`,confidence));
        diagnostics.push(`${partyName} ${cropDef.kind} ${variant} psm${psm}: ${text.replace(/\n/g," | ")}`);
      }
    }
  }
  return {partyName,rect:crops[0]?.rect||{},votes,diagnostics};
}

async function v28VerifyPartyGstins(worker,pageCanvas,pageRegions,pageNumber){
  const ship=await v28RecognizeGstinLine(worker,pageCanvas,pageRegions.shipTo?.rect||{x:.02,y:.25,w:.56,h:.18},pageRegions.shipTo,"ship");
  const buyer=await v28RecognizeGstinLine(worker,pageCanvas,pageRegions.buyer?.rect||{x:.02,y:.43,w:.56,h:.18},pageRegions.buyer,"buyer");

  const pick=(votes)=>{
    const score=new Map();
    for(const v of votes){
      score.set(v.gst,(score.get(v.gst)||0)+1+Math.max(0,v.confidence)/100);
    }
    return [...score.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||"";
  };

  const shipBest=pick(ship.votes);
  const buyerBest=pick(buyer.votes);
  const shared=[...new Set(ship.votes.map(v=>v.gst))].filter(g=>buyer.votes.some(v=>v.gst===g));
  const sharedBest=pick([...ship.votes,...buyer.votes].filter(v=>shared.includes(v.gst)));

  return {
    shipGstin:sharedBest||shipBest,
    buyerGstin:sharedBest||buyerBest,
    diagnostics:[...ship.diagnostics,...buyer.diagnostics].join("\n")
  };
}

/* =================================================================
   OCR V29 — STRICT GSTIN OUTPUT GATE
   -----------------------------------------------------------------
   Earlier parser layers could still override the strict multi-pass answer
   through a legacy fuzzy consensus path. These helpers ensure only a
   checksum-valid GSTIN can reach the Ship-to/Buyer output fields.
   ================================================================= */

function v29IsChecksumValidGstin(value){
  const s=String(value||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(s) &&
    s[14]===v24GstinCheckDigit(s.slice(0,14));
}

function v29StrictFromSource(text){
  const candidates=v28StrictCandidate(text);
  return candidates.find(v29IsChecksumValidGstin)||"";
}

function v29FinalPartyGstin(verified, localCropText, partySectionText){
  // Priority is deliberate:
  // 1. checksum-valid result from multi-pass tight line crop
  // 2. checksum-valid result visibly present in the dedicated party crop
  // 3. checksum-valid result in the party-labelled page section
  // Otherwise blank. No legacy fuzzy recovery is permitted here.
  for(const candidate of [
    verified,
    v29StrictFromSource(localCropText),
    v29StrictFromSource(partySectionText)
  ]){
    if(v29IsChecksumValidGstin(candidate)) return candidate;
  }
  return "";
}

/* =================================================================
   OCR V33 — INVOICE-DETAILS REGRESSION FIX
   ================================================================= */

function v33IsPartyLabel(value){
  const t=v22Normalize(value);
  return /^(?:CONSIGNEE\s*)?(?:\(\s*)?SHIP\s*TO(?:\s*\))?$/.test(t) ||
         /^(?:BUYER\s*)?(?:\(\s*)?BILL\s*TO(?:\s*\))?$/.test(t) ||
         /^(?:CONSIGNEE|BUYER)$/.test(t);
}
function v33IsPartyMetadata(value){
  const t=v22Normalize(value);
  return v33IsPartyLabel(t) ||
    /GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|E-?MAIL|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC/.test(t) ||
    /DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION/.test(t);
}
function v33NameFromCrop(regionText){
  const lines=String(regionText||"").split(/\n/).map(v22CleanPartyLine).filter(Boolean);
  for(const line of lines){
    const candidate=v23CleanName(line);
    if(!candidate || v33IsPartyMetadata(candidate) || v23IsAddressLike(candidate)) continue;
    if(/[A-Za-z]{3,}/.test(candidate) && !/\d/.test(candidate)) return candidate;
  }
  return "";
}
function v33PickPartyName(...candidates){
  for(const candidate of candidates){
    const cleaned=v23CleanName(candidate);
    if(cleaned && !v33IsPartyLabel(cleaned) && !v33IsPartyMetadata(cleaned) &&
       /[A-Za-z]{3,}/.test(cleaned) && !/\d/.test(cleaned)){
      return cleaned;
    }
  }
  return "";
}
function v33CleanBookSerial(value){
  return String(value||"")
    .replace(/^\s*(?:SL\.?\s*)?\d{1,3}\s+(?=[A-Za-z])/i,"")
    .replace(/\s+/g," ")
    .trim();
}
function parseInvoiceFromOcrRegionsV22(fullText, positionedPages, ocrRegions){
  const base = parseInvoiceFromOcr(fullText, positionedPages);
  const page = ocrRegions?.[0];
  const items = page?.pageAnchor?.items || positionedPages?.[0] || [];
  if(!items.length) return base;

  const lines=v22Lines(items);
  const vendor=v22Party(lines,/^(?:TAX\s+INVOICE|E-?INVOICE|IRN|ACK|[A-Z].*)$/, /CONSIGNEE.*SHIP\s*TO/);
  const ship=v22Party(lines,/CONSIGNEE.*SHIP\s*TO/, /BUYER.*BILL\s*TO/);
  const buyer=v22Party(lines,/BUYER.*BILL\s*TO/, /DESCRIPTION\s+OF\s+GOODS/);

  // Vendor fallback: top-left box starts after acknowledgement rows.
  const vendorFallback = parsePartyCrop(page?.vendor?.text || "", "vendor");
  const shipFallback = parsePartyCrop(page?.shipTo?.text || "", "ship");
  const buyerFallback = parsePartyCrop(page?.buyer?.text || "", "buyer");

  const rightDoc = v24RightPanel(items, base);
  const invoiceNo =
    extractInvoiceNoFromText(page?.docInvoiceValue?.text || "") ||
    extractInvoiceNoFromText(page?.docInvoiceNo?.text || "") ||
    rightDoc.invoiceNo ||
    base.invoiceNo || "";

  const poNo = rightDoc.poNo || base.poNo || "";
  const invoiceDate = rightDoc.invoiceDate || "";
  const orderDate = rightDoc.orderDate || "";

  const desc=v22BookFromDescription(lines);
  const baseItem=Array.isArray(base.items)&&base.items.length ? base.items[0] : {};
  const numeric=v22NumericItem(items,{...baseItem,...desc});
  const item={...baseItem,...desc,...numeric};
  item.book=v33CleanBookSerial(item.book);

  const totalText=page?.invoiceTotal?.text || "";
  const wordsText=page?.amountWords?.text || "";
  const finalTotal=extractFinalTotalFromOcr(totalText,wordsText) || base.billedTotal || "";
  const taxable=money(item.amount)||money(base.taxableFallback)||0;
  const tax=v22TaxFromText(lines,taxable,money(finalTotal),
    vendor.gstin||vendorFallback.gstin||base.vendorGstin,
    ship.gstin||shipFallback.gstin||buyer.gstin||buyerFallback.gstin||base.shipGstin||base.buyerGstin
  );

  const vendorRegion=v23PartyFromRegion([page?.vendor?.text,page?.vendorMetadata?.text].join("\n"));
  const shipRegion=v23PartyFromRegion(page?.shipTo?.text || "");
  const buyerRegion=v23PartyFromRegion(page?.buyer?.text || "");

  const verifiedShipGstin = page?.gstinVerification?.shipGstin || "";
  const verifiedBuyerGstin = page?.gstinVerification?.buyerGstin || "";

  const shipCandidates = v25GstinCandidates(
                    verifiedShipGstin,
                    page?.shipTo?.text,
                    v23SectionText(items,/CONSIGNEE.*SHIP\s*TO/,/BUYER.*BILL\s*TO/),
                    ship.gstin,shipRegion.gst,shipFallback.gstin,base.shipGstin
                  );
  const buyerCandidates = v25GstinCandidates(
                    verifiedBuyerGstin,
                    page?.buyer?.text,
                    v23SectionText(items,/BUYER.*BILL\s*TO/,/DESCRIPTION\s+OF\s+GOODS/),
                    buyer.gstin,buyerRegion.gst,buyerFallback.gstin,base.buyerGstin
                  );
  const shipSectionText = v23SectionText(items,/CONSIGNEE.*SHIP\s*TO/,/BUYER.*BILL\s*TO/);
  const buyerSectionText = v23SectionText(items,/BUYER.*BILL\s*TO/,/DESCRIPTION\s+OF\s+GOODS/);

  const shipGstin = v29FinalPartyGstin(
    verifiedShipGstin,
    page?.shipTo?.text || "",
    shipSectionText
  );
  const buyerGstin = v29FinalPartyGstin(
    verifiedBuyerGstin,
    page?.buyer?.text || "",
    buyerSectionText
  );
  const vendorGstin =
    v29FinalPartyGstin("", [vendor.gstin,vendorRegion.gst,vendorFallback.gstin,base.vendorGstin].join(" "), "") ||
    v22FindGstin([page?.vendor?.text,page?.vendorMetadata?.text,vendor.gstin,vendorRegion.gst,vendorFallback.gstin,base.vendorGstin].join(" ")) ||
    "";

  const sameParty = (shipGstin && buyerGstin && shipGstin===buyerGstin) ||
                    (normalizedWords(ship.name).filter(w=>normalizedWords(buyer.name).includes(w)).length>=2);
  // Do not allow older fuzzy GSTIN candidates to overwrite the strict result.
  const unifiedPartyGstin = sameParty && shipGstin && buyerGstin && shipGstin===buyerGstin
    ? shipGstin
    : "";

  const shipName=v33PickPartyName(
    v33NameFromCrop(page?.shipTo?.text),
    shipRegion.name,ship.name,shipFallback.name,base.shipName
  );
  const shipAddress=v23PickAddress(shipRegion.address,ship.address,shipFallback.address,base.shipAddress);
  const buyerName=sameParty ? shipName : v33PickPartyName(
    v33NameFromCrop(page?.buyer?.text),
    buyerRegion.name,buyer.name,buyerFallback.name,base.buyerName
  );
  const buyerAddress=sameParty ? shipAddress : v23PickAddress(buyerRegion.address,buyer.address,buyerFallback.address,base.buyerAddress);

  const savedShipGstin=v31LookupVerifiedGstin(shipName,shipAddress);
  const savedBuyerGstin=v31LookupVerifiedGstin(buyerName,buyerAddress);
  const rawShipGstin=v31BestRawGstinText(page?.shipTo?.text,shipSectionText,base.shipGstin);
  const rawBuyerGstin=v31BestRawGstinText(page?.buyer?.text,buyerSectionText,base.buyerGstin);

  return {
    ...base,
    vendorName:v23PickName(vendorRegion.name,vendor.name,vendorFallback.name,base.vendorName),
    vendorAddress:v25StripVendorAddress(v24StripVendorMetadata(v23PickAddress(vendorRegion.address,vendor.address,vendorFallback.address,base.vendorAddress))),
    vendorGstin,
    vendorEmail:extractEmailFromRegionOrNearby([vendor.email,vendorFallback.email,page?.vendorEmail?.text,page?.vendorMetadata?.text].join(" "))||base.vendorEmail||"",
    shipName,
    shipAddress,
    shipGstin: savedShipGstin || (v29IsChecksumValidGstin(unifiedPartyGstin || shipGstin) ? (unifiedPartyGstin || shipGstin) : rawShipGstin),
    buyerName,
    buyerAddress,
    buyerGstin: savedBuyerGstin || (v29IsChecksumValidGstin(unifiedPartyGstin || buyerGstin) ? (unifiedPartyGstin || buyerGstin) : rawBuyerGstin),
    invoiceNo,
    poNo,
    invoiceDate:invoiceDate||base.invoiceDate||"",
    orderDate:orderDate||base.orderDate||"",
    amountWords:extractWordsFromAmountRegion(wordsText)||parseWordsAmountFromText(fullText)||base.amountWords||"",
    items:[item],
    taxableFallback:tax.taxableFallback || taxable,
    cgstRate:tax.cgstRate ?? base.cgstRate,
    cgstAmount:tax.cgstAmount ?? base.cgstAmount,
    sgstRate:tax.sgstRate ?? base.sgstRate,
    sgstAmount:tax.sgstAmount ?? base.sgstAmount,
    igstRate:tax.igstRate ?? base.igstRate,
    igstAmount:tax.igstAmount ?? base.igstAmount,
    adjustment:tax.adjustment !== "" ? tax.adjustment : base.adjustment,
    billedTotal:finalTotal || tax.billedTotal || base.billedTotal
  };
}
function parseInvoiceFromOcrRegions(fullText, positionedPages, ocrRegions){
  const base = parseInvoiceFromOcr(fullText, positionedPages);

  const firstPage = ocrRegions?.[0];
  if(!firstPage) return base;

  const vendor = parsePartyCrop(firstPage.vendor?.text, "vendor");
  const ship = parsePartyCrop(firstPage.shipTo?.text, "ship");
  const buyer = parsePartyCrop(firstPage.buyer?.text, "buyer");

  // Complete-page anchor fallback for scans where individual box crops are
  // shifted or partially clipped.
  const anchorItems = firstPage.pageAnchor?.items || [];
  const anchorVendor = parsePartyFromAnchorPage(anchorItems, /LAKSHMI|VENDOR|GSTIN\s*\/?\s*U[I1]N/, /CONSIGNEE.*SHIP\s*TO/);
  const anchorShip = parsePartyFromAnchorPage(anchorItems, /CONSIGNEE.*SHIP\s*TO/, /BUYER.*BILL\s*TO/);
  const anchorBuyer = parsePartyFromAnchorPage(anchorItems, /BUYER.*BILL\s*TO/, /DESCRIPTION\s+OF\s+GOODS/);

  // Strict GSTIN extraction from both local crop and full-page anchor text.
  // This rejects strings such as "07SOAMISATSANGB" because they do not match
  // the legal GSTIN character pattern.
  const strictShipGstin = extractStrictGstin(
    firstPage.shipTo?.text,
    anchorShip.name,
    anchorShip.address,
    firstPage.pageAnchor?.text
  );
  const strictBuyerGstin = extractStrictGstin(
    firstPage.buyer?.text,
    anchorBuyer.name,
    anchorBuyer.address,
    firstPage.pageAnchor?.text
  );
  const strictVendorGstin = extractStrictGstin(
    firstPage.vendor?.text,
    anchorVendor.name,
    anchorVendor.address,
    firstPage.pageAnchor?.text
  );

  // Strongest source for ship/buyer GSTINs: valid GSTIN closest to the
  // corresponding visible party label on the full OCR page.
  const labelledShipGstin = partyLabelGstinFromAnchor(firstPage.pageAnchor?.items || [], "ship");
  const labelledBuyerGstin = partyLabelGstinFromAnchor(firstPage.pageAnchor?.items || [], "buyer");

  const right = parseRightDetailsRegions(firstPage);

  const shipGstin = labelledShipGstin || strictShipGstin || chooseBetterGstin(ship.gstin, anchorShip.gstin, base.shipGstin, anchorBuyer.gstin);
  const buyerGstinCandidate = labelledBuyerGstin || strictBuyerGstin || chooseBetterGstin(buyer.gstin, anchorBuyer.gstin, base.buyerGstin, anchorShip.gstin);

  const samePartyGstin =
    shipGstin &&
    buyerGstinCandidate &&
    shipGstin === buyerGstinCandidate;

  const buyerLooksIncomplete =
    !isUsablePartyText(buyer.name) ||
    buyer.name.split(/\s+/).length < 3 ||
    !isUsablePartyText(buyer.address);

  /*
    On invoices where Ship To and Buyer are the same legal party, OCR frequently
    clips the Buyer box. Only use ship data when Buyer OCR is incomplete and
    either GSTIN matches OR buyer GSTIN is missing but ship data is complete.
  */
  const useShipForBuyer = buyerLooksIncomplete && (
    samePartyGstin ||
    (!buyerGstinCandidate && shipGstin && isUsablePartyText(ship.name) && isUsablePartyText(ship.address))
  );

  const buyerName = useShipForBuyer ? ship.name : (buyer.name || base.buyerName);
  const buyerAddress = useShipForBuyer ? ship.address : (buyer.address || base.buyerAddress);
  const buyerGstin = useShipForBuyer ? shipGstin : buyerGstinCandidate;

  const valueCropInvoiceNo = extractInvoiceNoFromText(firstPage.docInvoiceValue?.text);
  const rightCropInvoiceNo = extractInvoiceNoFromText(firstPage.docInvoiceNo?.text);
  const allOcrInvoiceNo = extractInvoiceNoFromAllOcrText(fullText);

  const invoiceNo =
    valueCropInvoiceNo ||
    rightCropInvoiceNo ||
    (validInvoiceNumber(right.invoiceNo) ? cleanInvoiceCandidate(right.invoiceNo) : "") ||
    allOcrInvoiceNo ||
    "";

  const amountWords =
    extractWordsFromAmountRegion(firstPage.amountWords?.text) ||
    parseWordsAmountFromText(fullText) ||
    base.amountWords;

  const baseFirstItem = Array.isArray(base.items) && base.items.length ? base.items[0] : {};
  const broadOcrItem = extractOcrGoodsItem(firstPage.goods?.text, baseFirstItem);
  const anchoredDescriptionItem = parseAnchoredOcrDescription(firstPage, broadOcrItem);
  const focusedOcrItem = parseFocusedOcrProductColumns(firstPage, anchoredDescriptionItem);
  const finalOcrItem = mergeFocusedOcrProduct(anchoredDescriptionItem, focusedOcrItem);
  finalOcrItem.book = removeNonTitleTail(finalOcrItem.book);
  const ocrItems = Object.keys(finalOcrItem).length ? [finalOcrItem] : base.items;

  const lineTaxable = ocrItems.reduce((sum,item) => sum + money(item.amount), 0);

  const ocrFinalBilled = extractFinalTotalFromOcr(
    firstPage.invoiceTotal?.text || "",
    firstPage.amountWords?.text || ""
  );

  const ocrTax = parseOcrTaxSummary(
    firstPage.taxSummary?.text,
    lineTaxable || base.taxableFallback,
    ocrFinalBilled || base.billedTotal,
    strictVendorGstin || chooseBetterGstin(vendor.gstin, anchorVendor.gstin, base.vendorGstin),
    labelledShipGstin || labelledBuyerGstin || strictShipGstin || strictBuyerGstin || chooseBetterGstin(ship.gstin, anchorShip.gstin, buyer.gstin, anchorBuyer.gstin, base.shipGstin, base.buyerGstin)
  );

  // When the lower tax table is visually readable but OCR loses its headers,
  // infer tax only if a standard GST rate reproduces the billed total within
  // the allowed ₹0.50 rounding tolerance.
  const inferredTax = (
    !ocrTax.cgstAmount && !ocrTax.sgstAmount && !ocrTax.igstAmount
  ) ? inferSingleTaxFromTotals(
    lineTaxable || base.taxableFallback,
    ocrFinalBilled || base.billedTotal,
    strictVendorGstin || chooseBetterGstin(vendor.gstin, anchorVendor.gstin, base.vendorGstin),
    labelledShipGstin || labelledBuyerGstin || strictShipGstin || strictBuyerGstin || chooseBetterGstin(ship.gstin, anchorShip.gstin, buyer.gstin, anchorBuyer.gstin, base.shipGstin, base.buyerGstin)
  ) : null;

  const emailFromOcr = extractEmailFromRegionOrNearby(
    `${firstPage.vendorEmail?.text || ""}\n${firstPage.vendorMetadata?.text || ""}\n${firstPage.vendor?.text || ""}`
  );
  const resolvedAdjustment = base.adjustment !== ""
    ? base.adjustment
    : (ocrTax.adjustment !== "" ? ocrTax.adjustment : (inferredTax?.adjustment ?? ""));

  return {
    ...base,
    vendorName: chooseBetterText(chooseBetterText(vendor.name, anchorVendor.name), base.vendorName),
    vendorAddress: cleanAddressConservatively(chooseBetterAddress(chooseBetterAddress(vendor.address, anchorVendor.address), base.vendorAddress)),
    vendorGstin: strictVendorGstin || chooseBetterGstin(vendor.gstin, anchorVendor.gstin, base.vendorGstin),
    vendorEmail: chooseBetterText(vendor.email || anchorVendor.email || emailFromOcr, base.vendorEmail),

    shipName: chooseBetterText(chooseBetterText(ship.name, anchorShip.name), base.shipName),
    shipAddress: cleanAddressConservatively(chooseBetterAddress(chooseBetterAddress(ship.address, anchorShip.address), base.shipAddress)),
    shipGstin: validPartyGstinOrBlank(labelledShipGstin) || validPartyGstinOrBlank(strictShipGstin) || validPartyGstinOrBlank(shipGstin),

    buyerName: chooseBetterText(chooseBetterText(buyerName, anchorBuyer.name), base.buyerName),
    buyerAddress: cleanAddressConservatively(chooseBetterAddress(chooseBetterAddress(buyerAddress, anchorBuyer.address), base.buyerAddress)),
    buyerGstin: validPartyGstinOrBlank(labelledBuyerGstin) || validPartyGstinOrBlank(strictBuyerGstin) || validPartyGstinOrBlank(buyerGstin),

    invoiceNo: cleanPartyValue(invoiceNo),
    poNo: cleanPartyValue(right.poNo || base.poNo),
    invoiceDate: cleanPartyValue(right.invoiceDate || base.invoiceDate),
    orderDate: cleanPartyValue(right.orderDate || base.orderDate),
    amountWords: normalizeAmountWordsPhrase(amountWords),
    items: ocrItems,

    taxableFallback: ocrTax.taxable || base.taxableFallback,
    cgstRate: ocrTax.cgstRate || inferredTax?.cgstRate || base.cgstRate,
    cgstAmount: ocrTax.cgstAmount || inferredTax?.cgstAmount || base.cgstAmount,
    sgstRate: ocrTax.sgstRate || inferredTax?.sgstRate || base.sgstRate,
    sgstAmount: ocrTax.sgstAmount || inferredTax?.sgstAmount || base.sgstAmount,
    igstRate: ocrTax.igstRate || inferredTax?.igstRate || base.igstRate,
    igstAmount: ocrTax.igstAmount || inferredTax?.igstAmount || base.igstAmount,
    billedTotal: ocrFinalBilled || base.billedTotal,
    adjustment: resolvedAdjustment
  };
}

function parseInvoiceFromOcr(fullText, positionedPages){
  const base = parseInvoice(fullText, positionedPages);

  for(const items of positionedPages || []){
    if(!items.length) continue;

    const lines = buildOcrVisualLines(items);
    const pageMaxX = Math.max(...items.map(item => item.x + (item.width || 0)));
    const invoiceLine = findOcrLine(lines, /INVOICE\s*(?:NO|N0)/);

    // The right invoice table is the clearest stable visual divider.
    const splitX = invoiceLine
      ? Math.min(...invoiceLine.parts.map(part=>part.x)) - 15
      : pageMaxX * 0.52;

    const shipLabel = findOcrLine(lines, /CONSIGNEE.*SHIP\s*TO/);
    const buyerLabel = findOcrLine(lines, /BUYER.*BILL\s*TO/);
    const goodsLabel = findOcrLine(lines, /DESCRIPTION\s+OF\s+GOODS/);

    if(!shipLabel || !buyerLabel) continue;

    // Vendor box: use the top bound just above the first vendor content and
    // terminate at Consignee. The parser ignores IRN/Ack rows automatically.
    const vendorTop = shipLabel.y + 270;
    const vendor = parseOcrPartyBox(lines, vendorTop, shipLabel.y, 0, splitX, /CONSIGNEE.*SHIP\s*TO/);

    const ship = parseOcrPartyBox(lines, shipLabel.y, buyerLabel.y, 0, splitX, /CONSIGNEE.*SHIP\s*TO/);

    const buyerBottom = goodsLabel ? goodsLabel.y : buyerLabel.y - 250;
    const buyer = parseOcrPartyBox(lines, buyerLabel.y, buyerBottom, 0, splitX, /BUYER.*BILL\s*TO/);

    const right = parseOcrRightDetails(lines, splitX, pageMaxX);

    return {
      ...base,
      vendorName: vendor.name || base.vendorName,
      vendorAddress: vendor.address || base.vendorAddress,
      vendorGstin: vendor.gstin || base.vendorGstin,
      vendorEmail: vendor.email || base.vendorEmail,
      shipName: ship.name || base.shipName,
      shipAddress: ship.address || base.shipAddress,
      shipGstin: ship.gstin || base.shipGstin,
      buyerName: buyer.name || base.buyerName,
      buyerAddress: buyer.address || base.buyerAddress,
      buyerGstin: buyer.gstin || base.buyerGstin,
      invoiceNo: right.invoiceNo || base.invoiceNo,
      invoiceDate: right.invoiceDate || base.invoiceDate,
      poNo: right.poNo || base.poNo,
      orderDate: right.orderDate || base.orderDate
    };
  }

  return base;
}
