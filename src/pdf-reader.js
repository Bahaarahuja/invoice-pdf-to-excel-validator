async function extractPdfTextLayer(file){
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({data}).promise;

  const rawPages = [];
  const layoutPages = [];
  const positionedPages = [];

  for(let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++){
    show(`Checking embedded PDF text: page ${pageNumber} of ${pdf.numPages}...`);
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();

    const items = content.items
      .filter(item => String(item.str || "").trim())
      .map(item => ({
        text: String(item.str || "").trim(),
        x: item.transform?.[4] ?? 0,
        y: item.transform?.[5] ?? 0,
        width: item.width ?? 0,
        height: item.height ?? 0
      }));

    positionedPages.push(items);
    rawPages.push(items.map(item => item.text).join(" "));

    const linesByY = new Map();
    for(const item of items){
      const y = Math.round(item.y * 2) / 2;
      if(!linesByY.has(y)) linesByY.set(y, []);
      linesByY.get(y).push(item);
    }

    layoutPages.push(
      [...linesByY.entries()]
        .sort((a,b) => b[0] - a[0])
        .map(([,parts]) => parts.sort((a,b)=>a.x-b.x).map(part=>part.text).join(" ").replace(/\s+/g," ").trim())
        .filter(Boolean)
        .join("\n")
    );
  }

  return {
    raw: rawPages.join("\n"),
    layout: layoutPages.join("\n"),
    positionedPages,
    pdf
  };
}

async function renderPdfPageToCanvas(page, scale = 3.2){
  const viewport = page.getViewport({scale});
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);

  const context = canvas.getContext("2d", {willReadFrequently:true});
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({canvasContext:context, viewport}).promise;
  return canvas;
}

