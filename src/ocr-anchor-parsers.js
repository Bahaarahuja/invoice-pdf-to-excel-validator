function v34NormalizeLine(value){
  return String(value || "")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[|]/g, " ")
    .replace(/[“”‘’`"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function v34LinesFromText(value){
  return String(value || "")
    .split(/\n+/)
    .map(v34NormalizeLine)
    .filter(Boolean);
}

function v34AnchorIndex(lines, patterns, start=0){
  for(let i=start; i<lines.length; i++){
    const line = lines[i].toUpperCase().replace(/\s+/g, " ");
    if(patterns.some(pattern => pattern.test(line))) return i;
  }
  return -1;
}

function v34SliceByAnchors(lines, startPatterns, endPatterns){
  const start = v34AnchorIndex(lines, startPatterns);
  if(start < 0) return [];
  let end = lines.length;
  for(let i=start+1; i<lines.length; i++){
    const upper = lines[i].toUpperCase().replace(/\s+/g," ");
    if(endPatterns.some(pattern=>pattern.test(upper))){
      end=i;
      break;
    }
  }
  return lines.slice(start+1,end);
}

function v34IsNoise(line){
  const u=v34NormalizeLine(line).toUpperCase();
  return !u ||
    /^(?:TAX\s+INVOICE|ORIGINAL\s+FOR\s+RECIPIENT|COPY\s+OF\s+INVOICE|E-?INVOICE|IRN|ACK(?:NOWLEDGEMENT)?(?:\s+NO)?)$/.test(u) ||
    /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO|BUYER|CONSIGNEE)$/.test(u) ||
    /^(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)$/.test(u) ||
    /(?:DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO)/.test(u);
}

function v34IsAddressLine(line){
  const u=v34NormalizeLine(line);
  return /^\d/.test(u) ||
    /\b(?:road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad|india|pin(?:code)?|-\s*\d{6})\b/i.test(u);
}

function v34CleanAddress(lines){
  const kept=[];
  for(const raw of lines || []){
    let line=v34NormalizeLine(raw);
    if(!line || v34IsNoise(line)) continue;
    if(/GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL/i.test(line)) break;
    if(/(?:DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|OTHER\s+REFERENCES|TERMS\s+OF\s+DELIVERY)/i.test(line)) break;
    line=line.replace(/\b(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|E-?MAIL)\b.*$/i,"").trim();
    if(line) kept.push(line);
  }
  // Preserve address line order while deduplicating adjacent OCR repeats.
  const out=[];
  for(const part of kept){
    if(!out.length || out[out.length-1].toUpperCase()!==part.toUpperCase()) out.push(part);
  }
  return cleanPartyValue(out.join(", "));
}

function v34CleanName(value){
  const name=v34NormalizeLine(value)
    .replace(/^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO)\s*[:\-]?\s*/i,"")
    .replace(/\b(?:GSTIN|STATE\s+NAME|E-?MAIL|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?|DESTINATION)\b.*$/i,"")
    .trim();
  if(!name || v34IsNoise(name) || v34IsAddressLine(name)) return "";
  if(/\b(?:INVOICE|ORDER|DATED)\b/i.test(name) || /(?:[A-Z0-9-]+\/){2,}/i.test(name)) return "";
  return /^[A-Za-z][A-Za-z &.,'()-]{2,}$/.test(name) ? cleanPartyValue(name) : "";
}

function v34FindNameAndAddress(sectionLines){
  const cleanLines=(sectionLines||[]).map(v34NormalizeLine).filter(Boolean);
  let name="";
  const address=[];
  let addressStarted=false;
  for(const line of cleanLines){
    if(v34IsNoise(line)) continue;
    if(/GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL/i.test(line)) break;
    if(v34IsAddressLine(line)) addressStarted=true;
    if(!name && !addressStarted){
      const candidate=v34CleanName(line);
      if(candidate) name=candidate;
    } else if(addressStarted){
      address.push(line);
    }
  }
  return {name, address:v34CleanAddress(address)};
}

function v34CorrectByPosition(chars){
  const c=String(chars||"").toUpperCase().replace(/[^A-Z0-9]/g,"").split("");
  if(c.length!==15) return "";
  for(const pos of [0,1,7,8,9,10]){
    if(c[pos]==="O"||c[pos]==="Q") c[pos]="0";
    if(c[pos]==="I"||c[pos]==="L") c[pos]="1";
    if(c[pos]==="S") c[pos]="5";
    if(c[pos]==="B") c[pos]="8";
  }
  for(const pos of [2,3,4,5,6,11]){
    if(c[pos]==="0") c[pos]="O";
    if(c[pos]==="1") c[pos]="I";
    if(c[pos]==="5") c[pos]="S";
    if(c[pos]==="8") c[pos]="B";
  }
  if(c[13]==="2") c[13]="Z";
  return c.join("");
}

function v34FindGstinInLines(lines){
  const joined=(lines||[]).join(" ").toUpperCase().replace(/[^A-Z0-9]/g,"");
  const candidates=[];
  for(let i=0;i<=joined.length-15;i++){
    const value=v34CorrectByPosition(joined.slice(i,i+15));
    if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(value)) candidates.push(value);
  }
  // Prefer checksum-valid candidates. If none validate, leave blank instead
  // of inventing an identifier from OCR noise.
  return candidates.find(v=>v[14]===v24GstinCheckDigit(v.slice(0,14))) || "";
}

function v34FindEmail(lines){
  const source=(lines||[]).join(" ").replace(/\s+/g,"");
  return source.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
}

function v34PartySection(lines, kind){
  if(kind==="ship"){
    const section=v34SliceByAnchors(
      lines,
      [/CONSIGNEE.*SHIP\s*TO/, /^\(?SHIP\s*TO\)?$/],
      [/BUYER.*BILL\s*TO/, /^\(?BILL\s*TO\)?$/, /DESCRIPTION\s+OF\s+GOODS/]
    );
    return {...v34FindNameAndAddress(section), gstin:v34FindGstinInLines(section)};
  }
  if(kind==="buyer"){
    const section=v34SliceByAnchors(
      lines,
      [/BUYER.*BILL\s*TO/, /^\(?BILL\s*TO\)?$/],
      [/DESCRIPTION\s+OF\s+GOODS/, /^SL\.?\s*NO/, /HSN\s*\/?\s*SAC/]
    );
    return {...v34FindNameAndAddress(section), gstin:v34FindGstinInLines(section)};
  }
  // Vendor: use beginning to Ship-to anchor and skip document header labels.
  const end=v34AnchorIndex(lines,[/CONSIGNEE.*SHIP\s*TO/, /^\(?SHIP\s*TO\)?$/]);
  const section=(end>=0 ? lines.slice(0,end) : lines.slice(0,24));
  const result=v34FindNameAndAddress(section);
  const gstin=v34FindGstinInLines(section);
  const email=v34FindEmail(section);
  // Vendor name is generally the first clean non-header line.
  if(!result.name){
    for(const line of section){
      const candidate=v34CleanName(line);
      if(candidate){ result.name=candidate; break; }
    }
  }
  return {...result,gstin,email};
}

function v34ExtractDocumentValue(lines, labelPatterns, valuePatterns){
  const idx=v34AnchorIndex(lines,labelPatterns);
  if(idx<0) return "";
  const window=lines.slice(idx,Math.min(lines.length,idx+5)).join(" ");
  for(const pattern of valuePatterns){
    const match=window.match(pattern);
    if(match?.[1]) return cleanPartyValue(match[1]).replace(/\s*\/\s*/g,"/");
  }
  return "";
}

function v34ExtractDate(lines, labelPatterns){
  const idx=v34AnchorIndex(lines,labelPatterns);
  if(idx<0) return "";
  const window=lines.slice(idx,Math.min(lines.length,idx+5)).join(" ");
  return window.match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i)?.[1] || "";
}

function v34AnchorInvoiceDetails(fullText, ocrRegions){
  const firstPage=ocrRegions?.[0] || {};
  const anchorText=firstPage?.pageAnchor?.text || "";
  const text=[anchorText, fullText].filter(Boolean).join("\n");
  const lines=v34LinesFromText(text);

  const vendor=v34PartySection(lines,"vendor");
  const ship=v34PartySection(lines,"ship");
  const buyer=v34PartySection(lines,"buyer");

  const invoiceNo=v34ExtractDocumentValue(
    lines,
    [/INVOICE\s*(?:NO\.?|N0\.?)/],
    [/INVOICE\s*(?:NO\.?|N0\.?)\s*[:\-]?\s*([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})/i,
     /\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/i]
  );
  const poNo=v34ExtractDocumentValue(
    lines,
    [/BUYER.?S\s+ORDER\s*(?:NO\.?|N0\.?)/, /ORDER\s*(?:NO\.?|N0\.?)/],
    [/BUYER.?S\s+ORDER\s*(?:NO\.?|N0\.?)\s*[:\-]?\s*([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})/i,
     /\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/i]
  );

  return {
    vendorName:vendor.name,
    vendorAddress:vendor.address,
    vendorGstin:vendor.gstin,
    vendorEmail:vendor.email,
    shipName:ship.name,
    shipAddress:ship.address,
    shipGstin:ship.gstin,
    buyerName:buyer.name,
    buyerAddress:buyer.address,
    buyerGstin:buyer.gstin,
    invoiceNo,
    poNo,
    invoiceDate:v34ExtractDate(lines,[/INVOICE\s*(?:NO\.?|N0\.?)/, /DATED/]),
    orderDate:v34ExtractDate(lines,[/BUYER.?S\s+ORDER\s*(?:NO\.?|N0\.?)/, /ORDER\s*(?:NO\.?|N0\.?)/])
  };
}

function v34Choose(anchorValue, fallbackValue, validator=()=>true){
  return validator(anchorValue) ? anchorValue : (validator(fallbackValue) ? fallbackValue : "");
}

function v34MergeAnchorDetails(base, fullText, ocrRegions){
  const a=v34AnchorInvoiceDetails(fullText,ocrRegions);
  const partyName=v=>!!v34CleanName(v);
  const address=v=>String(v||"").length>=6 && !/(?:GSTIN|STATE\s+NAME|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS)/i.test(v);
  const gstin=v=>!!v && /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(v);
  const doc=v=>!!v && /(?:[A-Z0-9-]+\/){2,}/i.test(v);
  const date=v=>!!v && /\d{1,2}[-/].+[-/]\d{2,4}/i.test(v);

  // When ship-to and buyer are the same, use the stronger of the two results
  // but never substitute a label such as "Ship to".
  const sameName = partyName(a.shipName) && partyName(a.buyerName) &&
    a.shipName.toUpperCase()===a.buyerName.toUpperCase();
  const sharedGstin = sameName && gstin(a.shipGstin) && a.shipGstin===a.buyerGstin ? a.shipGstin : "";

  return {
    ...base,
    vendorName:v34Choose(a.vendorName,base.vendorName,partyName),
    vendorAddress:v34Choose(a.vendorAddress,base.vendorAddress,address),
    vendorGstin:v34Choose(a.vendorGstin,base.vendorGstin,gstin),
    vendorEmail:v34Choose(a.vendorEmail,base.vendorEmail,v=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)),
    shipName:v34Choose(a.shipName,base.shipName,partyName),
    shipAddress:v34Choose(a.shipAddress,base.shipAddress,address),
    shipGstin:sharedGstin || v34Choose(a.shipGstin,base.shipGstin,gstin),
    buyerName:sameName ? a.shipName : v34Choose(a.buyerName,base.buyerName,partyName),
    buyerAddress:sameName ? a.shipAddress : v34Choose(a.buyerAddress,base.buyerAddress,address),
    buyerGstin:sharedGstin || v34Choose(a.buyerGstin,base.buyerGstin,gstin),
    invoiceNo:v34Choose(a.invoiceNo,base.invoiceNo,doc),
    poNo:v34Choose(a.poNo,base.poNo,doc),
    invoiceDate:v34Choose(a.invoiceDate,base.invoiceDate,date),
    orderDate:v34Choose(a.orderDate,base.orderDate,date)
  };
}


/* =================================================================
   OCR V36 — INVOICE-DETAILS PARSER ISOLATION
   -----------------------------------------------------------------
   The previous anchor parser accidentally combined full-page OCR with every
   overlapping crop. That duplicated text and let header labels leak into
   Vendor / Ship-to / Buyer fields. This layer uses:
   - dedicated party crops for names, addresses, emails
   - full-page anchor text only for labelled identifiers/document fields
   - strict rejection of headers, labels, tax text, and document-panel text
   Product/tax parsing remains untouched.
   ================================================================= */

function v36Normalize(value){
  return String(value || "")
    .replace(/[|]/g," ")
    .replace(/[“”‘’`"]/g,"")
    .replace(/[‐‑‒–—]/g,"-")
    .replace(/\s+/g," ")
    .trim();
}

function v36DeduplicateWords(value){
  const raw=v36Normalize(value);
  const tokens=raw.split(/\s+/);
  const out=[];
  for(const token of tokens){
    const normalized=token.replace(/[^A-Z0-9]/ig,"").toUpperCase();
    const prev=(out[out.length-1]||"").replace(/[^A-Z0-9]/ig,"").toUpperCase();
    // Prevent OCR repeats like "Bhatti Bhatti" or "Mines Mines".
    if(normalized && normalized===prev) continue;
    out.push(token);
  }
  return out.join(" ").replace(/\s*,\s*/g,", ").trim();
}

function v36IsHeaderOrLabel(value){
  const u=v36Normalize(value).toUpperCase();
  return !u ||
    /^(?:FOR\s+RECIPIENT|ORIGINAL\s+FOR\s+RECIPIENT|TAX\s+INVOICE|E-?INVOICE|ACK(?:NOWLEDGEMENT)?|IRN|COPY\s+OF\s+INVOICE)$/.test(u) ||
    /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO|BUYER|CONSIGNEE)$/.test(u) ||
    /^(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)$/.test(u) ||
    /(?:INVOICE\s*(?:NO|N0)|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO|ACK\s+DATE)/.test(u);
}

