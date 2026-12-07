import { VISION_MEDIA_TYPES } from './model-protocol.js';
import { VISION_LIMITS } from './vision-agent.js';

const PDF_MIME = 'application/pdf';
const MAX_SOURCE_EDGE = 2400;
const SCOUT_EDGE = 1024;
const CROP_EDGE = 1400;
const THUMB_EDGE = 140;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('./vendor/pdfjs-4.10.38/pdf.min.js').then(mod => {
      if (mod?.GlobalWorkerOptions && !mod.GlobalWorkerOptions.workerSrc) {
        mod.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs-4.10.38/pdf.worker.min.js', import.meta.url).href;
      }
      return mod;
    }).catch(err => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

export function isSupportedVisionFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  if (VISION_MEDIA_TYPES.includes(type) || type === PDF_MIME) return true;
  return /\.(?:png|jpe?g|webp|gif|pdf)$/i.test(name);
}

function isPdfFile(file) {
  const type = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  return type === PDF_MIME || name.endsWith('.pdf');
}

function canvasToEncoded(doc, sourceCanvas, maxEdge, quality = 0.86) {
  const sw = sourceCanvas.width || 1;
  const sh = sourceCanvas.height || 1;
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  let target = sourceCanvas;
  if (scale < 1) {
    target = doc.createElement('canvas');
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(sourceCanvas, 0, 0, width, height);
  }
  const dataUrl = target.toDataURL('image/jpeg', quality);
  if (target !== sourceCanvas) { target.width = 0; target.height = 0; }
  const comma = dataUrl.indexOf(',');
  const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
  return { mediaType: 'image/jpeg', data, dataUrl, width, height };
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'undefined') {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsDataURL(file);
      return;
    }
    file.arrayBuffer().then(buf => {
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const mime = VISION_MEDIA_TYPES.includes(file.type) ? file.type : 'image/png';
      resolve(`data:${mime};base64,${btoa(bin)}`);
    }, reject);
  });
}