function preprocessForOcr(sourceCanvas){
  /*
    Canvas-based preprocessing for browser-only OCR:
    - preserves exact dimensions (so no coordinate drift)
    - grayscale
    - local contrast approximation
    - adaptive-ish threshold based on nearby sampled luminance
    This is a browser-safe alternative to OpenCV/Leptonica.
  */
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,sourceCanvas?.width||1);
  canvas.height=Math.max(1,sourceCanvas?.height||1);
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  if(!sourceCanvas || sourceCanvas.width<1 || sourceCanvas.height<1) return canvas;
  ctx.drawImage(sourceCanvas,0,0);

  const image=ctx.getImageData(0,0,canvas.width,canvas.height);
  const d=image.data, w=canvas.width, h=canvas.height;
  const gray=new Uint8ClampedArray(w*h);
  for(let i=0,p=0;i<d.length;i+=4,p++){
    gray[p]=Math.round(.299*d[i]+.587*d[i+1]+.114*d[i+2]);
  }

  // One sparse local-background pass: fast enough in-browser even on large
  // rendered invoice pages. Keeps thin characters more reliably than a
  // global hard cutoff.
  const step=Math.max(8,Math.floor(Math.min(w,h)/120));
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++){
      const p=y*w+x;
      let sum=0,count=0;
      for(let yy=Math.max(0,y-step);yy<=Math.min(h-1,y+step);yy+=step){
        for(let xx=Math.max(0,x-step);xx<=Math.min(w-1,x+step);xx+=step){
          sum+=gray[yy*w+xx]; count++;
        }
      }
      const local=sum/Math.max(1,count);
      const threshold=Math.max(110,Math.min(220,local-18));
      const out=gray[p] < threshold ? 0 : 255;
      const i=p*4;
      d[i]=d[i+1]=d[i+2]=out;
      d[i+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

function normalizeOcrToken(token){
  /*
    Conservative cleanup for common OCR label errors. Do not globally replace
    characters in invoice numbers, ISBNs, GSTINs, or amounts because that can
    damage correct identifiers.
  */
  let text = String(token || "").trim();
  text = text
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");

  const upper = text.toUpperCase();
  const labels = {
    "HSN/SAC":"HSN/SAC",
    "HSN/SAC.":"HSN/SAC",
    "QUANTITY":"Quantity",
    "QUANT1TY":"Quantity",
    "QTY":"Quantity",
    "RATE":"Rate",
    "AM0UNT":"Amount",
    "AMOUNT":"Amount",
    "CG5T":"CGST",
    "CGST":"CGST",
    "SG5T":"SGST",
    "SGST":"SGST",
    "IG5T":"IGST",
    "IGST":"IGST",
    "INVOICE":"Invoice",
    "DATED":"Dated",
    "GSTIN/UIN":"GSTIN/UIN",
    "GSTIN/U1N":"GSTIN/UIN",
    "ISBN":"ISBN"
  };

  return labels[upper] || text;
}

function ocrWordsToPositionedItems(words, canvasHeight){
  /*
    Tesseract uses top-left origin; rest of app uses PDF-like upward y.
  */
  return (words || [])
    .filter(word => String(word.text || "").trim() && Number(word.confidence || 0) >= 35)
    .map(word => ({
      text: normalizeOcrToken(word.text),
      x: Number(word.bbox?.x0 || 0),
      y: canvasHeight - Number(word.bbox?.y0 || 0),
      width: Math.max(1, Number(word.bbox?.x1 || 0) - Number(word.bbox?.x0 || 0)),
      height: Math.max(1, Number(word.bbox?.y1 || 0) - Number(word.bbox?.y0 || 0)),
      confidence: Number(word.confidence || 0)
    }));
}

function buildTextFromPositioned(items){
  const groups = new Map();
  for(const item of items || []){
    // OCR y coordinates vary slightly across a visual row, so use larger bins.
    const y = Math.round((item.y || 0) / 8) * 8;
    if(!groups.has(y)) groups.set(y, []);
    groups.get(y).push(item);
  }

  return [...groups.entries()]
    .sort((a,b) => b[0] - a[0])
    .map(([,parts]) => parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" "))
    .join("\n");
}

function hasInvoiceAnchors(text){
  const normalized = String(text || "").toUpperCase().replace(/\s+/g," ");
  const anchors = [
    /TAX\s+INVOICE/,
    /INVOICE\s*NO/,
    /GSTIN/,
    /BUYER.{0,12}(ORDER|BILL)/,
    /DESCRIPTION\s+OF\s+GOODS/,
    /HSN\s*\/?\s*SAC/
  ];
  return anchors.filter(pattern => pattern.test(normalized)).length >= 2;
}

function cropCanvas(source, rect){
  /*
    Defensive crop: OCR anchor coordinates can occasionally fall just outside
    a rendered page. Clamp every boundary and always return a 1×1 white canvas
    instead of calling drawImage with a zero-sized source rectangle.
  */
  const pageW = Math.max(1, Number(source?.width || 1));
  const pageH = Math.max(1, Number(source?.height || 1));
  const r = rect || {x:0, y:0, w:1, h:1};

  const rx = Math.max(0, Math.min(1, Number.isFinite(Number(r.x)) ? Number(r.x) : 0));
  const ry = Math.max(0, Math.min(1, Number.isFinite(Number(r.y)) ? Number(r.y) : 0));
  const rw = Math.max(0.002, Math.min(1-rx, Number.isFinite(Number(r.w)) ? Number(r.w) : 1));
  const rh = Math.max(0.002, Math.min(1-ry, Number.isFinite(Number(r.h)) ? Number(r.h) : 1));

  const x = Math.max(0, Math.min(pageW-1, Math.floor(pageW * rx)));
  const y = Math.max(0, Math.min(pageH-1, Math.floor(pageH * ry)));
  const x2 = Math.max(x+1, Math.min(pageW, Math.ceil(pageW * (rx+rw))));
  const y2 = Math.max(y+1, Math.min(pageH, Math.ceil(pageH * (ry+rh))));
  const width = Math.max(1, x2-x);
  const height = Math.max(1, y2-y);

  const cropped = document.createElement("canvas");
  cropped.width = width;
  cropped.height = height;
  const ctx = cropped.getContext("2d", {willReadFrequently:true});
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  // Only draw when source genuinely has drawable pixels.
  if(source && source.width > 0 && source.height > 0){
    ctx.drawImage(source, x, y, width, height, 0, 0, width, height);
  }
  return {canvas:cropped, x, y, width, height};
}

function ocrCropWordsToPageItems(words, crop, pageHeight){
  return (words || [])
    .filter(word => String(word.text || "").trim() && Number(word.confidence || 0) >= 25)
    .map(word => ({
      text: normalizeOcrToken(word.text),
      x: crop.x + Number(word.bbox?.x0 || 0),
      y: pageHeight - (crop.y + Number(word.bbox?.y0 || 0)),
      width: Math.max(1, Number(word.bbox?.x1 || 0) - Number(word.bbox?.x0 || 0)),
      height: Math.max(1, Number(word.bbox?.y1 || 0) - Number(word.bbox?.y0 || 0)),
      confidence: Number(word.confidence || 0)
    }));
}

function visualLinesFromItems(items, bucket=9){
  const groups = new Map();
  for(const item of items || []){
    const y = Math.round((item.y || 0) / bucket) * bucket;
    if(!groups.has(y)) groups.set(y, []);
    groups.get(y).push(item);
  }
  return [...groups.entries()]
    .sort((a,b)=>b[0]-a[0])
    .map(([,parts]) => parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim())
    .filter(Boolean);
}

function cleanOcrRegionText(value){
  return String(value || "")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[|!]/g, "I")
    .replace(/\bG5TIN\b/gi, "GSTIN")
    .replace(/\bU1N\b/gi, "UIN")
    .replace(/\bN0\.\b/gi, "No.")
    .replace(/\s+/g, " ")
    .trim();
}