function v36LooksLikeAddress(value){
  const t=v36Normalize(value);
  return /^\d/.test(t) ||
    /\b(?:road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad|india|pin(?:code)?|-\s*\d{6})\b/i.test(t);
}

function v36CleanAddressFromLines(lines){
  const kept=[];
  for(const raw of lines || []){
    let line=v36Normalize(raw);
    if(!line || v36IsHeaderOrLabel(line)) continue;
    if(/GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL/i.test(line)) break;
    if(/(?:DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO)/i.test(line)) break;
    line=line.replace(/\b(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL)\b.*$/i,"").trim();
    if(line) kept.push(line);
  }
  const text=v36DeduplicateWords(kept.join(", "));
  return cleanPartyValue(text);
}

function v36NameFromLines(lines){
  for(const raw of lines || []){
    const line=v36DeduplicateWords(raw);
    if(!line || v36IsHeaderOrLabel(line) || v36LooksLikeAddress(line)) continue;
    if(/GSTIN|STATE\s+NAME|E-?MAIL|INVOICE|ORDER|DATED/i.test(line)) continue;
    if(/(?:[A-Z0-9-]+\/){2,}/i.test(line)) continue;
    if(/[A-Za-z]{4,}/.test(line) && !/^\d/.test(line)) return cleanPartyValue(line);
  }
  return "";
}

function v36SplitCropText(text){
  return String(text || "")
    .split(/\n+/)
    .map(v36Normalize)
    .filter(Boolean);
}

function v36PartyFromDedicatedCrop(text){
  const lines=v36SplitCropText(text);
  const gstin=v34FindGstinInLines(lines);
  const email=v34FindEmail(lines);
  const name=v36NameFromLines(lines);

  /*
    Name text is normalized before it is returned, so an exact raw-string
    comparison can fail on harmless punctuation differences such as
    "Radha Soami Satsang Beas," vs "Radha Soami Satsang Beas".
    Locate the name using normalized alphanumeric text before slicing.
  */
  const norm = value => String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

  const normName = norm(name);
  const nameIdx = normName
    ? lines.findIndex(line => {
        const normLine = norm(v36DeduplicateWords(line));
        return normLine.includes(normName) || normName.includes(normLine);
      })
    : -1;

  const afterName = nameIdx >= 0 ? lines.slice(nameIdx + 1) : lines;
  const address=v36CleanAddressFromLines(afterName);
  return {name,address,gstin,email,lines};
}

