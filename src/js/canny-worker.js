/* Canny Edge Detection — runs in a Web Worker */
'use strict';

self.onmessage = function(e) {
  const { buffer, width, height, threshold } = e.data;
  const result = cannyEdge(new Uint8ClampedArray(buffer), width, height, threshold);
  // Transfer the buffer back to avoid copying
  self.postMessage({ buffer: result.buffer, width, height }, [result.buffer]);
};

function cannyEdge(src, w, h, threshold) {
  // 1. Grayscale
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
  }

  // 2. Gaussian blur (5×5, σ≈1.4)
  const kernel = [2,4,5,4,2, 4,9,12,9,4, 5,12,15,12,5, 4,9,12,9,4, 2,4,5,4,2];
  const blurred = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let ky = -2; ky <= 2; ky++) {
        for (let kx = -2; kx <= 2; kx++) {
          const ny = Math.min(Math.max(y + ky, 0), h - 1);
          const nx = Math.min(Math.max(x + kx, 0), w - 1);
          sum += gray[ny * w + nx] * kernel[(ky + 2) * 5 + (kx + 2)];
        }
      }
      blurred[y * w + x] = sum / 159;
    }
  }

  // 3. Sobel gradients
  const sobelX = [-1,0,1, -2,0,2, -1,0,1];
  const sobelY = [-1,-2,-1, 0,0,0, 1,2,1];
  const mag   = new Float32Array(w * h);
  const angle = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let sx = 0, sy = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const val = blurred[(y + ky) * w + (x + kx)];
          const ki  = (ky + 1) * 3 + (kx + 1);
          sx += val * sobelX[ki];
          sy += val * sobelY[ki];
        }
      }
      mag[y * w + x]   = Math.sqrt(sx * sx + sy * sy);
      angle[y * w + x] = Math.atan2(sy, sx) * (180 / Math.PI);
    }
  }

  // 4. Non-maximum suppression
  const nms = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const a = ((angle[idx] % 180) + 180) % 180;
      let q, r;
      if      (a < 22.5  || a >= 157.5) { q = mag[y * w + (x + 1)];     r = mag[y * w + (x - 1)]; }
      else if (a < 67.5)                 { q = mag[(y+1)*w + (x-1)];     r = mag[(y-1)*w + (x+1)]; }
      else if (a < 112.5)                { q = mag[(y+1)*w + x];          r = mag[(y-1)*w + x]; }
      else                               { q = mag[(y-1)*w + (x-1)];     r = mag[(y+1)*w + (x+1)]; }
      nms[idx] = (mag[idx] >= q && mag[idx] >= r) ? mag[idx] : 0;
    }
  }

  // 5. Double threshold
  let maxMag = 0;
  for (let i = 0; i < nms.length; i++) if (nms[i] > maxMag) maxMag = nms[i];
  const highThresh = maxMag * threshold;
  const lowThresh  = highThresh * 0.5;
  const STRONG = 255, WEAK = 75;
  const thresh = new Uint8Array(w * h);
  for (let i = 0; i < nms.length; i++) {
    if      (nms[i] >= highThresh) thresh[i] = STRONG;
    else if (nms[i] >= lowThresh)  thresh[i] = WEAK;
  }

  // 6. Hysteresis
  const out = new Uint8Array(thresh);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (thresh[y * w + x] !== WEAK) continue;
      const hasStrong =
        thresh[(y-1)*w+(x-1)]===STRONG || thresh[(y-1)*w+x]===STRONG || thresh[(y-1)*w+(x+1)]===STRONG ||
        thresh[y*w+(x-1)]===STRONG                                    || thresh[y*w+(x+1)]===STRONG     ||
        thresh[(y+1)*w+(x-1)]===STRONG || thresh[(y+1)*w+x]===STRONG || thresh[(y+1)*w+(x+1)]===STRONG;
      out[y * w + x] = hasStrong ? STRONG : 0;
    }
  }

  // Write RGBA output
  const result = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    result[i*4] = result[i*4+1] = result[i*4+2] = out[i];
    result[i*4+3] = 255;
  }
  return result;
}