function firstRegexValue(text, patterns){
  for(const pattern of patterns){
    const m = text.match(pattern);
    if(m?.[1]) return cleanOcrRegionText(m[1]);
  }
  return "";
}

function tidyOcrLine(value){
  return String(value || "")
    .replace(/[|!]/g, "I")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[“”‘’`"]/g, "")
    .replace(/^\s*['.,;:]+|['.,;:]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanPartyValue(value){
  return clean(
    String(value || "")
      .replace(/[“”‘’`"]/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*,\s*/g, ", ")
      .replace(/,\s*,+/g, ",")
      .replace(/^[,.;:\s]+|[,.;:\s]+$/g, "")
  );
}
function looksLikeAddressStart(line){
  const t = tidyOcrLine(line);
  return (
    /^\d/.test(t) ||
    /\b(?:road|rd\.?|street|st\.?|estate|industrial|area|phase|sector|plot|house|building|complex|village|nagar|marg|lane|near|rai|sonipat|delhi|haryana|punjab|mumbai|kolkata|bengaluru|bangalore|chennai|hyderabad)\b/i.test(t)
  );
}

function looksLikeMetadata(line){
  const t = tidyOcrLine(line);
  return (
    /GSTIN\s*\/?\s*U[I1]N/i.test(t) ||
    /^STATE\s+NAME/i.test(t) ||
    /^E-?MAIL/i.test(t)
  );
}

function isSectionLabel(line){
  const t = normalizeOcrLabel(line);
  return (
    /CONSIGNEE/.test(t) ||
    /SHIP\s*TO/.test(t) ||
    /BUYER.*BILL\s*TO/.test(t) ||
    /DESCRIPTION\s+OF\s+GOODS/.test(t) ||
    /^SL\b/.test(t) ||
    /HSN\s*\/?\s*SAC/.test(t)
  );
}

function isLikelyPartyName(line){
  const t = cleanPartyValue(line);
  if(!t) return false;

  const normalized = normalizeOcrLabel(t);
  if(
    isSectionLabel(t) ||
    looksLikeAddressStart(t) ||
    looksLikeMetadata(t) ||
    /(?:DESCRIPTION OF GOODS|HSN\/SAC|QUANTITY|RATE|AMOUNT|GST RATE|SL NO|STATE NAME)/i.test(normalized)
  ) return false;

  if(t.replace(/[^A-Za-z]/g, "").length < 5) return false;
  if(!/[A-Za-z]{2,}/.test(t)) return false;
  return true;
}

function removeOcrLeadingMarker(value){
  return cleanPartyValue(
    String(value || "")
      // OCR sometimes reads the preceding serial/border as “1,” or “I,”.
      .replace(/^\s*(?:1|I|L)\s*,\s*(?=\d{1,5}[-\s])/i, "")
  );
}

function gstinShapeScore(value){
  const s = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(s.length !== 15) return -999;

  let score = 0;
  // State code: two digits.
  for(const i of [0,1]) if(/\d/.test(s[i])) score += 3;
  // PAN pattern: AAAAA9999A
  for(const i of [2,3,4,5,6,11]) if(/[A-Z]/.test(s[i])) score += 2;
  for(const i of [7,8,9,10]) if(/\d/.test(s[i])) score += 2;
  // GSTIN standard has Z at position 14 (index 13).
  if(s[13] === "Z") score += 4;
  if(/[A-Z0-9]/.test(s[12])) score += 1;
  if(/[A-Z0-9]/.test(s[14])) score += 1;
  return score;
}

