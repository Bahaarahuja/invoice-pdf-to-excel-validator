const uploadQueue = [];
let isProcessingQueue = false;

function updateReadButton(){
  const readButton = $("readQueue");
  if(!readButton) return;
  readButton.disabled = isProcessingQueue || uploadQueue.length === 0;
}

function updateQueueInfo(){
  const recordsCount = recordRows().length;
  const pendingCount = uploadQueue.length;
  let message = `${recordsCount} record(s) in table.`;
  if(isProcessingQueue) message += ` Reading ${pendingCount} more queued file(s)...`;
  else if(pendingCount) message += ` ${pendingCount} file(s) queued. Click Read PDF to process them.`;
  else message += " No files queued.";
  $("queueInfo").textContent = message;
  updateReadButton();
}

function parseInvoiceFileData(file, pdfText){
  const combinedText = `${pdfText.layout}\n\n----- RAW PDF TEXT -----\n${pdfText.raw}`;
  return pdfText.usedOCR
    ? parseOcrPdfInvoice(combinedText, pdfText.positionedPages, pdfText.ocrRegions)
    : parseTextPdfInvoice(combinedText, pdfText.positionedPages);
}

async function processUploadQueue(){
  if(isProcessingQueue) return;
  if(!uploadQueue.length){
    show("Add PDF files first, then click Read PDF.");
    updateQueueInfo();
    return;
  }

  isProcessingQueue = true;
  updateQueueInfo();

  let processed = 0;
  let failed = 0;

  while(uploadQueue.length){
    const file = uploadQueue.shift();
    updateQueueInfo();

    try{
      show(`Reading ${file.name}...`);
      const pdfText = await readPdf(file);
      const parsed = parseInvoiceFileData(file, pdfText);
      appendParsedInvoiceRecord(file, parsed);
      processed += 1;
      show(`Added ${processed} file(s). ${failed ? `${failed} failed.` : ""}`.trim());
    }catch(error){
      failed += 1;
      show(`Could not read ${file.name}: ${error.message}`);
    }
  }

  isProcessingQueue = false;
  updateQueueInfo();
  refreshAllRecords({showMessage:false});
  show(`Finished reading queue. Added ${processed} file(s).${failed ? ` ${failed} failed.` : ""}`);
}

function enqueueFiles(fileList){
  const files = [...(fileList || [])].filter(file => /\.pdf$/i.test(file.name));
  if(!files.length){
    show("Please add PDF files only.");
    return;
  }
  uploadQueue.push(...files);
  updateQueueInfo();
  show(`${files.length} PDF file(s) queued. Click Read PDF when you're ready.`);
}

function bindDropzone(){
  const dropzone = $("dropzone");
  const picker = $("filePicker");
  const browseButton = $("browseFiles");
  const readQueueButton = $("readQueue");

  const activate = () => dropzone.classList.add("active");
  const deactivate = () => dropzone.classList.remove("active");
  const openPicker = () => picker.click();

  dropzone.addEventListener("click", event => {
    if(event.target.closest("button, input, select, textarea, label")) return;
    openPicker();
  });
  dropzone.addEventListener("keydown", event => {
    if(event.target !== dropzone) return;
    if(event.key === "Enter" || event.key === " "){
      event.preventDefault();
      openPicker();
    }
  });

  dropzone.addEventListener("dragenter", event => {
    event.preventDefault();
    activate();
  });
  dropzone.addEventListener("dragover", event => {
    event.preventDefault();
    activate();
  });
  dropzone.addEventListener("dragleave", event => {
    if(event.target === dropzone) deactivate();
  });
  dropzone.addEventListener("drop", event => {
    event.preventDefault();
    deactivate();
    enqueueFiles(event.dataTransfer?.files);
  });

  picker.addEventListener("change", () => {
    enqueueFiles(picker.files);
    picker.value = "";
  });
  picker.addEventListener("input", () => {
    if(picker.files?.length){
      enqueueFiles(picker.files);
      picker.value = "";
    }
  });

  browseButton.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    openPicker();
  });
  readQueueButton.addEventListener("click", event => {
    event.stopPropagation();
  });
}

function bindTableControls(){
  $("tableFilter").addEventListener("input", applyRecordFiltersAndSort);
  $("filterMode").addEventListener("change", applyRecordFiltersAndSort);
  $("sortBy").addEventListener("change", applyRecordFiltersAndSort);
  $("sortDirection").addEventListener("change", applyRecordFiltersAndSort);
  $("readQueue").addEventListener("click", processUploadQueue);
  $("refreshAll").addEventListener("click", () => refreshAllRecords({showMessage:true}));
  $("downloadCsv").addEventListener("click", downloadRecordsCsv);
  $("downloadExcel").addEventListener("click", downloadRecordsExcel);
}

bindDropzone();
bindTableControls();
ensureEmptyState();
updateQueueInfo();