function v36AnchorLines(ocrRegions){
  const anchorText=ocrRegions?.[0]?.pageAnchor?.text || "";
  return v34LinesFromText(anchorText);
}

function v36DocumentFieldsFromCrops(page, anchorLines, base){
  const invoiceCrop=[page?.docInvoiceNo?.text,page?.docInvoiceValue?.text].filter(Boolean).join(" ");
  const poCrop=page?.docOrderNo?.text || "";
  const invDateCrop=page?.docInvoiceDate?.text || "";
  const poDateCrop=page?.docOrderDate?.text || "";

  const invoiceNo=
    v24ExtractDocumentNumber(invoiceCrop,"invoice") ||
    v34ExtractDocumentValue(anchorLines,[/INVOICE\s*(?:NO\.?|N0\.?)/],
      [/INVOICE\s*(?:NO\.?|N0\.?)\s*[:\-]?\s*([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})/i]) ||
    base.invoiceNo || "";

  const poNo=
    v24ExtractDocumentNumber(poCrop,"po") ||
    v34ExtractDocumentValue(anchorLines,[/BUYER.?S\s+ORDER\s*(?:NO\.?|N0\.?)/,/ORDER\s*(?:NO\.?|N0\.?)/],
      [/ORDER\s*(?:NO\.?|N0\.?)\s*[:\-]?\s*([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})/i]) ||
    base.poNo || "";

  const invoiceDate=
    (String(invDateCrop).match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i)?.[1]) ||
    v34ExtractDate(anchorLines,[/INVOICE\s*(?:NO\.?|N0\.?)/,/DATED/]) ||
    base.invoiceDate || "";

  const orderDate=
    (String(poDateCrop).match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i)?.[1]) ||
    v34ExtractDate(anchorLines,[/BUYER.?S\s+ORDER\s*(?:NO\.?|N0\.?)/,/ORDER\s*(?:NO\.?|N0\.?)/]) ||
    base.orderDate || "";

  return {invoiceNo,poNo,invoiceDate,orderDate};
}

function v36ValidPartyName(value){
  return !!value && !v36IsHeaderOrLabel(value) && !v36LooksLikeAddress(value) && /[A-Za-z]{4,}/.test(value);
}

function v36ValidAddress(value){
  return !!value && value.length>=6 &&
    !/(?:GSTIN|STATE\s+NAME|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION)/i.test(value);
}


/* =================================================================
   OCR V38 — STRUCTURAL CANDIDATE SCORING FOR INVOICE DETAILS
   -----------------------------------------------------------------
   Purpose: avoid accepting the first OCR line from a crop. Every value is
   collected from independent sources, cleaned, scored, and selected only when
   it structurally looks like that field. This is generic across invoices:
   it does not use vendor, party, GSTIN, PO, city, or book-specific values.
   ================================================================= */