function normalizeGstinCharacters(value){
  const chars = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g,"").split("");
  if(chars.length !== 15) return chars.join("");

  // Only correct OCR confusions where the GSTIN format tells us the expected type.
  for(const i of [0,1,7,8,9,10]){
    if(chars[i] === "O") chars[i] = "0";
    if(chars[i] === "I" || chars[i] === "L") chars[i] = "1";
  }
  for(const i of [2,3,4,5,6,11]){
    if(chars[i] === "0") chars[i] = "O";
    if(chars[i] === "1") chars[i] = "I";
  }
  if(chars[13] === "2") chars[13] = "Z";
  return chars.join("");
}

function normalizeGstinOcr(value){
  /*
    OCR can insert a stray character into a GSTIN. Test contiguous 15-character
    candidates and candidates formed by deleting one extra character, then select
    the one best matching the generic GSTIN shape.
  */
  const raw = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(!raw) return "";

  const candidates = new Set();
  if(raw.length === 15) candidates.add(raw);

  for(let start=0; start<=Math.max(0, raw.length-15); start++){
    candidates.add(raw.slice(start,start+15));
  }

  if(raw.length === 16){
    for(let remove=0; remove<raw.length; remove++){
      candidates.add(raw.slice(0,remove)+raw.slice(remove+1));
    }
  }

  let best = "";
  let bestScore = -Infinity;
  for(const candidate of candidates){
    if(candidate.length !== 15) continue;
    const cleaned = normalizeGstinCharacters(candidate);
    const score = gstinShapeScore(cleaned);
    if(score > bestScore){
      best = cleaned;
      bestScore = score;
    }
  }
  return bestScore >= 20 ? best : normalizeGstinCharacters(raw.slice(0,15));
}

function stripPartyTrailingNoise(value){
  return cleanPartyValue(
    String(value || "")
      .replace(/\b(?:STATE\s*,?\s*[1I]\s*NAME.*|HSN\s*\/?\s*SAC.*|DESCRIPTION\s+OF\s+GOODS.*|SL\s*(?:NO)?\.?.*)$/i, "")
      .replace(/^\s*[IIL]\s+(?=[A-Z])/i, "")
  );
}

function parsePartyCrop(cropText, kind){
  /*
    One crop = one party box.
    Keep GSTIN/email metadata long enough to extract it, then exclude metadata
    from name/address. Cut address at state/HSN/goods leakage.
  */
  const rawLines = String(cropText || "")
    .split(/\n/)
    .map(tidyOcrLine)
    .filter(Boolean);

  const lines = rawLines.filter(line => {
    const u = normalizeOcrLabel(line);
    return !(
      /CONSIGNEE.*SHIP\s*TO/.test(u) ||
      /BUYER.*BILL\s*TO/.test(u) ||
      /DESCRIPTION\s+OF\s+GOODS/.test(u) ||
      /^SL\s*(?:NO)?/.test(u) ||
      /^GST\s*RATE/.test(u)
    );
  });

  const allText = lines.join("\n");

  const gstin = normalizeGstinOcr(firstRegexValue(allText, [
    /GSTIN\s*\/?\s*U[I1]N\s*:?\s*([0-9A-Z]{14,16})/i,
    /\b([0-9A-Z]{15})\b/i
  ]));

  const email = cleanPartyValue(firstRegexValue(allText, [
    /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i
  ]));

  const metadataStart = lines.findIndex(line =>
    looksLikeMetadata(line) || /^STATE\s+NAME/i.test(normalizeOcrLabel(line))
  );

  const preMetadata = (metadataStart >= 0 ? lines.slice(0, metadataStart) : lines)
    .filter(line => !isSectionLabel(line))
    .filter(line => !/^(?:STATE\s+NAME|GSTIN\s*\/?\s*U[I1]N|E-?MAIL)/i.test(normalizeOcrLabel(line)))
    .map(removeOcrLeadingMarker)
    .map(stripPartyTrailingNoise)
    .filter(Boolean);

  let nameLines = [];
  let addressLines = [];
  let addressStarted = false;

  for(const line of preMetadata){
    if(!addressStarted && looksLikeAddressStart(line)){
      addressStarted = true;
    }

    if(addressStarted){
      addressLines.push(line);
    } else if(isLikelyPartyName(line)){
      nameLines.push(line);
    }
  }

  return {
    name: cleanPartyValue(nameLines.join(" ")),
    address: stripPartyTrailingNoise(addressLines.join(", ")),
    gstin,
    email,
    kind
  };
}

