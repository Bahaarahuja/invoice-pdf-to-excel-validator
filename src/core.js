// Shared language registry for both selectable-text and OCR parsers.
const SUPPORTED_BOOK_LANGUAGES = ["Assamese","Bengali","Bodo","Dogri","English","Gujarati","Hindi","Kannada","Kashmiri","Konkani","Maithili","Malayalam","Manipuri","Marathi","Meitei","Nepali","Odia","Oriya","Punjabi","Sanskrit","Santali","Sindhi","Tamil","Telugu","Urdu","Afrikaans","Albanian","Amharic","Arabic","Armenian","Azerbaijani","Basque","Belarusian","Bosnian","Bulgarian","Burmese","Catalan","Chinese","Croatian","Czech","Danish","Dutch","Estonian","Filipino","Finnish","French","Galician","Georgian","German","Greek","Hebrew","Hungarian","Icelandic","Indonesian","Italian","Japanese","Javanese","Kazakh","Khmer","Korean","Kurdish","Lao","Latvian","Lithuanian","Macedonian","Malay","Maltese","Mongolian","Norwegian","Pashto","Persian","Polish","Portuguese","Romanian","Russian","Serbian","Sinhala","Slovak","Slovenian","Somali","Spanish","Swahili","Swedish","Tagalog","Thai","Turkish","Ukrainian","Uzbek","Vietnamese","Yoruba","Zulu"];


pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
const $ = id => document.getElementById(id);
const TOL = 0.50;
let filename = "";
let pdfTaxableFallback = "";

function clean(v=""){ return String(v).replace(/\s+/g," ").trim(); }
function money(v){ return Number(String(v ?? "").replace(/[₹,]/g,"").trim()) || 0; }
function norm(v){ return clean(v).toUpperCase().replace(/[^A-Z0-9]/g,""); }
function text(id){ return $(id).value.trim(); }
function set(id,v){ $(id).value = v || ""; }
function first(text, patterns){
  for(const p of patterns){ const m=text.match(p); if(m?.[1]) return clean(m[1]); }
  return "";
}
function equalMoney(a,b){ return Math.abs(Number(a)-Number(b)) <= TOL; }
function formatINR(v){ return new Intl.NumberFormat("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(v || 0)); }