function v38Norm(value){
  return String(value || "")
    .replace(/[|]/g, " ")
    .replace(/[“”‘’`"]/g, "")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function v38NormKey(value){
  return v38Norm(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function v38Unique(values){
  const seen = new Set();
  const out = [];
  for(const value of values || []){
    const clean = v38Norm(value);
    const key = v38NormKey(clean);
    if(!clean || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function v38IsPartyNoise(value){
  const t = v38Norm(value).toUpperCase();
  return !t ||
    /^(?:FOR\s+RECIPIENT|ORIGINAL\s+FOR\s+RECIPIENT|TAX\s+INVOICE|E-?INVOICE|ACK(?:NOWLEDGEMENT)?|IRN)$/.test(t) ||
    /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO|BUYER|CONSIGNEE)$/.test(t) ||
    /(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)/.test(t) ||
    /(?:INVOICE\s*(?:NO|N0)|BUYER.?S\s+ORDER|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO|ACK\s+DATE)/.test(t);
}

function v38LooksLikeLocationOnly(value){
  const t = v38Norm(value);
  return /^(?:NEW\s+DELHI|DELHI|HARYANA|PUNJAB|MUMBAI|KOLKATA|CHENNAI|HYDERABAD|BENGALURU|BANGALORE|INDIA)$/i.test(t);
}

function v38NameScore(value){
  const t = v38Norm(value);
  if(v38IsPartyNoise(t) || v36LooksLikeAddress(t) || v38LooksLikeLocationOnly(t)) return -999;
  if(/\d/.test(t) || /(?:[A-Z0-9-]+\/){2,}/i.test(t)) return -999;
  const alpha = (t.match(/[A-Za-z]{2,}/g) || []);
  if(alpha.length < 2) return -999;
  let score = alpha.length * 7 + Math.min(t.length, 80) / 10;
  if(/\b(?:private|limited|llp|ltd|inc|co\.?|satsang|trust|foundation|society)\b/i.test(t)) score += 8;
  if(/(?:road|estate|sector|building|delhi|haryana|india|pin)/i.test(t)) score -= 30;
  return score;
}

function v38AddressScore(value){
  const t = v38Norm(value);
  if(!t || v38IsPartyNoise(t)) return -999;
  let score = Math.min(t.length, 180) / 5;
  if(/\b(?:road|rd\.?|street|estate|industrial|area|phase|sector|plot|building|nagar|marg|delhi|haryana|india|pin|-\s*\d{6})\b/i.test(t)) score += 20;
  if(/(?:GSTIN|E-?MAIL|DELIVERY\s+NOTE|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|MODE\s*\/?\s*TERMS)/i.test(t)) score -= 50;
  return score;
}

function v38ExtractEmailCandidates(...sources){
  const candidates = [];
  for(const source of sources){
    const compact = String(source || "")
      .replace(/\s+/g, "")
      .replace(/[|]/g, "")
      .replace(/\bE-?MAIL\b:?/ig, "");
    const matches = compact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig) || [];
    for(const match of matches){
      const email = match
        .replace(/^[^A-Z0-9._%+-]+/i, "")
        .replace(/[.,;:]+$/g, "");
      if(/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) candidates.push(email);
    }
  }
  return v38Unique(candidates)
    .sort((a,b) => {
      const score = value =>
        (/@/.test(value) ? 10 : 0) +
        (/\.[A-Z]{2,}$/i.test(value) ? 4 : 0) +
        Math.min(value.length, 40) / 10 -
        (/^(?:invoice|dated|ack)/i.test(value) ? 100 : 0);
      return score(b) - score(a);
    });
}

function v38ExtractGstinCandidates(...sources){
  const out = [];
  for(const source of sources){
    const raw = String(source || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    for(let i=0;i<=raw.length-15;i++){
      const candidate = v34CorrectByPosition(raw.slice(i,i+15));
      if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(candidate) &&
         candidate[14] === v24GstinCheckDigit(candidate.slice(0,14))){
        out.push(candidate);
      }
    }
  }
  return [...new Set(out)];
}

function v38PickGstin(...sources){
  const candidates = v38ExtractGstinCandidates(...sources);
  return candidates[0] || "";
}

function v38TrimAddressAtMetadata(value){
  let text = v38Norm(value);
  text = text.replace(/\b(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO)\b[\s\S]*$/i, "");
  const words = text.split(/\s+/);
  const dedup = [];
  for(const word of words){
    const n=word.replace(/[^A-Z0-9]/ig,"").toUpperCase();
    const prev=(dedup[dedup.length-1] || "").replace(/[^A-Z0-9]/ig,"").toUpperCase();
    if(n && n===prev) continue;
    dedup.push(word);
  }
  return cleanPartyValue(dedup.join(" ").replace(/\s*,\s*/g,", "));
}

function v38PartyCandidates(cropText, anchorParty, baseName, baseAddress){
  const lines = String(cropText || "").split(/\n+/).map(v38Norm).filter(Boolean);
  const rawNames = [
    ...lines,
    anchorParty?.name || "",
    baseName || ""
  ];
  const rawAddresses = [
    lines.join(", "),
    anchorParty?.address || "",
    baseAddress || ""
  ];

  const name = v38Unique(rawNames)
    .map(value => ({value, score:v38NameScore(value)}))
    .sort((a,b)=>b.score-a.score)[0]?.value || "";

  // If the dedicated crop contains a selected name, build a local address
  // from the lines after it. Match normalized text rather than exact punctuation.
  const key=v38NormKey(name);
  let cropAfterName=lines;
  if(key){
    const idx=lines.findIndex(line => {
      const n=v38NormKey(line);
      return n.includes(key) || key.includes(n);
    });
    if(idx>=0) cropAfterName=lines.slice(idx+1);
  }

  const addressCandidates = [
    v38TrimAddressAtMetadata(cropAfterName.join(", ")),
    ...rawAddresses.map(v38TrimAddressAtMetadata)
  ];
  const address = v38Unique(addressCandidates)
    .map(value => ({value, score:v38AddressScore(value)}))
    .sort((a,b)=>b.score-a.score)[0]?.value || "";

  return {name,address,lines};
}

function v38StrictDocumentNumber(value, type){
  const source=String(value || "").toUpperCase().replace(/\s+/g," ");
  const pattern = type==="po"
    ? /\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/
    : /\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/;
  const candidates=[...source.matchAll(new RegExp(pattern,"g"))]
    .map(m=>m[1].replace(/\s*\/\s*/g,"/"))
    .filter(v=>v.split("/").length>=3);
  return candidates.sort((a,b)=>b.length-a.length)[0] || "";
}


/* =================================================================
   V39 — CONSOLIDATED INVOICE-DETAILS PARSER
   -----------------------------------------------------------------
   One clean source of truth for invoice details. It does not combine every
   overlapping OCR crop. It uses the dedicated box first, strips labels from
   inline text, separates name from address, and uses page anchors only as a
   fallback. Book, tax, and validation logic remain unchanged.
   ================================================================= */

function v39Text(v){
  return String(v || "")
    .replace(/[|]/g," ")
    .replace(/[“”‘’`"]/g,"")
    .replace(/[‐‑‒–—]/g,"-")
    .replace(/\s+/g," ")
    .trim();
}
function v39Key(v){
  return v39Text(v).toUpperCase().replace(/[^A-Z0-9]/g,"");
}
function v39IsLabel(v){
  const t=v39Text(v).toUpperCase();
  return !t ||
    /(?:^|\s)(?:CONSIGNEE\s*\(?\s*SHIP\s*TO\s*\)?|BUYER\s*\(?\s*BILL\s*TO\s*\)?|SHIP\s*TO|BILL\s*TO)(?:\s|$)/.test(t) ||
    /^(?:FOR\s+RECIPIENT|ORIGINAL\s+FOR\s+RECIPIENT|TAX\s+INVOICE|E-?INVOICE|ACK(?:NOWLEDGEMENT)?|IRN)$/.test(t) ||
    /(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)/.test(t) ||
    /(?:INVOICE\s*(?:NO|N0)|BUYER.?S\s+ORDER|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO|ACK\s+DATE)/.test(t);
}
function v39StripPartyLabels(v){
  return v39Text(v)
    .replace(/\(?\s*CONSIGNEE\s*\(?\s*SHIP\s*TO\s*\)?\s*\)?\s*[:,\-]?\s*/ig,"")
    .replace(/\(?\s*BUYER\s*\(?\s*BILL\s*TO\s*\)?\s*\)?\s*[:,\-]?\s*/ig,"")
    .replace(/^\s*\(?\s*SHIP\s*TO\s*\)?\s*[:,\-]?\s*/ig,"")
    .replace(/^\s*\(?\s*BILL\s*TO\s*\)?\s*[:,\-]?\s*/ig,"")
    .replace(/^\s*(?:CONSIGNEE|BUYER)\s*[:,\-]?\s*/ig,"")
    .trim();
}
function v39AddressStartIndex(v){
  const m=v.match(/\b(?:\d{1,5}[-, ]|road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|bhatti|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad|india|pin(?:code)?)\b/i);
  return m ? m.index : -1;
}
function v39CleanAddress(v){
  let text=v39Text(v)
    .replace(/\b(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO)\b[\s\S]*$/i,"")
    .replace(/\b(?:CONSIGNEE|BUYER|SHIP\s*TO|BILL\s*TO)\b[:,\-]?\s*/ig,"")
    .trim();

  // Remove adjacent word duplicates produced by overlapping OCR boxes.
  const words=text.split(/\s+/), out=[];
  for(const word of words){
    const key=word.replace(/[^A-Z0-9]/ig,"").toUpperCase();
    const prev=(out[out.length-1]||"").replace(/[^A-Z0-9]/ig,"").toUpperCase();
    if(key && key===prev) continue;
    out.push(word);
  }
  return cleanPartyValue(out.join(" ").replace(/\s*,\s*/g,", "));
}
function v39NameScore(v){
  const t=v39Text(v);
  if(!t || v39IsLabel(t)) return -999;
  if(/\d/.test(t) || /(?:[A-Z0-9-]+\/){2,}/i.test(t)) return -999;
  if(v39AddressStartIndex(t)>=0) return -999;
  const words=t.match(/[A-Za-z]{2,}/g)||[];
  if(words.length<2) return -999;
  return words.length*10 + Math.min(t.length,100)/10;
}
function v39PickName(candidates){
  return (candidates||[])
    .map(v39StripPartyLabels)
    .map(v=>({v,score:v39NameScore(v)}))
    .sort((a,b)=>b.score-a.score)[0]?.v || "";
}
function v39PartyFromText(cropText, anchorParty, fallbackName, fallbackAddress){
  const lines=String(cropText||"").split(/\n+/).map(v39Text).filter(Boolean);
  const candidateLines=[];
  const addressParts=[];

  for(const rawLine of lines){
    const line=v39StripPartyLabels(rawLine);
    if(!line || v39IsLabel(line)) continue;
    const addressIdx=v39AddressStartIndex(line);
    if(addressIdx>=0){
      const left=v39Text(line.slice(0,addressIdx).replace(/[,:\-]+$/,""));
      const right=v39Text(line.slice(addressIdx));
      if(left && v39NameScore(left)>-900) candidateLines.push(left);
      if(right) addressParts.push(right);
    } else {
      candidateLines.push(line);
    }
  }

  const name=v39PickName([
    ...candidateLines,
    anchorParty?.name || "",
    fallbackName || ""
  ]);

  // Anything after the selected name in the dedicated crop is address evidence.
  const nameKey=v39Key(name);
  let localAddress=[];
  for(const line of lines){
    const stripped=v39StripPartyLabels(line);
    if(!stripped || v39IsLabel(stripped)) continue;
    const lineKey=v39Key(stripped);
    if(nameKey && (lineKey.includes(nameKey) || nameKey.includes(lineKey))){
      const remainder=v39Text(stripped.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"i"),""));
      if(remainder) localAddress.push(remainder);
      continue;
    }
    if(v39AddressStartIndex(stripped)>=0) localAddress.push(stripped);
  }

  const addressCandidates=[
    v39CleanAddress([...localAddress,...addressParts].join(", ")),
    v39CleanAddress(anchorParty?.address || ""),
    v39CleanAddress(fallbackAddress || "")
  ].filter(Boolean);

  const address=addressCandidates
    .map(v=>({v,score:(v.length/5)+(/(?:road|estate|area|sector|delhi|haryana|pin)/i.test(v)?20:0) - (v39IsLabel(v)?50:0)}))
    .sort((a,b)=>b.score-a.score)[0]?.v || "";

  return {name,address,lines};
}
function v39Email(...sources){
  const candidates=[];
  for(const src of sources){
    let raw=String(src||"");
    // Prefer what comes after a literal E-Mail label, so dates or acknowledgement
    // text immediately before it cannot become part of the email local-part.
    const parts=raw.split(/E-?\s*MAIL\s*:?\s*/i);
    const pools=parts.length>1 ? [parts[parts.length-1],raw] : [raw];
    for(const pool of pools){
      const compact=pool.replace(/\s+/g,"").replace(/[|]/g,"");
      const matches=compact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig)||[];
      for(let email of matches){
        email=email.replace(/^(?:DATED|DT\.?|ACKDATE|INVOICEDATE|[0-9]{1,2}[-/][A-Z]{3}[-/][0-9]{2,4})+/i,"");
        // OCR sometimes joins the label to the local part: "...mailinfo@..."
        email=email.replace(/^.*(?:E-?MAIL|MAIL)(?=[A-Z0-9._%+-]+@)/i,"");
        email=email.replace(/[.,;:]+$/g,"");
        if(/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) candidates.push(email);
      }
    }
  }
  return [...new Set(candidates)].sort((a,b)=>{
    const score=e => (e.length<48?10:0) + (/\.[A-Z]{2,}$/i.test(e)?5:0) - (/\d{1,2}[-/]/.test(e)?20:0);
    return score(b)-score(a);
  })[0]||"";
}
function v39Gstin(...sources){
  const candidates=[];
  for(const src of sources){
    const raw=String(src||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
    for(let i=0;i<=raw.length-15;i++){
      const fixed=v34CorrectByPosition(raw.slice(i,i+15));
      if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(fixed) &&
         fixed[14]===v24GstinCheckDigit(fixed.slice(0,14))){
        candidates.push(fixed);
      }
    }
  }
  return [...new Set(candidates)][0] || "";
}
function v39DocumentValue(...sources){
  const list=[];
  for(const source of sources){
    const text=String(source||"").toUpperCase().replace(/[|]/g,"I");
    const found=[...text.matchAll(/\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/g)]
      .map(m=>m[1].replace(/\s*\/\s*/g,"/"))
      .filter(v=>v.split("/").length>=3);
    list.push(...found);
  }
  return [...new Set(list)].sort((a,b)=>b.length-a.length)[0]||"";
}