function nonLabelValueLines(cropText){
  return String(cropText || "")
    .split(/\n/)
    .map(tidyOcrLine)
    .filter(Boolean)
    .filter(line => !/^(?:INVOICE\s*(?:NO|N0)\.?|BUYER.?S\s+ORDER\s*(?:NO|N0)\.?|DATED|DELIVERY NOTE|MODE\/TERMS.*|REFERENCE.*|OTHER REFERENCES)$/i.test(line));
}

function extractFirstPattern(cropText, patterns){
  const text = String(cropText || "").replace(/\s+/g, " ");
  for(const pattern of patterns){
    const match = text.match(pattern);
    if(match?.[1]) return tidyOcrLine(match[1]);
  }
  return "";
}

function parseRightDetailsRegions(regions){
  /*
    OCR the four right-side cells separately. This avoids a full right-panel
    OCR pass confusing labels such as Delivery Note, Terms of Delivery, etc.
  */
  const invoiceNoText = regions?.docInvoiceNo?.text || "";
  const invoiceDateText = regions?.docInvoiceDate?.text || "";
  const orderNoText = regions?.docOrderNo?.text || "";
  const orderDateText = regions?.docOrderDate?.text || "";

  const invoiceNo = extractFirstPattern(invoiceNoText, [
    /\b([A-Z]{1,8}\/\d{2,4}-\d{2,4}\/[A-Z0-9-]{1,20})\b/i,
    /\b([A-Z0-9]{2,}(?:\/[A-Z0-9-]{1,}){2,})\b/i
  ]);

  const poNo = extractFirstPattern(orderNoText, [
    /\b([A-Z]{1,10}\/[A-Z]{1,10}\/[A-Z0-9-]{2,}\/[A-Z0-9-]{2,})\b/i,
    /\b([A-Z0-9]{2,}(?:\/[A-Z0-9-]{1,}){2,})\b/i
  ]);

  const datePattern = /(\d{1,2}\s*[-/]\s*(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|[A-Z]{3,9}|\d{1,2})\s*[-/]\s*\d{2,4})/i;
  const invoiceDate = extractFirstPattern(invoiceDateText, [datePattern]);
  const orderDate = extractFirstPattern(orderDateText, [datePattern]);

  return {invoiceNo, poNo, invoiceDate, orderDate};
}

async function recognizeRegion(worker, pageCanvas, rect, name, pageNumber){
  const crop = cropCanvas(pageCanvas, rect);

  // Use the original rendered crop for email: aggressive thresholding can
  // remove tiny characters such as @ and full stops.
  const rawSparseRegion = ["vendor","vendorMetadata","vendorEmail","shipTo","buyer","pageAnchor","goodsDescription","amountWords"].includes(name);
  const imageForOcr = rawSparseRegion ? crop.canvas : preprocessForOcr(crop.canvas);

  show(`OCR fallback: page ${pageNumber}, reading ${name} region...`);

  await worker.setParameters({
    preserve_interword_spaces: "1",
    tessedit_pageseg_mode: rawSparseRegion ? "11" : "6"
  });

  const result = await worker.recognize(imageForOcr);
  const items = ocrCropWordsToPageItems(result.data.words, crop, pageCanvas.height);
  const lines = visualLinesFromItems(items);
  const text = lines.join("\n");

  return {
    name, rect, items, text,
    words: items.length,
    avgConfidence: items.length
      ? Math.round(items.reduce((sum,item)=>sum + (item.confidence || 0),0) / items.length)
      : 0
  };
}


/* =================================================================
   ADAPTIVE OCR LAYOUT
   -----------------------------------------------------------------
   A scan can have the same invoice template but different vertical
   positions due to cropping, printing scale, blank rows, or wrapping.
   These helpers detect visible labels first and then move OCR crops to
   those labels. Static regions are retained as fallback.
   ================================================================= */

function ocrLineObjects(items, bucket=18){
  const groups = new Map();
  for(const item of items || []){
    const key = Math.round((item.y || 0) / bucket) * bucket;
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()]
    .map(([y, parts]) => ({
      y,
      parts: parts.sort((a,b)=>a.x-b.x),
      text: parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(" ").replace(/\s+/g," ").trim()
    }))
    .sort((a,b)=>b.y-a.y);
}