async function decodeImageToCanvas(doc, file, dataUrl) {
  const win = doc.defaultView || globalThis;
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;

  if (typeof win.createImageBitmap === 'function') {
    try {
      const bitmap = await win.createImageBitmap(file);
      const scale = Math.min(1, MAX_SOURCE_EDGE / Math.max(bitmap.width || 1, bitmap.height || 1));
      canvas.width = Math.max(1, Math.round((bitmap.width || 1) * scale));
      canvas.height = Math.max(1, Math.round((bitmap.height || 1) * scale));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      return canvas;
    } catch { /* Fall back to HTMLImageElement below. */ }
  }

  return new Promise(resolve => {
    const Img = win.Image || globalThis.Image;
    if (!Img) { resolve(null); return; }
    const img = new Img();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 1000;
        const h = img.naturalHeight || img.height || 800;
        const scale = Math.min(1, MAX_SOURCE_EDGE / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function loadImageAttachment(doc, file, pageIndex) {
  const dataUrl = await readAsDataUrl(file);
  const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  const canvas = await decodeImageToCanvas(doc, file, dataUrl);
  if (canvas) {
    const scout = canvasToEncoded(doc, canvas, SCOUT_EDGE, 0.84);
    const thumb = canvasToEncoded(doc, canvas, THUMB_EDGE, 0.72);
    return {
      id: `att-${Date.now()}-${pageIndex}-${Math.random().toString(36).slice(2, 6)}`,
      pageIndex,
      label: file.name || `image-${pageIndex + 1}.jpg`,
      kind: 'image',
      canvas,
      sourceWidth: canvas.width,
      sourceHeight: canvas.height,
      mediaType: scout.mediaType,
      data: scout.data,
      dataUrl: scout.dataUrl,
      thumbUrl: thumb.dataUrl,
      width: scout.width,
      height: scout.height,
    };
  }
  if (!match) throw new Error('Unsupported or unreadable image file.');
  const mediaType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const data = match[2];
  return {
    id: `att-${Date.now()}-${pageIndex}-${Math.random().toString(36).slice(2, 6)}`,
    pageIndex,
    label: file.name || `image-${pageIndex + 1}`,
    kind: 'image',
    canvas: null,
    sourceWidth: 1000,
    sourceHeight: 800,
    mediaType,
    data,
    dataUrl,
    thumbUrl: dataUrl,
    width: 1000,
    height: 800,
  };
}

async function loadPdfAttachment(doc, file, startIndex, remainingSlots, onProgress) {
  const pdfjs = await loadPdfJs();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: true, disableFontFace: false });
  const pdf = await task.promise;
  const totalPages = pdf.numPages || 0;
  const toRender = Math.min(totalPages, remainingSlots);
  const pages = [];

  try {
    for (let p = 1; p <= toRender; p++) {
      onProgress?.({ page: p, total: toRender, fileName: file.name || 'document.pdf' });
      const pdfPage = await pdf.getPage(p);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const longest = Math.max(baseViewport.width || 1, baseViewport.height || 1);
      const scale = Math.min(2.6, Math.max(1.2, MAX_SOURCE_EDGE / longest));
      const viewport = pdfPage.getViewport({ scale });
      const canvas = doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
      pdfPage.cleanup?.();

      const scout = canvasToEncoded(doc, canvas, SCOUT_EDGE, 0.84);
      const thumb = canvasToEncoded(doc, canvas, THUMB_EDGE, 0.72);
      const pageIndex = startIndex + pages.length;
      pages.push({
        id: `att-${Date.now()}-${pageIndex}-${Math.random().toString(36).slice(2, 6)}`,
        pageIndex,
        label: `${file.name || 'playbook.pdf'} · p.${p}`,
        kind: 'pdf-page',
        pdfPageNumber: p,
        pdfTotalPages: totalPages,
        canvas,
        sourceWidth: canvas.width,
        sourceHeight: canvas.height,
        mediaType: scout.mediaType,
        data: scout.data,
        dataUrl: scout.dataUrl,
        thumbUrl: thumb.dataUrl,
        width: scout.width,
        height: scout.height,
      });
    }
  } finally {
    await pdf.destroy?.();
  }

  return { pages, skippedPages: Math.max(0, totalPages - toRender) };
}

export async function loadVisionAttachments(files, { doc = document, existingCount = 0, maxPages = VISION_LIMITS.maxPages, onProgress } = {}) {
  const list = [...(files || [])].filter(Boolean);
  const pages = [];
  let skippedPages = 0;
  let rejectedFiles = 0;

  for (const file of list) {
    const remaining = maxPages - (existingCount + pages.length);
    if (remaining <= 0) {
      skippedPages++;
      continue;
    }
    if (!isSupportedVisionFile(file) || (file.size && file.size > MAX_FILE_BYTES)) {
      rejectedFiles++;
      continue;
    }
    if (isPdfFile(file)) {
      const result = await loadPdfAttachment(doc, file, existingCount + pages.length, remaining, onProgress);
      pages.push(...result.pages);
      skippedPages += result.skippedPages;
    } else {
      const page = await loadImageAttachment(doc, file, existingCount + pages.length);
      pages.push(page);
    }
  }

  return { pages, skippedPages, rejectedFiles };
}

export function cropVisionPage(page, bbox, { doc = document, isFullFrame = false, maxEdge = CROP_EDGE, padding = 0.03, quality = 0.86 } = {}) {
  if (!page?.canvas || !page.canvas.width || !page.canvas.height) {
    return {
      mediaType: page?.mediaType || 'image/jpeg',
      data: page?.data || '',
      dataUrl: page?.dataUrl || '',
      width: page?.width || 1000,
      height: page?.height || 800,
    };
  }
  const src = page.canvas;
  const sw = src.width;
  const sh = src.height;
  const [rawX0, rawY0, rawX1, rawY1] = Array.isArray(bbox) && bbox.length === 4 ? bbox : [0, 0, 1, 1];
  const pad = isFullFrame ? 0 : padding;
  const x0 = Math.max(0, rawX0 - pad);
  const y0 = Math.max(0, rawY0 - pad);
  const x1 = Math.min(1, rawX1 + pad);
  const y1 = Math.min(1, rawY1 + pad);

  const sx = Math.min(Math.max(0, sw - 1), Math.floor(x0 * sw));
  const sy = Math.min(Math.max(0, sh - 1), Math.floor(y0 * sh));
  const cw = Math.max(1, Math.min(sw - sx, Math.max(16, Math.ceil((x1 - x0) * sw))));
  const ch = Math.max(1, Math.min(sh - sy, Math.max(16, Math.ceil((y1 - y0) * sh))));

  const scale = Math.min(1, maxEdge / Math.max(cw, ch));
  const dw = Math.max(1, Math.round(cw * scale));
  const dh = Math.max(1, Math.round(ch * scale));

  const cropCanvas = doc.createElement('canvas');
  cropCanvas.width = dw;
  cropCanvas.height = dh;
  const ctx = cropCanvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, dw, dh);

  const dataUrl = cropCanvas.toDataURL('image/jpeg', quality);
  cropCanvas.width = 0;
  cropCanvas.height = 0;
  const comma = dataUrl.indexOf(',');
  return {
    mediaType: 'image/jpeg',
    data: comma >= 0 ? dataUrl.slice(comma + 1) : '',
    dataUrl,
    width: dw,
    height: dh,
  };
}

export function releaseVisionPages(pages = []) {
  for (const page of pages) {
    if (page?.canvas) {
      page.canvas.width = 0;
      page.canvas.height = 0;
      page.canvas = null;
    }
  }
}