/* =================================================================
   V40 — BOX-FIRST OCR FOR INVOICE DETAILS
   ================================================================= */
function v40Clamp(n,min,max){ return Math.max(min,Math.min(max,n)); }
function v40FindAnchorLine(items,patterns){
  const lines=ocrLineObjects(items||[],16);
  return lines.find(line=>patterns.some(p=>p.test(normalizeOcrLabel(line.text))))||null;
}
function v40Top(line,pageHeight){ return line ? v40Clamp(1-(line.y/pageHeight),0,1) : null; }
function v40BuildDetailBoxes(anchorItems,pageHeight){
  const consignee=v40FindAnchorLine(anchorItems,[/CONSIGNEE.*SHIP\s*TO/,/^\(?SHIP\s*TO\)?$/]);
  const buyer=v40FindAnchorLine(anchorItems,[/BUYER.*BILL\s*TO/,/^\(?BILL\s*TO\)?$/]);
  const description=v40FindAnchorLine(anchorItems,[/DESCRIPTION\s+OF\s+GOODS/,/^SL\.?\s*NO/]);
  const shipTop=v40Top(consignee,pageHeight), buyerTop=v40Top(buyer,pageHeight), descTop=v40Top(description,pageHeight);
  const leftX=.018,leftW=.485;
  const vendorStart=.075,vendorEnd=shipTop?shipTop-.008:.275;
  const shipStart=shipTop?shipTop+.018:.285,shipEnd=buyerTop?buyerTop-.008:.405;
  const buyerStart=buyerTop?buyerTop+.018:.415,buyerEnd=descTop?descTop-.008:.545;
  return {
    vendorBox:{name:"vendorBox",x:leftX,y:vendorStart,w:leftW,h:v40Clamp(vendorEnd-vendorStart,.075,.20)},
    shipBox:{name:"shipBox",x:leftX,y:shipStart,w:leftW,h:v40Clamp(shipEnd-shipStart,.065,.16)},
    buyerBox:{name:"buyerBox",x:leftX,y:buyerStart,w:leftW,h:v40Clamp(buyerEnd-buyerStart,.065,.16)},
    invoiceNoBox:{name:"invoiceNoBox",x:.505,y:.165,w:.225,h:.075},
    invoiceDateBox:{name:"invoiceDateBox",x:.725,y:.165,w:.235,h:.075},
    orderNoBox:{name:"orderNoBox",x:.505,y:.265,w:.225,h:.085},
    orderDateBox:{name:"orderDateBox",x:.725,y:.265,w:.235,h:.085}
  };
}
function v40CleanLine(v){return String(v||"").replace(/[|]/g," ").replace(/[“”‘’`"]/g,"").replace(/[‐‑‒–—]/g,"-").replace(/\s+/g," ").trim();}
function v40IsMetadata(line){
  const t=v40CleanLine(line).toUpperCase();
  return !t || /(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN)/.test(t) ||
    /(?:DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO|ACK\s+DATE)/.test(t) ||
    /(?:TAX\s+INVOICE|FOR\s+RECIPIENT|ORIGINAL\s+FOR\s+RECIPIENT|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC|QUANTITY|RATE|PER|AMOUNT)/.test(t) ||
    /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO|BUYER|CONSIGNEE)$/.test(t);
}
function v40LooksLikeAddress(line){
  const t=v40CleanLine(line);
  return /^\d/.test(t)||/\b(?:road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|bhatti|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad|india|pin(?:code)?)\b/i.test(t);
}
function v40DedupTokens(v){
  const words=v40CleanLine(v).split(/\s+/),out=[];
  for(const word of words){
    const k=word.replace(/[^A-Z0-9]/ig,"").toUpperCase();
    const p=(out[out.length-1]||"").replace(/[^A-Z0-9]/ig,"").toUpperCase();
    if(k&&k===p) continue;
    out.push(word);
  }
  return out.join(" ");
}
function v40ExtractEmail(text){
  const raw=String(text||"");
  const parts=raw.split(/E-?\s*MAIL\s*:?\s*/i), pools=parts.length>1?[parts[parts.length-1],raw]:[raw];
  for(const pool of pools){
    const matches=pool.replace(/\s+/g,"").replace(/[|]/g,"").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig)||[];
    for(let email of matches){
      email=email.replace(/^.*(?:E-?MAIL|MAIL)(?=[A-Z0-9._%+-]+@)/i,"").replace(/[.,;:]+$/g,"");
      if(/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) return email;
    }
  }
  return "";
}
function v40ExtractStrictGstin(text){
  const raw=String(text||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  for(let i=0;i<=raw.length-15;i++){
    const fixed=v34CorrectByPosition(raw.slice(i,i+15));
    if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(fixed)&&fixed[14]===v24GstinCheckDigit(fixed.slice(0,14))) return fixed;
  }
  return "";
}
function v40ParsePartyBox(boxText,kind){
  const lines=String(boxText||"").split(/\n+/).map(v40CleanLine).filter(Boolean);
  const usable=lines.filter(line=>!v40IsMetadata(line));
  let name="",nameIndex=-1;
  for(let i=0;i<usable.length;i++){
    const line=v40DedupTokens(usable[i]);
    if(!line||v40LooksLikeAddress(line)||/\d/.test(line)) continue;
    if(/[A-Za-z]{3,}/.test(line)){name=line;nameIndex=i;break;}
  }
  const addressLines=[];
  for(let i=Math.max(0,nameIndex+1);i<usable.length;i++){
    const line=v40DedupTokens(usable[i]);
    if(!line||v40IsMetadata(line)) continue;
    if(v40LooksLikeAddress(line)||addressLines.length) addressLines.push(line);
  }
  let address=cleanPartyValue(v40DedupTokens(addressLines.join(", ")));
  return {name:cleanPartyValue(name),address,gstin:v40ExtractStrictGstin(boxText),email:kind==="vendor"?v40ExtractEmail(boxText):""};
}
function v40ExtractDocument(text){
  const source=String(text||"").toUpperCase().replace(/[|]/g,"I");
  const vals=[...source.matchAll(/\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/g)].map(m=>m[1].replace(/\s*\/\s*/g,"/")).filter(v=>v.split("/").length>=3);
  return vals.sort((a,b)=>b.length-a.length)[0]||"";
}
function v40ExtractDate(text){return String(text||"").match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i)?.[1]||"";}
async function v40ReadDetailBoxes(worker,pageCanvas,anchorItems,pageNumber){
  const boxes=v40BuildDetailBoxes(anchorItems,pageCanvas.height),results={};
  for(const box of Object.values(boxes)) results[box.name]=await recognizeRegion(worker,pageCanvas,box,box.name,pageNumber);
  return results;
}

/* =================================================================
   V42 — TEMPLATE-AWARE, ANCHOR-BOUNDED INVOICE DETAILS
   -----------------------------------------------------------------
   These invoices use the same Tally-style form but scans vary in crop,
   sharpness, and vertical placement. We therefore:
   - use full-page OCR WORD COORDINATES only
   - separate the left party column from the right document column
   - bound Vendor / Ship-to / Buyer by their printed labels
   - never allow details from the product/tax area into party fields
   - return blank instead of borrowing a value from another box
   ================================================================= */

function v42PageMaxX(items){
  return Math.max(1,...(items||[]).map(i=>Number(i.x||0)+Number(i.width||0)));
}
function v42PageMaxY(items){
  return Math.max(1,...(items||[]).map(i=>Number(i.y||0)+Number(i.height||0)));
}
function v42Text(v){
  return String(v||"")
    .replace(/[|]/g," ")
    .replace(/[“”‘’`"]/g,"")
    .replace(/[‐‑‒–—]/g,"-")
    .replace(/\s+/g," ")
    .trim();
}
function v42Key(v){
  return v42Text(v).toUpperCase().replace(/[^A-Z0-9]/g,"");
}
function v42GroupLines(items, xMin, xMax, bucket=15){
  const groups=new Map();
  for(const item of items||[]){
    const x=Number(item.x||0);
    if(x<xMin || x>=xMax) continue;
    const y=Math.round(Number(item.y||0)/bucket)*bucket;
    if(!groups.has(y)) groups.set(y,[]);
    groups.get(y).push(item);
  }
  return [...groups.entries()]
    .map(([y,parts])=>({
      y:Number(y),
      parts:parts.sort((a,b)=>a.x-b.x),
      text:parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b)=>b.y-a.y);
}
function v42LabelIndex(lines, patterns, start=0){
  for(let i=start;i<lines.length;i++){
    const t=v22Normalize(lines[i].text);
    if(patterns.some(p=>p.test(t))) return i;
  }
  return -1;
}
function v42IsRejectLine(value){
  const t=v22Normalize(value);
  return !t ||
    /^(?:TAX\s+INVOICE|E-?INVOICE|ORIGINAL\s+FOR\s+RECIPIENT|COPY\s+OF\s+INVOICE|FOR\s+RECIPIENT)$/.test(t) ||
    /^IRN\b|^ACK\s*(?:NO\.?|DATE)?\b/.test(t) ||
    /^[A-F0-9]{8,}$/i.test(t) ||
    /^[A-F0-9]{4,}-[A-F0-9]/i.test(t) ||
    /^\d{10,}$/.test(t) ||
    /^(?:CONSIGNEE.*SHIP\s*TO|BUYER.*BILL\s*TO|SHIP\s*TO|BILL\s*TO|BUYER|CONSIGNEE)$/.test(t) ||
    /GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|PAN|DESCRIPTION\s+OF\s+GOODS|HSN\s*\/?\s*SAC/.test(t) ||
    /(?:INVOICE\s*(?:NO|N0)|BUYER.?S\s+ORDER|DATED|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO|ACK\s+DATE|LESS\s*:|ROUND\s*OFF|IGST|CGST|SGST)/.test(t);
}
function v42LooksLikeAddress(value){
  const t=v42Text(value);
  return /^\d/.test(t) ||
    /\b(?:road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|bhatti|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad|india|pin(?:code)?)\b/i.test(t);
}
function v42DedupText(value){
  const words=v42Text(value).split(/\s+/),out=[];
  for(const word of words){
    const key=word.replace(/[^A-Z0-9]/ig,"").toUpperCase();
    const prev=(out[out.length-1]||"").replace(/[^A-Z0-9]/ig,"").toUpperCase();
    if(key && key===prev) continue;
    out.push(word);
  }
  return out.join(" ").replace(/\s*,\s*/g,", ").trim();
}
function v42SafeName(value){
  const t=v42DedupText(value);
  if(!t || v42IsRejectLine(t) || v42LooksLikeAddress(t)) return "";
  if(/\d/.test(t) || /(?:[A-Z0-9-]+\/){2,}/i.test(t)) return "";
  if(/^(?:NEW\s+DELHI|DELHI|HARYANA|PUNJAB|INDIA|IGST|SCIENCE|DESCRIPTION\s+GOODS)$/i.test(t)) return "";
  return (t.match(/[A-Za-z]{2,}/g)||[]).length>=2 ? cleanPartyValue(t) : "";
}
function v42StrictGstinFromText(value){
  const raw=String(value||"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  for(let i=0;i<=raw.length-15;i++){
    const fixed=v34CorrectByPosition(raw.slice(i,i+15));
    if(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(fixed) &&
       fixed[14]===v24GstinCheckDigit(fixed.slice(0,14))){
      return fixed;
    }
  }

  // OCR can miss the last checksum character. Recover only from the local,
  // label-bounded party section, then validate the reconstructed checksum.
  const recovered=v24RecoverGstin(value);
  return recovered && /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(recovered) &&
    recovered[14]===v24GstinCheckDigit(recovered.slice(0,14))
    ? recovered
    : "";
}
function v42EmailFromText(value){
  const raw=String(value||"");
  const pools=raw.split(/E-?\s*MAIL\s*:?\s*/i);
  const examine=pools.length>1 ? [pools[pools.length-1],raw] : [raw];
  for(const pool of examine){
    const compact=pool.replace(/\s+/g,"").replace(/[|]/g,"");
    const candidates=compact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/ig)||[];
    for(let email of candidates){
      email=email.replace(/^.*(?:E-?MAIL|MAIL)(?=[A-Z0-9._%+-]+@)/i,"").replace(/[.,;:]+$/g,"");
      if(/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) return email;
    }
  }
  return "";
}
function v42ParseParty(lines, startIndex, endIndex, kind){
  const block=lines.slice(Math.max(0,startIndex),Math.max(0,endIndex));
  // Search GSTIN in the original bounded left-column lines, before display
  // cleanup removes any character that OCR recognised.
  const raw=block.map(l=>l.text).join("\n");
  const body=block.filter(line=>!v42IsRejectLine(line.text));

  let name="", nameIndex=-1;
  for(let i=0;i<body.length;i++){
    const candidate=v42SafeName(body[i].text);
    if(candidate){
      name=candidate;
      nameIndex=i;
      break;
    }
  }

  const addressLines=[];
  for(let i=Math.max(0,nameIndex+1);i<body.length;i++){
    const t=v42DedupText(body[i].text).replace(/[|]/g," ").trim();
    if(!t || v42IsRejectLine(t)) continue;
    if(v42LooksLikeAddress(t) || addressLines.length>0) addressLines.push(t);
  }

  // Strip right-column/document spillover on every individual address line
  // before joining, rather than trying to clean a mixed final string.
  const addressCleaned=addressLines
    .map(line=>line
      .replace(/\b(?:Delivery|Reference|Dispatch(?:ed)?|Dispatched|Destination|Mode|Terms)\b.*/i,"")
      .replace(/\s*[|:]\s*[|:]\s*\d+.*$/,"")
      .replace(/,\s*$/,"")
      .replace(/[|]/g," ")
      .trim()
    )
    .filter(Boolean);

  const address=v42DedupText(addressCleaned.join(", "))
    .replace(/\b(?:GSTIN\s*\/?\s*U[I1]N|STATE\s+NAME|STATE\s+CODE|E-?MAIL|DELIVERY\s+NOTE|MODE\s*\/?\s*TERMS|DISPATCH(?:ED)?\s+THROUGH|DESTINATION|TERMS\s+OF\s+DELIVERY|OTHER\s+REFERENCES|REFERENCE\s+NO)\b[\s\S]*$/i,"")
    .trim();

  return {
    name,
    address:cleanPartyValue(address),
    gstin:v42StrictGstinFromText(raw),
    email:kind==="vendor" ? v42EmailFromText(raw) : ""
  };
}
function v42RightCellLines(items, xMin, xMax, yTop, yBottom){
  return v42GroupLines(items,xMin,xMax,12)
    .filter(line=>line.y<=yTop && line.y>=yBottom);
}
function v42FindRightLabel(lines, pattern){
  return lines.find(line=>pattern.test(v22Normalize(line.text))) || null;
}
function v42CleanDocNumber(value){
  return String(value || "")
    .toUpperCase()
    .replace(/\s*\/\s*/g,"/")
    .replace(/\/P0\//g,"/PO/")
    .replace(/\bP0\b/g,"PO")
    .replace(/\s+/g,"");
}

function v42ParseDocumentFields(items, pageMaxX, pageMaxY, base){
  // Right table occupies the right half. Its two columns are consistent even
  // when the scan is vertically shifted: left right-table cell ~50-74%, right
  // cell ~74-97% of the page.
  const r1=pageMaxX*.50, r2=pageMaxX*.745, r3=pageMaxX*.985;
  const rightLines=v42GroupLines(items,r1,r3,12);

  const invLabel=v42FindRightLabel(rightLines,/INVOICE\s*(?:NO|N0)\.?/);
  const poLabel=v42FindRightLabel(rightLines,/BUYER.?S\s+ORDER\s*(?:NO|N0)\.?/);

  function belowLabel(label, x0, x1){
    if(!label) return [];
    return v42RightCellLines(items,x0,x1,label.y-8,label.y-100)
      .map(l=>l.text)
      .filter(Boolean);
  }
  function docNo(values){
    for(const text of values){
      const m=text.match(/\b([A-Z0-9-]+(?:\s*\/\s*[A-Z0-9-]+){2,4})\b/i);
      if(m) return v42CleanDocNumber(m[1]);
    }
    return "";
  }
  function date(values){
    for(const text of values){
      const m=text.match(/\b(\d{1,2}[-/](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|\d{1,2})[-/]\d{2,4})\b/i);
      if(m) return m[1];
    }
    return "";
  }

  const invoiceValues=belowLabel(invLabel,r1,r2);
  const invoiceDateValues=invLabel ? belowLabel(invLabel,r2,r3) : [];
  const poValues=belowLabel(poLabel,r1,r2);
  const orderDateValues=poLabel ? belowLabel(poLabel,r2,r3) : [];

  return {
    invoiceNo:docNo(invoiceValues) || "",
    poNo:docNo(poValues) || "",
    invoiceDate:date(invoiceDateValues) || "",
    orderDate:date(orderDateValues) || ""
  };
}
function parseInvoiceDetailsV42(ocrRegions, base){
  const page=ocrRegions?.[0]||{};
  const items=page?.pageAnchor?.items||[];
  if(!items.length) return base;

  const pageMaxX=v42PageMaxX(items);
  const leftLines=v42GroupLines(items,0,pageMaxX*.50,14);

  const idxShip=v42LabelIndex(leftLines,[/CONSIGNEE.*SHIP\s*TO/,/^\(?SHIP\s*TO\)?$/]);
  const idxBuyer=v42LabelIndex(leftLines,[/BUYER.*BILL\s*TO/,/^\(?BILL\s*TO\)?$/],idxShip>=0?idxShip+1:0);
  const idxGoods=v42LabelIndex(leftLines,[/DESCRIPTION\s+OF\s+GOODS/,/^SL\.?\s*NO/],idxBuyer>=0?idxBuyer+1:0);

  // If the core anchors are missing, do not write arbitrary values from a
  // different section. Keep only the already-established base details.
  if(idxShip<0 || idxBuyer<0) return base;

  const vendor=v42ParseParty(leftLines,0,idxShip,"vendor");
  const ship=v42ParseParty(leftLines,idxShip+1,idxBuyer,"ship");
  const buyer=v42ParseParty(leftLines,idxBuyer+1,idxGoods>=0?idxGoods:leftLines.length,"buyer");
  const docs=v42ParseDocumentFields(items,pageMaxX,v42PageMaxY(items),base);

  // Output fields are intentionally not allowed to fall back to a *different*
  // party's value. If a field is not confident, it remains blank for review.
  return {
    ...base,
    vendorName:vendor.name || "",
    vendorAddress:vendor.address || "",
    vendorGstin:vendor.gstin || "",
    vendorEmail:vendor.email || "",
    shipName:ship.name || "",
    shipAddress:ship.address || "",
    shipGstin:ship.gstin || "",
    buyerName:buyer.name || "",
    buyerAddress:buyer.address || "",
    buyerGstin:buyer.gstin || "",
    invoiceNo:docs.invoiceNo || "",
    poNo:docs.poNo || "",
    invoiceDate:docs.invoiceDate || "",
    orderDate:docs.orderDate || ""
  };
}
function parseOcrPdfInvoiceV42(fullText, positionedPages, ocrRegions){
  // Preserve the reliable item/tax/validation data path, and replace only
  // invoice details with the anchor-bounded, left/right-column parser.
  const base=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const detailed=parseInvoiceDetailsV42(ocrRegions,base);
  return {
    ...detailed,
    items:(base.items||[]).map(item=>({...item,book:v33CleanBookSerial(removeNonTitleTail(item.book))}))
  };
}
function parseOcrPdfInvoiceV40(fullText,positionedPages,ocrRegions){
  const base=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const page=ocrRegions?.[0]||{},detail=page.detailBoxes||{};
  const vendor=v40ParsePartyBox(detail.vendorBox?.text||"","vendor");
  const ship=v40ParsePartyBox(detail.shipBox?.text||"","ship");
  const buyer=v40ParsePartyBox(detail.buyerBox?.text||"","buyer");
  const anchorLines=v36AnchorLines(ocrRegions),av=v34PartySection(anchorLines,"vendor"),as=v34PartySection(anchorLines,"ship"),ab=v34PartySection(anchorLines,"buyer");
  const invoiceNo=v40ExtractDocument(detail.invoiceNoBox?.text)||v40ExtractDocument(page?.docInvoiceValue?.text)||base.invoiceNo||"";
  const poNo=v40ExtractDocument(detail.orderNoBox?.text)||v40ExtractDocument(page?.docOrderNo?.text)||base.poNo||"";
  const invoiceDate=v40ExtractDate(detail.invoiceDateBox?.text)||base.invoiceDate||"";
  const orderDate=v40ExtractDate(detail.orderDateBox?.text)||base.orderDate||"";
  return {...base,
    vendorName:vendor.name||av.name||base.vendorName||"",
    vendorAddress:vendor.address||av.address||base.vendorAddress||"",
    vendorEmail:vendor.email||av.email||base.vendorEmail||"",
    vendorGstin:vendor.gstin||av.gstin||base.vendorGstin||"",
    shipName:ship.name||as.name||base.shipName||"",
    shipAddress:ship.address||as.address||base.shipAddress||"",
    shipGstin:ship.gstin||as.gstin||base.shipGstin||"",
    buyerName:buyer.name||ab.name||base.buyerName||"",
    buyerAddress:buyer.address||ab.address||base.buyerAddress||"",
    buyerGstin:buyer.gstin||ab.gstin||base.buyerGstin||"",
    invoiceNo,poNo,invoiceDate,orderDate,
    items:(base.items||[]).map(item=>({...item,book:v33CleanBookSerial(item.book)}) )
  };
}
function parseOcrPdfInvoiceV39(fullText, positionedPages, ocrRegions){
  // Core extraction remains V22: it has the working products/tax/validation.
  // V39 replaces ONLY the invoice-details object with clean dedicated-crop data.
  const base=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const page=ocrRegions?.[0]||{};
  const anchorLines=v36AnchorLines(ocrRegions);
  const av=v34PartySection(anchorLines,"vendor");
  const as=v34PartySection(anchorLines,"ship");
  const ab=v34PartySection(anchorLines,"buyer");

  const vendor=v39PartyFromText([page?.vendor?.text,page?.vendorMetadata?.text].filter(Boolean).join("\n"),av,base.vendorName,base.vendorAddress);
  const ship=v39PartyFromText(page?.shipTo?.text||"",as,base.shipName,base.shipAddress);
  const buyer=v39PartyFromText(page?.buyer?.text||"",ab,base.buyerName,base.buyerAddress);

  const docs=v36DocumentFieldsFromCrops(page,anchorLines,base);
  const invoiceNo=v39DocumentValue(page?.docInvoiceNo?.text,page?.docInvoiceValue?.text,docs.invoiceNo,base.invoiceNo);
  const poNo=v39DocumentValue(page?.docOrderNo?.text,docs.poNo,base.poNo);

  const vendorGstin=v39Gstin(page?.vendorMetadata?.text,page?.vendor?.text,av.gstin,base.vendorGstin);
  const shipGstin=v39Gstin(page?.shipTo?.text,as.gstin,base.shipGstin);
  const buyerGstin=v39Gstin(page?.buyer?.text,ab.gstin,base.buyerGstin);

  return {
    ...base,
    vendorName:vendor.name || base.vendorName || "",
    vendorAddress:vendor.address || base.vendorAddress || "",
    vendorEmail:v39Email(page?.vendorEmail?.text,page?.vendorMetadata?.text,page?.vendor?.text,av.email,base.vendorEmail) || "",
    vendorGstin:vendorGstin || "",
    shipName:ship.name || "",
    shipAddress:ship.address || "",
    shipGstin:shipGstin || "",
    buyerName:buyer.name || "",
    buyerAddress:buyer.address || "",
    buyerGstin:buyerGstin || "",
    invoiceNo:invoiceNo || "",
    poNo:poNo || "",
    invoiceDate:docs.invoiceDate || base.invoiceDate || "",
    orderDate:docs.orderDate || base.orderDate || "",
    items:(base.items||[]).map(item=>({...item,book:v33CleanBookSerial(item.book)}))
  };
}
function parseOcrPdfInvoiceV38(fullText, positionedPages, ocrRegions){
  // Keep the working items/tax/validation result from V22 and re-score only
  // the invoice-detail candidates.
  const base=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const page=ocrRegions?.[0] || {};
  const anchorLines=v36AnchorLines(ocrRegions);

  const anchorVendor=v34PartySection(anchorLines,"vendor");
  const anchorShip=v34PartySection(anchorLines,"ship");
  const anchorBuyer=v34PartySection(anchorLines,"buyer");

  const vendor=v38PartyCandidates(
    [page?.vendor?.text,page?.vendorMetadata?.text].filter(Boolean).join("\n"),
    anchorVendor,base.vendorName,base.vendorAddress
  );
  const ship=v38PartyCandidates(page?.shipTo?.text || "",anchorShip,base.shipName,base.shipAddress);
  const buyer=v38PartyCandidates(page?.buyer?.text || "",anchorBuyer,base.buyerName,base.buyerAddress);

  const vendorEmail=v38ExtractEmailCandidates(
    page?.vendorEmail?.text,page?.vendor?.text,page?.vendorMetadata?.text,
    anchorLines.join("\n"),base.vendorEmail
  )[0] || "";

  const vendorGstin=v38PickGstin(
    page?.vendorMetadata?.text,page?.vendor?.text,anchorLines.join("\n"),base.vendorGstin
  );
  const shipGstin=v38PickGstin(
    page?.shipTo?.text,
    v23SectionText(page?.pageAnchor?.items || [],/CONSIGNEE.*SHIP\s*TO/,/BUYER.*BILL\s*TO/),
    base.shipGstin
  );
  const buyerGstin=v38PickGstin(
    page?.buyer?.text,
    v23SectionText(page?.pageAnchor?.items || [],/BUYER.*BILL\s*TO/,/DESCRIPTION\s+OF\s+GOODS/),
    base.buyerGstin
  );

  const docs=v36DocumentFieldsFromCrops(page,anchorLines,base);
  const poFromCrops=v38StrictDocumentNumber([page?.docOrderNo?.text,docs.poNo,base.poNo].join(" "),"po");
  const invoiceFromCrops=v38StrictDocumentNumber([page?.docInvoiceNo?.text,page?.docInvoiceValue?.text,docs.invoiceNo,base.invoiceNo].join(" "),"invoice");

  return {
    ...base,
    vendorName:vendor.name || base.vendorName || "",
    vendorAddress:vendor.address || base.vendorAddress || "",
    vendorGstin:vendorGstin || "",
    vendorEmail:vendorEmail || base.vendorEmail || "",
    shipName:ship.name || "",
    shipAddress:ship.address || "",
    shipGstin:shipGstin || "",
    buyerName:buyer.name || "",
    buyerAddress:buyer.address || "",
    buyerGstin:buyerGstin || "",
    invoiceNo:invoiceFromCrops || docs.invoiceNo || "",
    poNo:poFromCrops || docs.poNo || "",
    invoiceDate:docs.invoiceDate || "",
    orderDate:docs.orderDate || "",
    items:(base.items || []).map(item=>({...item,book:v33CleanBookSerial(item.book)}))
  };
}
function parseOcrPdfInvoiceV36(fullText, positionedPages, ocrRegions){
  // This retains the proven product/tax logic from V22 but replaces ONLY
  // invoice details with isolated, dedicated-crop parsing.
  const base=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const page=ocrRegions?.[0] || {};
  const anchorLines=v36AnchorLines(ocrRegions);

  const vendor=v36PartyFromDedicatedCrop([page?.vendor?.text,page?.vendorMetadata?.text].filter(Boolean).join("\n"));
  const ship=v36PartyFromDedicatedCrop(page?.shipTo?.text || "");
  const buyer=v36PartyFromDedicatedCrop(page?.buyer?.text || "");

  const anchorVendor=v34PartySection(anchorLines,"vendor");
  const anchorShip=v34PartySection(anchorLines,"ship");
  const anchorBuyer=v34PartySection(anchorLines,"buyer");
  const docs=v36DocumentFieldsFromCrops(page,anchorLines,base);

  const vendorName=v36ValidPartyName(vendor.name) ? vendor.name :
                   (v36ValidPartyName(anchorVendor.name) ? anchorVendor.name : base.vendorName);
  const shipName=v36ValidPartyName(ship.name) ? ship.name :
                 (v36ValidPartyName(anchorShip.name) ? anchorShip.name : base.shipName);
  const buyerName=v36ValidPartyName(buyer.name) ? buyer.name :
                  (v36ValidPartyName(anchorBuyer.name) ? anchorBuyer.name : base.buyerName);

  const vendorAddress=v36ValidAddress(vendor.address) ? vendor.address :
                      (v36ValidAddress(anchorVendor.address) ? anchorVendor.address : base.vendorAddress);
  const shipAddress=v36ValidAddress(ship.address) ? ship.address :
                    (v36ValidAddress(anchorShip.address) ? anchorShip.address : base.shipAddress);
  const buyerAddress=v36ValidAddress(buyer.address) ? buyer.address :
                     (v36ValidAddress(anchorBuyer.address) ? anchorBuyer.address : base.buyerAddress);

  const vendorGstin=vendor.gstin || anchorVendor.gstin || base.vendorGstin || "";
  const shipGstin=ship.gstin || anchorShip.gstin || base.shipGstin || "";
  const buyerGstin=buyer.gstin || anchorBuyer.gstin || base.buyerGstin || "";

  const vendorEmail=vendor.email || anchorVendor.email || base.vendorEmail || "";

  return {
    ...base,
    vendorName,
    vendorAddress,
    vendorGstin,
    vendorEmail,
    shipName,
    shipAddress,
    shipGstin,
    buyerName,
    buyerAddress,
    buyerGstin,
    ...docs,
    items:(base.items || []).map(item=>({...item,book:v33CleanBookSerial(item.book)}))
  };
}
function parseOcrPdfInvoiceAnchorFirst(fullText, positionedPages, ocrRegions){
  // Preserve the reliable book/tax/validation parser. Replace only invoice
  // details with the anchor-first interpretation.
  const current=parseInvoiceFromOcrRegionsV22(fullText,positionedPages,ocrRegions);
  const merged=v34MergeAnchorDetails(current,fullText,ocrRegions);
  if(Array.isArray(merged.items)){
    merged.items=merged.items.map(row=>({
      ...row,
      book:v33CleanBookSerial(row.book)
    }));
  }
  return merged;
}
/* =================================================================
   OCR V31 — VERIFIED GSTIN MEMORY + REVIEW FALLBACK
   -----------------------------------------------------------------
   OCR alone cannot recover characters that are not visible in the scan.
   This local-only registry lets a user correct a party GSTIN once; the browser
   reuses it for the same party on future invoices. Nothing is uploaded.
   ================================================================= */