function findOcrAnchorLine(items, pattern){
  return ocrLineObjects(items).find(line => pattern.test(normalizeOcrLabel(line.text))) || null;
}

function topFractionFromAnchor(line, canvasHeight){
  if(!line || !canvasHeight) return null;
  return Math.max(0, Math.min(1, 1 - (line.y / canvasHeight)));
}

function buildAdaptiveOcrRegions(anchorItems, canvasHeight, defaults){
  const byName = Object.fromEntries(defaults.map(region => [region.name, {...region}]));
  const description = findOcrAnchorLine(anchorItems, /DESCRIPTION\s+OF\s+GOODS/);
  const amountWords = findOcrAnchorLine(anchorItems, /AMOUNT\s+CHARGEABLE.*WORDS/);
  const ship = findOcrAnchorLine(anchorItems, /CONSIGNEE.*SHIP\s*TO/);
  const buyer = findOcrAnchorLine(anchorItems, /BUYER.*BILL\s*TO/);

  const descriptionTop = topFractionFromAnchor(description, canvasHeight);
  const amountWordsTop = topFractionFromAnchor(amountWords, canvasHeight);
  const shipTop = topFractionFromAnchor(ship, canvasHeight);
  const buyerTop = topFractionFromAnchor(buyer, canvasHeight);

  // Move left-side party crops when their anchor labels are found.
  if(shipTop && buyerTop){
    byName.shipTo.y = Math.max(0.18, shipTop - 0.010);
    byName.shipTo.h = Math.max(0.075, buyerTop - byName.shipTo.y - 0.006);

    byName.buyer.y = Math.max(0.22, buyerTop - 0.010);
    if(descriptionTop){
      byName.buyer.h = Math.max(0.075, descriptionTop - byName.buyer.y - 0.008);
    }
  }

  // Move all lower-page regions together based on actual labels.
  if(descriptionTop){
    const goodsY = Math.max(0.36, descriptionTop - 0.012);
    const goodsBottom = amountWordsTop ? Math.max(goodsY + 0.16, amountWordsTop - 0.010) : goodsY + 0.27;
    const goodsH = Math.min(0.34, goodsBottom - goodsY);

    byName.goods = {name:"goods", x:0.040, y:goodsY, w:0.920, h:goodsH};
    // Description crop deliberately excludes the numeric columns and tax rows.
    byName.goodsDescription = {name:"goodsDescription", x:0.045, y:goodsY + 0.035, w:0.405, h:Math.min(0.15, goodsH - 0.03)};

    // Focused one-line product columns. These are read only as a fallback
    // when their arithmetic is internally consistent.
    const rowY = goodsY + 0.050;
    const rowH = Math.min(0.115, Math.max(0.075, goodsH * 0.44));
    byName.itemHsn = {name:"itemHsn", x:0.440, y:rowY, w:0.095, h:rowH};
    byName.itemQty = {name:"itemQty", x:0.605, y:rowY, w:0.100, h:rowH};
    byName.itemRate = {name:"itemRate", x:0.705, y:rowY, w:0.090, h:rowH};
    byName.itemUnit = {name:"itemUnit", x:0.790, y:rowY, w:0.055, h:rowH};
    byName.itemAmount = {name:"itemAmount", x:0.845, y:rowY, w:0.120, h:rowH};
  }

  if(amountWordsTop){
    byName.amountWords = {name:"amountWords", x:0.035, y:Math.max(0, amountWordsTop - 0.014), w:0.930, h:0.085};
    byName.invoiceTotal = {name:"invoiceTotal", x:0.035, y:Math.max(0, amountWordsTop - 0.070), w:0.930, h:0.075};
    byName.taxSummary = {name:"taxSummary", x:0.030, y:Math.min(0.93, amountWordsTop + 0.045), w:0.940, h:0.205};
  }

  return Object.values(byName);
}

function firstMoneyFromOcr(text){
  const match = String(text || "").match(/(?:₹\s*)?([\d,]+(?:\.\d{1,2})?)/);
  return match ? money(match[1]) : 0;
}

function firstHsnFromOcr(text){
  const match = String(text || "").match(/\b(\d{6,8})\b/);
  return match ? normalizeHsnOcr(match[1]) : "";
}

