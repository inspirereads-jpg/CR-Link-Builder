// Browser-only helpers for the scanner: get a photo ready, read the text in it
// on the device, and shrink it for storage. Nothing here touches the network
// except fetching the open-source OCR engine — the photo itself never leaves
// the phone until you press Save.

// Pinned to an exact version and locked with a Subresource Integrity hash: this
// page handles financial documents, so a tampered copy of the script must fail
// to load rather than run. The engine's own worker, wasm core and language data
// are then fetched by the library from the same CDN (about 6–7 MB the first
// time, cached afterwards); those inner files are not covered by this hash.
const TESSERACT_VERSION = '5.1.1';
const TESSERACT_SRC = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/tesseract.min.js`;
const TESSERACT_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';

let loading = null;

export function loadTesseract() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Scanning only works in a browser.'));
  if (window.Tesseract) return Promise.resolve(window.Tesseract);

  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = TESSERACT_SRC;
      script.integrity = TESSERACT_SRI;
      script.crossOrigin = 'anonymous';
      script.async = true;
      script.onload = () => resolve(window.Tesseract);
      script.onerror = () => {
        loading = null; // let a retry try again
        reject(new Error('Could not load the text reader. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}

function loadImage(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't open that image. Try a JPEG or PNG photo."));
    };
    img.src = url;
  });
}

function drawScaled(img, scale) {
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; // transparent PNGs would otherwise turn black in JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

/**
 * OCR does best with text about 20px tall. Phone photos are far larger than
 * that (slow) and screenshots far smaller (unreadable), so scale toward a
 * 1000–2400px long side rather than using the photo as it comes.
 */
function ocrScale(longSide) {
  if (longSide > 2400) return 2400 / longSide;
  if (longSide < 1000) return Math.min(2, 1400 / longSide);
  return 1;
}

/**
 * Greyscale plus a percentile contrast stretch. Faded thermal receipts have
 * ink that is only slightly darker than the paper; stretching that range is
 * the single biggest accuracy gain available without a model.
 */
function enhance(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width, height } = canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const d = image.data;
  const hist = new Uint32Array(256);

  for (let i = 0; i < d.length; i += 4) {
    const g = ((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000) | 0;
    d[i] = d[i + 1] = d[i + 2] = g;
    hist[g] += 1;
  }

  const total = width * height;
  let lo = 0;
  let hi = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total * 0.01) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total * 0.01) {
      hi = v;
      break;
    }
  }
  if (hi - lo < 30) hi = Math.min(255, lo + 30);

  const range = hi - lo;
  for (let i = 0; i < d.length; i += 4) {
    let g = ((d[i] - lo) * 255) / range;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    d[i] = d[i + 1] = d[i + 2] = g;
  }

  ctx.putImageData(image, 0, 0);
}

/** A JPEG data URL under the size cap, lowering quality until it fits. */
function toStoredJpeg(img) {
  const longSide = Math.max(img.naturalWidth, img.naturalHeight);
  const canvas = drawScaled(img, Math.min(1, 1400 / longSide));

  let quality = 0.72;
  let url = canvas.toDataURL('image/jpeg', quality);
  while (url.length > 1_000_000 && quality > 0.4) {
    quality -= 0.1;
    url = canvas.toDataURL('image/jpeg', quality);
  }
  return url;
}

/**
 * Everything the scanner needs from one photo: a canvas prepared for reading,
 * and a small JPEG to keep as the original.
 */
export async function preparePhoto(file) {
  const { img, url } = await loadImage(file);

  try {
    const longSide = Math.max(img.naturalWidth, img.naturalHeight);
    const canvas = drawScaled(img, ocrScale(longSide));
    enhance(canvas);
    return { canvas, stored: toStoredJpeg(img) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Read the text in a prepared canvas, on this device. `onProgress` receives the
 * library's raw status messages ({status, progress}).
 */
export async function readText(canvas, onProgress) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker('eng', 1, {
    logger: (m) => onProgress && onProgress(m),
  });

  try {
    // Mode 6: one uniform block. Receipts are a single column of short lines,
    // and this keeps the wide gap between an item and its price on one line.
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(canvas);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}
