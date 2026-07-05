function show(msg){ $("message").textContent=msg; $("message").classList.remove("hidden"); }

function section(text, start, end){
  const regex = new RegExp(start + "\\s*([\\s\\S]*?)(?=" + end + "|$)","i");
  return clean(text.match(regex)?.[1] || "");
}
function blockName(block){
  return first(block,[/^([A-Z][A-Za-z &.'-]{2,}?)(?=\\s+(?:BAV|GSTIN|State Name|[0-9]))/i]) || "";
}
function addressFromBlock(block){
  return clean(block
    .replace(/^([A-Z][A-Za-z &.'-]{2,}?)(?=\\s+(?:BAV|GSTIN|State Name|[0-9]))/i,"")
    .replace(/GSTIN\/UIN\s*:?\s*[0-9A-Z]{15}/ig,"")
    .replace(/State Name\s*:[^]*?(?=GSTIN|Buyer|Invoice No\.|Sl Description|$)/ig,"")
  );
}
function parseItemsFromRawText(text){
  const rows=[];
  // Common Tally-style pattern: serial, material group, HSN, qty, unit, rate, unit, amount, book, language, ISBN
  const pattern = /(?:^|\s)\d+\s+\d{4}\s*-\s*[^0-9]+?\s+(\d{6,8})\s+([\d,]+(?:\.\d+)?)\s+([A-Z]+)\s+([\d,]+(?:\.\d+)?)\s+[A-Z]+\s+([\d,]+(?:\.\d+)?)\s+([\s\S]{0,250}?)\s+ISBN\s*[:-]\s*([0-9-]{10,})/gi;
  let m;
  while((m=pattern.exec(text))){
    let tail=clean(m[6]).replace(/OUTPUT\s+(?:CGST|SGST|IGST)[\s\S]*/i,"");
    // Usually first two words/phrases after the amount are book and language.
    const parts=tail.split(/\s{2,}/).map(clean).filter(Boolean);
    let book=parts[0] || tail, language=parts[1] || "";
    if(!language){
      const langMatch=tail.match(/\b(English|Hindi|Punjabi|Odia|Tamil|Telugu|Bengali|Gujarati|Marathi|Urdu|Kannada|Malayalam|Assamese|Nepali)\b/i);
      if(langMatch){ language=langMatch[0]; book=clean(tail.slice(0,langMatch.index)); }
    }
    rows.push({book, language, isbn:m[7], hsn:m[1], qty:money(m[2]), unit:m[3], rate:money(m[4]), amount:money(m[5])});
  }
  // Exact-simple fallback for one-book invoices.
  if(!rows.length){
    const m2=text.match(/(\d{6,8})\s+([\d,]+(?:\.\d+)?)\s+([A-Z]+)\s+([\d,]+(?:\.\d+)?)\s+[A-Z]+\s+([\d,]+(?:\.\d+)?)[\s\S]{0,180}?ISBN\s*[:-]\s*([0-9-]{10,})/i);
    if(m2){
      const beforeISBN=text.slice(Math.max(0,text.indexOf(m2[6])-120),text.indexOf(m2[6]));
      const lang=beforeISBN.match(/\b(English|Hindi|Punjabi|Odia|Tamil|Telugu|Bengali|Gujarati|Marathi|Urdu|Kannada|Malayalam|Assamese|Nepali)\b/i)?.[0] || "";
      const book=clean(beforeISBN.replace(/[\s\S]*?(\d{6,8}\s+[\d,.]+\s+[A-Z]+\s+[\d,.]+\s+[A-Z]+\s+[\d,.]+)/,"").replace(lang,""));
      rows.push({book,language:lang,isbn:m2[6],hsn:m2[1],qty:money(m2[2]),unit:m2[3],rate:money(m2[4]),amount:money(m2[5])});
    }
  }
  return rows;
}
function parsePartyBlock(t, label, nextLabel){
  const block = section(t, label, nextLabel);
  const gstin = first(block, [/GSTIN\/UIN\s*:?\s*([0-9A-Z]{15})/i]);

  // Tally invoices usually place the party name immediately before the address.
  // The address in this invoice starts at "BAV Distribution Centre".
  const addressMatch = block.match(/(BAV\s+Distribution\s+Centre[\s\S]*?New\s+Delhi\s*[- ]?\s*\d{6})/i);
  const address = addressMatch ? clean(addressMatch[1]) : "";
  const beforeAddress = addressMatch ? clean(block.slice(0, addressMatch.index)) : clean(block);
  const name = clean(beforeAddress.replace(/GSTIN\/UIN[\s\S]*/i,"").replace(/State Name[\s\S]*/i,""));

  return { name, address, gstin };
}


/* Resolve title/language from the Description-of-Goods lines after PDF.js
   has reconstructed them. Handles standalone language, "(HUNGARIAN)",
   "HUNGARIAN)", and "Title - Hungarian" without hardcoding any title. */
function resolveDirectBookAndLanguage(lines, currentBook="", currentLanguage=""){
  const languagePattern = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");
  const exactLanguagePattern = new RegExp(`^[\\s(\\[]*(${SUPPORTED_BOOK_LANGUAGES.join("|")})[\\s)\\].,;:-]*$`, "i");

  const candidates = (lines || [])
    .map(v => String(v || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter(v => !/^ISBN\s*[:-]?/i.test(v))
    .filter(v => !/^(?:SL|NO\.?|DESCRIPTION OF GOODS|TOTAL)$/i.test(v))
    .filter(v => !/^\d{1,8}\s*(?:-|$)/.test(v))
    .filter(v => !/PRINTED\s+MATERIAL/i.test(v));

  let language = currentLanguage || "";
  let book = currentBook || "";

  for(let i=0; i<candidates.length; i++){
    const line = candidates[i];
    const match = line.match(languagePattern);
    if(!match) continue;

    language = match[1];
    const titleOnSameLine = line
      .replace(new RegExp(`\\(?\\b${language}\\b\\)?`, "i"), "")
      .replace(/[()[\]]/g, "")
      .replace(/\s*[-–—,:;]\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if(titleOnSameLine && /[A-Za-z]{2,}/.test(titleOnSameLine)){
      book = titleOnSameLine;
      break;
    }

    // Language on its own line such as "HUNGARIAN)" — take preceding title.
    if(exactLanguagePattern.test(line)){
      for(let j=i-1; j>=0; j--){
        const previous = candidates[j]
          .replace(/[()[\]]/g, "")
          .replace(/\s+/g, " ")
          .trim();
        if(previous && !exactLanguagePattern.test(previous) && /[A-Za-z]{2,}/.test(previous)){
          book = previous;
          break;
        }
      }
      if(book) break;
    }
  }

  // Never allow a standalone language (with punctuation) to be stored as book name.
  if(exactLanguagePattern.test(book || "")) book = "";

  return {book, language};
}

function getItems(positionedPages, fallbackText){
  /*
    BOOK / DESCRIPTION-OF-GOODS PARSER

    We first read the fixed numeric columns by position:
      HSN/SAC | Quantity | Rate | per | Amount

    Then we read the Description of Goods column separately:
      - Ignore a first line that begins with a number, for example:
          "1 4911 - Printed Material"
        because that is a serial/category line, not necessarily the book title.
      - The next alphabetic line is treated as the book title.
      - Language can be:
          a separate line, e.g. "Odia"
          inside brackets, e.g. "A Room Full of Sweets (English)"
          or at the end of a title, e.g. "A Room Full of Sweets English"
      - ISBN is read from the text following ISBN / ISBN:-, even when PDF.js
        splits "ISBN:-" and the digits into different text items.
  */

  const LANGUAGES = SUPPORTED_BOOK_LANGUAGES;

  const languageRegex = new RegExp(`\\b(${SUPPORTED_BOOK_LANGUAGES.join("|")})\\b`, "i");

  function normalizeHeader(value){
    return String(value || "")
      .toUpperCase()
      .replace(/\s+/g,"")
      .replace(/[|!]/g,"I");
  }

  function findHeader(items, expected){
    return items.find(item => normalizeHeader(item.text) === expected);
  }

  function groupIntoLines(items){
    const grouped = new Map();
    for(const item of items){
      const key = Math.round(item.y * 2) / 2;
      if(!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(item);
    }
    return [...grouped.entries()]
      .sort((a,b) => b[0] - a[0])
      .map(([y, row]) => ({
        y,
        text: row.sort((a,b)=>a.x-b.x).map(i=>i.text).join(" ").replace(/\s+/g," ").trim()
      }))
      .filter(row => row.text);
  }

  function firstBelowInColumn(items, header, left, right, validator){
    return items
      .filter(item =>
        item.y < header.y - 8 &&
        item.y > header.y - 250 &&
        item.x >= left &&
        item.x < right &&
        validator(item)
      )
      .sort((a,b) => b.y - a.y || a.x - b.x)[0] || null;
  }

  function closestOnSameRow(items, rowY, left, right, validator){
    return items
      .filter(item =>
        item.x >= left &&
        item.x < right &&
        Math.abs(item.y - rowY) <= 22 &&
        validator(item)
      )
      .sort((a,b) => Math.abs(a.y-rowY)-Math.abs(b.y-rowY) || a.x-b.x)[0] || null;
  }

  function parseDescription(items, descriptionRight, rowY){
    /*
      ISBN/title/language are below the main item row. Read down a generous
      range but stop before lower tax/total areas by keeping to this left-side
      description column and excluding tax/total lines.
    */
    const descItems = items.filter(item =>
      item.x < descriptionRight &&
      item.y <= rowY + 8 &&
      item.y >= rowY - 190
    );

    const lines = groupIntoLines(descItems)
      .map(row => row.text)
      .filter(line =>
        !/^Sl\b/i.test(line) &&
        !/^No\.?$/i.test(line) &&
        !/^Description of Goods$/i.test(line) &&
        !/^Total$/i.test(line) &&
        !/^(OUTPUT\s+)?(?:CGST|SGST|IGST)\b/i.test(line) &&
        !/^(Less|Round\s*Off|Short\s*&\s*Excess)\b/i.test(line)
      );

    // Join every description line because PDF.js may split ISBN label and digits.
    const joined = lines.join(" ");
    const isbnMatch = joined.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i);
    const isbn = isbnMatch ? isbnMatch[1].replace(/\s+/g,"").replace(/[^0-9-]/g,"") : "";

    // Keep only lines above the ISBN line for book/language reading.
    const isbnLineIndex = lines.findIndex(line => /ISBN\s*[:-]?/i.test(line));
    const beforeIsbn = (isbnLineIndex >= 0 ? lines.slice(0, isbnLineIndex) : lines).filter(Boolean);

    // Ignore serial/category lines. They begin with digits, e.g. "1 4911 - Printed Material".
    const contentLines = beforeIsbn.filter(line => {
      if (/^\d+\b/.test(line)) return false;
      if (/^\d{4}\s*-\s*/.test(line)) return false;
      if (/Printed Material/i.test(line) && !/[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(line.replace(/Printed Material/i,""))) return false;
      return /[A-Za-z]/.test(line);
    });

    let book = "";
    let language = "";

    // Case 1: language is a separate line.
    for(let i = 0; i < contentLines.length; i++){
      const exactLanguage = LANGUAGES.find(lang => new RegExp(`^${lang}$`, "i").test(contentLines[i].trim()));
      if(exactLanguage){
        language = exactLanguage;

        // Standalone language line: the immediately preceding meaningful,
        // non-numeric/non-material line is the book title.
        for(let titleIndex = i - 1; titleIndex >= 0; titleIndex--){
          const candidate = clean(contentLines[titleIndex]);
          if(
            candidate &&
            !new RegExp(`^${exactLanguage}$`, "i").test(candidate) &&
            !/^\d+\b/.test(candidate) &&
            !/^\d{3,8}\s*-\s*/.test(candidate) &&
            !/Printed Material/i.test(candidate)
          ){
            book = candidate;
            break;
          }
        }
        break;
      }
    }

    // Case 2: language in brackets or at the end of the book-name line.
    if(!book){
      const candidate = contentLines[contentLines.length - 1] || "";
      const match = candidate.match(languageRegex);
      if(match){
        language = match[1];
        book = clean(candidate
          .replace(new RegExp(`\\(?\\b${match[1]}\\b\\)?`, "i"), "")
          .replace(/[()]/g,"")
        );
      } else {
        book = clean(candidate);
      }
    }

    return {book, language, isbn, lines};
  }

  for(const items of positionedPages || []){
    const hsnHeader =
      findHeader(items,"HSN/SAC") ||
      items.find(item => /HSN\s*\/?\s*SAC/i.test(item.text));

    const qtyHeader =
      findHeader(items,"QUANTITY") ||
      items.find(item => /QUANTIT[YV]|QTY/i.test(item.text));

    const rateHeader =
      findHeader(items,"RATE") ||
      items.find(item => /^RATE$/i.test(item.text));

    const perHeader =
      findHeader(items,"PER") ||
      items.find(item => /^PER$/i.test(item.text));

    const amountHeader =
      findHeader(items,"AMOUNT") ||
      items.find(item => /AMOUNT/i.test(item.text));

    if(!hsnHeader || !qtyHeader || !rateHeader || !amountHeader) continue;

    // Geometry: boundaries are midpoint splits between visible header locations.
    const descriptionRight = (hsnHeader.x + qtyHeader.x) / 2 - (qtyHeader.x - hsnHeader.x);
    const hsnLeft = descriptionRight;
    const hsnRight = (hsnHeader.x + qtyHeader.x) / 2;
    const qtyLeft = hsnRight;
    const qtyRight = (qtyHeader.x + rateHeader.x) / 2;
    const rateLeft = qtyRight;
    const rateRight = perHeader ? (rateHeader.x + perHeader.x) / 2 : (rateHeader.x + amountHeader.x) / 2;
    const amountLeft = perHeader ? (perHeader.x + amountHeader.x) / 2 : (rateHeader.x + amountHeader.x) / 2;
    const amountRight = amountHeader.x + Math.max(150, amountHeader.width + 110);

    const hsnItem = firstBelowInColumn(
      items, hsnHeader, hsnLeft, hsnRight,
      item => /^\d{6,8}$/.test(String(item.text).replace(/\s/g,""))
    );
    if(!hsnItem) continue;

    const rowY = hsnItem.y;

    const quantityItem = closestOnSameRow(
      items,rowY,qtyLeft,qtyRight,
      item => /[\d,.]+\s*(?:Nos?\.?|PCS|Pcs|NOS|KG|SET|COPY|COPIES)?/i.test(item.text)
    );

    const rateItem = closestOnSameRow(
      items,rowY,rateLeft,rateRight,
      item => /^[\d,]+(?:\.\d{1,2})?$/.test(String(item.text).replace(/\s/g,""))
    );

    const amountItem = closestOnSameRow(
      items,rowY,amountLeft,amountRight,
      item => /^[\d,]+(?:\.\d{1,2})?$/.test(String(item.text).replace(/\s/g,""))
    );

    const quantityMatch = String(quantityItem?.text || "").match(/([\d,]+(?:\.\d+)?)\s*([A-Za-z.]+)?/);
    const details = parseDescription(items, descriptionRight, rowY);
    const resolvedDescription = resolveDirectBookAndLanguage(details.lines || [], details.book, details.language);

    /*
      ISBN fallback:
      Some PDFs place "ISBN:-" and the digits in a separate text object, or
      slightly outside the Description-of-Goods crop. In that case, read the
      complete page in visual order and take the first ISBN found after the
      product-row area. This does not use any hardcoded title, language, vendor,
      or ISBN value.
    */
    const pageTextInVisualOrder = groupIntoLines(items).map(line => line.text).join(" ");
    const isbnFallbackMatch = pageTextInVisualOrder.match(/ISBN\s*[:\-–—]*\s*([0-9][0-9\s\-]{9,})/i);
    const fallbackIsbn = isbnFallbackMatch
      ? isbnFallbackMatch[1].replace(/\s+/g, "").replace(/[^0-9-]/g, "")
      : "";

    return [{
      book: resolvedDescription.book,
      language: resolvedDescription.language,
      isbn: details.isbn || fallbackIsbn,
      hsn: clean(hsnItem.text),
      qty: quantityMatch ? money(quantityMatch[1]) : 0,
      unit: clean((quantityMatch?.[2] || "").replace(/\./g,"").toUpperCase()),
      rate: money(rateItem?.text),
      amount: money(amountItem?.text)
    }];
  }

  // Text fallback only when table-coordinate extraction is unavailable.
  const text = String(fallbackText || "");
  const isbnMatch = text.match(/ISBN\s*[:-]?\s*([0-9][0-9\s-]{9,})/i);
  const isbn = isbnMatch ? isbnMatch[1].replace(/\s+/g,"").replace(/[^0-9-]/g,"") : "";

  const languageMatch = text.match(languageRegex);
  const language = languageMatch ? languageMatch[1] : "";

  const numericMatch = text.match(
    /(\d{6,8})\s+([\d,]+\.\d{2})\s+([A-Za-z.]+)\s+([\d,]+\.\d{2})\s+[A-Za-z.]+\s+([\d,]+\.\d{2})/i
  );

  if(numericMatch || isbn){
    const beforeIsbnText = text.split(/ISBN\s*[:-]?/i)[0] || "";
    const fallbackResolved = resolveDirectBookAndLanguage(beforeIsbnText.split(/\n|\s{2,}/), "", language);
    return [{
      hsn: clean(numericMatch?.[1] || ""),
      qty: money(numericMatch?.[2]),
      unit: clean((numericMatch?.[3] || "").replace(/\./g,"").toUpperCase()),
      rate: money(numericMatch?.[4]),
      amount: money(numericMatch?.[5]),
      book: fallbackResolved.book,
      language: fallbackResolved.language || language,
      isbn
    }];
  }

  return [];
}

function parseInvoice(fullText, positionedPages = []){
  const geometry = parseUpperInvoiceByGeometry(positionedPages);
  const vendorBlock = section(fullText, "e-Invoice", "Consignee\\s*\\(Ship to\\)");
  const ship = parsePartyBlock(fullText, "Consignee\\s*\\(Ship to\\)", "Buyer\\s*\\(Bill to\\)");
  const buyer = parsePartyBlock(fullText, "Buyer\\s*\\(Bill to\\)", "Invoice No\\.|Sl Description");
  const lowerTax = parseLowerTaxSummary(positionedPages, fullText);

  const cgstOutput = [...fullText.matchAll(/OUTPUT\s+CGST\s+(\d+(?:\.\d+)?)\s*%\s*(?:\d+(?:\.\d+)?\s*%)?\s*([\d,]+\.\d{2})/gi)][0];
  const sgstOutput = [...fullText.matchAll(/OUTPUT\s+SGST(?:\/UTGST)?\s+(\d+(?:\.\d+)?)\s*%\s*(?:\d+(?:\.\d+)?\s*%)?\s*([\d,]+\.\d{2})/gi)][0];
  const igstOutput = [...fullText.matchAll(/OUTPUT\s+IGST\s+(\d+(?:\.\d+)?)\s*%\s*(?:\d+(?:\.\d+)?\s*%)?\s*([\d,]+\.\d{2})/gi)][0];

  const cgstRate = lowerTax.cgstRate || cgstOutput?.[1] || "";
  const cgstAmount = lowerTax.cgstAmount || cgstOutput?.[2] || "";
  const sgstRate = lowerTax.sgstRate || sgstOutput?.[1] || "";
  const sgstAmount = lowerTax.sgstAmount || sgstOutput?.[2] || "";
  const igstRate = lowerTax.igstRate || igstOutput?.[1] || "";
  const igstAmount = lowerTax.igstAmount || igstOutput?.[2] || "";

  const invoiceNo = first(fullText, [/Invoice No\.\s*([A-Z0-9/-]+)/i]);
  const poNo = first(fullText, [/Buyer[’']?s Order No\.\s*([A-Z0-9/-]+)/i]);
  const invoiceDate = first(fullText, [/Invoice No\.[\s\S]{0,220}?\bDated\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})/i]);
  const orderDate = first(fullText, [/Buyer[’']?s Order No\.[\s\S]{0,260}?\bDated\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})/i]);

  const adjustment = parseExplicitAdjustment(fullText);
  const billedTotal = parseFinalBilledTotal(fullText);
  const signatureWindow = (() => {
    const match = fullText.match(/(?:Customer[’']?s Seal and Signature|Authori[sz]ed Signatory)[\s\S]{0,320}/i);
    return match ? match[0] : "";
  })();

  const signer = first(signatureWindow, [
    /(?:Authori[sz]ed Signatory)\s*[:\-]?\s*([A-Z][A-Za-z .'-]{3,}?)(?=\s*(?:This is|Customer|$))/i,
    /(?:for\s+[A-Z][A-Za-z &.'-]+)\s+([A-Z][A-Za-z .'-]{3,}?)(?=\s*(?:Authori[sz]ed|This is|$))/i,
    /(?:Customer[’']?s Seal and Signature)[\s\S]{0,180}?\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4})\b/i
  ]);

  const parsedVendor = geometry?.vendor || {};
  const parsedShip = geometry?.ship || {};
  const parsedBuyer = geometry?.buyer || {};
  const parsedItems = getItems(positionedPages, fullText);
  const lineItemTaxableTotal = parsedItems.reduce((sum, item) => sum + money(item.amount), 0);

  return {
    vendorName: parsedVendor.name || first(vendorBlock, [/^\s*([A-Z][A-Za-z &.'-]{3,}?)(?=\s+\d{1,4}\s+[A-Z])/i]),
    vendorGstin: parsedVendor.gstin || first(vendorBlock, [/GSTIN\/UIN\s*:?\s*([0-9A-Z]{15})/i]),
    vendorEmail: parsedVendor.email || first(vendorBlock, [/E-?Mail\s*:?\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i]),
    vendorAddress: parsedVendor.address || clean(vendorBlock
      .replace(/^.*?(?=[0-9]{1,4}\s+[A-Z])/s, "")
      .replace(/GSTIN\/UIN[\s\S]*/i, "")
      .replace(/State Name[\s\S]*/i, "")
      .replace(/E-Mail[\s\S]*/i, "")),
    shipName: parsedShip.name || ship.name,
    shipAddress: parsedShip.address || ship.address,
    shipGstin: parsedShip.gstin || ship.gstin,
    buyerName: parsedBuyer.name || buyer.name,
    buyerAddress: parsedBuyer.address || buyer.address,
    buyerGstin: parsedBuyer.gstin || buyer.gstin,
    invoiceNo: geometry?.invoiceNo || invoiceNo,
    poNo: geometry?.buyerOrderNo || poNo,
    orderDate: geometry?.orderDate || orderDate,
    invoiceDate: geometry?.invoiceDate || invoiceDate,
    amountWords: first(fullText, [/Amount Chargeable\s*\(in words\)[\s\S]{0,180}?\b(INR\s+.*?Only)\b/i]),
    cgstRate,
    cgstAmount,
    sgstRate,
    sgstAmount,
    igstRate,
    igstAmount,
    adjustment,
    billedTotal,
    taxableFallback: lowerTax.taxable || (lineItemTaxableTotal ? String(lineItemTaxableTotal) : ""),
    taxSource: lowerTax.source || "lower tax summary table",
    signedBy: signer || "",
    items: parsedItems
  };
}

function parseTextPdfInvoice(fullText, positionedPages){
  return parseInvoice(fullText, positionedPages);
}