function parseFocusedOcrProductColumns(regions, fallbackItem={}){
  const qtyText = regions?.itemQty?.text || "";
  const unitText = regions?.itemUnit?.text || "";
  const qtyWithUnit = qtyText.match(/(\d+(?:\.\d+)?)\s*(NOS?\.?|PCS?\.?|KG|SET)?/i);
  const qty = qtyWithUnit ? money(qtyWithUnit[1]) : 0;
  const unit = (qtyWithUnit?.[2] || unitText.match(/\b(NOS?\.?|PCS?\.?|KG|SET)\b/i)?.[1] || "")
    .replace(/\./g,"").toUpperCase();

  return {
    ...fallbackItem,
    hsn: firstHsnFromOcr(regions?.itemHsn?.text) || fallbackItem.hsn || "",
    qty,
    unit: unit || fallbackItem.unit || "",
    rate: firstMoneyFromOcr(regions?.itemRate?.text),
    amount: firstMoneyFromOcr(regions?.itemAmount?.text)
  };
}

function mergeFocusedOcrProduct(fallbackItem, focusedItem){
  const arithmeticOK =
    focusedItem.qty > 0 &&
    focusedItem.rate > 0 &&
    focusedItem.amount > 0 &&
    Math.abs((focusedItem.qty * focusedItem.rate) - focusedItem.amount) <= 0.50;

  // Use focused numeric values only when they prove themselves mathematically.
  // Otherwise retain the proven broad-crop parser output.
  return arithmeticOK
    ? {...fallbackItem, ...focusedItem}
    : fallbackItem;
}

function parseOcrDescriptionTitle(firstPage, fallbackItem={}){
  const source = String(firstPage?.goodsDescription?.text || "");
  const lines = source.split(/\n/).map(tidyOcrLine).filter(Boolean);
  const languages = SUPPORTED_BOOK_LANGUAGES;
  const langRegex = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const isbnIndex = lines.findIndex(line => /ISBN\s*[:-]?/i.test(line));
  const relevant = (isbnIndex >= 0 ? lines.slice(0,isbnIndex) : lines);

  let language = "";
  let book = "";
  for(let i=0;i<relevant.length;i++){
    const match = relevant[i].match(langRegex);
    if(!match) continue;
    language = match[1];
    const sameLine = cleanOcrBookTitle(relevant[i].replace(new RegExp(`\\(?\\b${language}\\b\\)?`, "i"), "").replace(/[()]/g,""));
    if(sameLine && !/^\d/.test(sameLine)) {
      book = sameLine;
    } else {
      for(let j=i-1;j>=0;j--){
        const candidate = cleanOcrBookTitle(relevant[j]);
        if(candidate && !/^\d/.test(candidate) && !/PRINTED\s+MATERIAL/i.test(candidate)){
          book = candidate; break;
        }
      }
    }
    if(book || language) break;
  }

  const isbn = source.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i)?.[1]
    ?.replace(/\s+/g,"").replace(/[^0-9-]/g,"") || fallbackItem.isbn || "";

  return {
    ...fallbackItem,
    book: book || fallbackItem.book || "",
    language: language || fallbackItem.language || "",
    isbn
  };
}

async function ocrPdf(file){
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({data}).promise;

  const positionedPages = [];
  const rawPages = [];
  const layoutPages = [];
  const diagnostics = [];
  const regionPages = [];

  /*
    These are relative page regions, not vendor-specific values. They match
    the stable invoice layout: the upper-left party panel, upper-right document
    details panel, main product area, and lower tax table. Small overlap avoids
    losing text that lies on a printed border.
  */
  const defaultRegions = [
    // Left-side party boxes: tight non-overlapping crops.
    {name:"vendor", x:0.045, y:0.168, w:0.455, h:0.108},
    {name:"vendorMetadata", x:0.045, y:0.225, w:0.455, h:0.070},
    {name:"vendorEmail", x:0.025, y:0.180, w:0.500, h:0.145},
    {name:"shipTo", x:0.045, y:0.278, w:0.455, h:0.103},
    {name:"buyer", x:0.045, y:0.380, w:0.455, h:0.088},

    // Separate right-side cells. A narrow value-only crop keeps labels from
    // confusing invoice-number OCR.
    {name:"docInvoiceNo", x:0.505, y:0.175, w:0.220, h:0.070},
    {name:"docInvoiceValue", x:0.505, y:0.198, w:0.220, h:0.040},
    {name:"docInvoiceDate", x:0.725, y:0.175, w:0.220, h:0.070},
    {name:"docOrderNo", x:0.505, y:0.275, w:0.220, h:0.075},
    {name:"docOrderDate", x:0.725, y:0.275, w:0.220, h:0.075},

    // Existing downstream fields.
    {name:"goods", x:0.040, y:0.455, w:0.920, h:0.300},
    {name:"invoiceTotal", x:0.035, y:0.640, w:0.930, h:0.090},
    {name:"amountWords", x:0.035, y:0.680, w:0.930, h:0.115},
    {name:"taxSummary", x:0.030, y:0.715, w:0.940, h:0.220}
  ];

  const worker = await Tesseract.createWorker("eng", 1, {
    logger: event => {
      if(event.status === "recognizing text"){
        show(`OCR fallback: ${Math.round((event.progress || 0) * 100)}% complete...`);
      }
    }
  });

  try {
    await worker.setParameters({
      preserve_interword_spaces: "1",
      tessedit_pageseg_mode: "6"
    });

    for(let pageNumber=1; pageNumber<=pdf.numPages; pageNumber++){
      show(`OCR fallback: rendering page ${pageNumber} of ${pdf.numPages}...`);
      const page = await pdf.getPage(pageNumber);
      const rendered = await renderPdfPageToCanvas(page, 4.5);

      const pageRegions = {};
      const allItems = [];

      // First read the page once in sparse mode to find printed labels.
      // Then crop fields relative to labels rather than assuming a fixed scan position.
      const anchorResult = await recognizeRegion(
        worker, rendered, {name:"pageAnchor", x:0, y:0, w:1, h:1}, "pageAnchor", pageNumber
      );
      const regions = buildAdaptiveOcrRegions(anchorResult.items, rendered.height, defaultRegions);
      pageRegions.pageAnchor = anchorResult;

      for(const region of regions){
        const result = await recognizeRegion(worker, rendered, region, region.name, pageNumber);
        pageRegions[region.name] = result;
        allItems.push(...result.items);
      }

      // Read each invoice-details panel separately before parsing values.
      pageRegions.detailBoxes = await v40ReadDetailBoxes(worker, rendered, anchorResult.items, pageNumber);

      // Existing GSTIN diagnostics remain available.
      const gstinVerification = await v28VerifyPartyGstins(worker, rendered, pageRegions, pageNumber);
      pageRegions.gstinVerification = gstinVerification;

      // Full-page data is rebuilt from region text/items. The purpose is to
      // support existing product/tax parsers while avoiding one giant OCR pass.
      const combinedItems = allItems.sort((a,b)=>b.y-a.y || a.x-b.x);
      const pageText = buildTextFromPositioned(combinedItems);

      positionedPages.push(combinedItems);
      layoutPages.push(pageText);
      rawPages.push(pageText.replace(/\n/g, " "));

      diagnostics.push(
        `Page ${pageNumber} region OCR\n` +
        Object.values(pageRegions)
          .filter(r => r && typeof r.words !== "undefined")
          .map(r => `${r.name}: ${r.words} words, avg confidence ${r.avgConfidence}%\n${r.text.slice(0,800)}`)
          .join("\n\n") + (pageRegions.gstinVerification ? `\n\nGSTIN multi-pass verification\n${pageRegions.gstinVerification.diagnostics}` : "")
      );

      regionPages.push(pageRegions);
    }
  } finally {
    await worker.terminate();
  }

  return {
    raw: rawPages.join("\n"),
    layout: layoutPages.join("\n"),
    positionedPages,
    usedOCR:true,
    ocrDiagnostics:diagnostics.join("\n\n====================\n\n"),
    ocrRegions:regionPages
  };
}
async function readPdf(file){
  const embedded = await extractPdfTextLayer(file);
  const embeddedText = embedded.raw.replace(/\s+/g," ").trim();

  /*
    Do not rely only on text length. A scan may contain stray hidden text that
    is long enough to pass a length test but cannot identify the invoice.
    Direct extraction is accepted only when it has enough text AND invoice
    anchors such as GSTIN/Invoice No./HSN-SAC.
  */
  const usableEmbeddedText =
    embeddedText.replace(/\s/g,"").length >= 120 &&
    hasInvoiceAnchors(embeddedText);

  if(usableEmbeddedText){
    return {
      raw: embedded.raw,
      layout: embedded.layout,
      positionedPages: embedded.positionedPages,
      usedOCR: false,
      ocrDiagnostics: ""
    };
  }

  show("No usable invoice text layer found. Switching to OCR for this scanned invoice...");
  return await ocrPdf(file);
}
