/*
 *  Copyright (c) 2015 The WebRTC project authors. All Rights Reserved.
 *
 *  Use of this source code is governed by a BSD-style license
 *  that can be found in the LICENSE file in the root of the source
 *  tree.
 */

'use strict';

// --- Filter registry ---
const FILTERS = {
  none:      { type: 'css' },
  blur:      { type: 'css' },
  grayscale: { type: 'css' },
  invert:    { type: 'css' },
  sepia:     { type: 'css' },
  canny:     { type: 'canvas', fn: cannyEdge },
};

// --- DOM ---
const snapshotButton   = document.querySelector('button#snapshot');
const filterSelect     = document.querySelector('select#filter');
const cannyControls    = document.querySelector('#canny-controls');
const cannySlider      = document.querySelector('#canny-threshold');
const cannySliderLabel = document.querySelector('#canny-threshold-value');
const video      = window.video  = document.querySelector('video');
const canvas     = window.canvas = document.querySelector('#snapshot-canvas');
const liveCanvas = document.querySelector('#live-canvas');
canvas.width  = 480;
canvas.height = 360;

// Offscreen canvas used to grab video frames (never added to DOM)
const grabCanvas = document.createElement('canvas');
const grabCtx    = grabCanvas.getContext('2d', { willReadFrequently: true });

const liveCtx = liveCanvas.getContext('2d');

// --- Canny threshold ---
let cannyThreshold = 0.15;
cannySlider.oninput = function() {
  cannyThreshold = this.value / 100;
  cannySliderLabel.textContent = this.value + '%';
};

// --- Live Canny preview ---
const LIVE_W = 480;
const LIVE_H = 360;
let liveActive = false;

grabCanvas.width  = LIVE_W;
grabCanvas.height = LIVE_H;
liveCanvas.width  = LIVE_W;
liveCanvas.height = LIVE_H;

function liveCannyLoop() {
  if (!liveActive) return;

  if (video.videoWidth) {
    grabCtx.drawImage(video, 0, 0, LIVE_W, LIVE_H);
    const frame = grabCtx.getImageData(0, 0, LIVE_W, LIVE_H);
    const result = cannyEdge(frame, cannyThreshold);
    liveCtx.putImageData(result, 0, 0);
  }

  setTimeout(liveCannyLoop, 33); // ~30fps target
}

function startLivePreview() {
  liveActive = true;
  liveCanvas.style.display = 'block';
  liveCannyLoop();
}

function stopLivePreview() {
  liveActive = false;
  liveCanvas.style.display = 'none';
}

// --- Filter select ---
filterSelect.onchange = function() {
  const filter = FILTERS[filterSelect.value];
  cannyControls.style.display = (filter.type === 'canvas') ? '' : 'none';
  video.className = (filter.type === 'css') ? filterSelect.value : '';
  if (filter.type === 'canvas') {
    // Use height:0 + overflow:hidden instead of display:none
    // so Firefox keeps decoding video frames
    video.style.position = 'absolute';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';
    startLivePreview();
  } else {
    video.style.position = '';
    video.style.width = '';
    video.style.height = '';
    video.style.opacity = '';
    video.style.pointerEvents = '';
    stopLivePreview();
  }
};

// --- Snapshot ---
snapshotButton.onclick = function() {
  const filter = FILTERS[filterSelect.value];
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  if (filter.type === 'css') {
    canvas.className = filterSelect.value;
  } else {
    canvas.className = '';
    ctx.putImageData(filter.fn(ctx.getImageData(0, 0, canvas.width, canvas.height), cannyThreshold), 0, 0);
  }
};

// --- Canny Edge Detection ---
function cannyEdge(imageData, threshold = 0.15) {
  const w = imageData.width;
  const h = imageData.height;
  const src = imageData.data;

  // 1. Grayscale
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
  }

  // 2. Gaussian blur (5x5)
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
      if      (a < 22.5  || a >= 157.5) { q = mag[y*w+(x+1)];     r = mag[y*w+(x-1)]; }
      else if (a < 67.5)                 { q = mag[(y+1)*w+(x-1)]; r = mag[(y-1)*w+(x+1)]; }
      else if (a < 112.5)                { q = mag[(y+1)*w+x];     r = mag[(y-1)*w+x]; }
      else                               { q = mag[(y-1)*w+(x-1)]; r = mag[(y+1)*w+(x+1)]; }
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
      if (thresh[y*w+x] !== WEAK) continue;
      const hasStrong =
        thresh[(y-1)*w+(x-1)]===STRONG || thresh[(y-1)*w+x]===STRONG || thresh[(y-1)*w+(x+1)]===STRONG ||
        thresh[y*w+(x-1)]===STRONG                                    || thresh[y*w+(x+1)]===STRONG     ||
        thresh[(y+1)*w+(x-1)]===STRONG || thresh[(y+1)*w+x]===STRONG || thresh[(y+1)*w+(x+1)]===STRONG;
      out[y*w+x] = hasStrong ? STRONG : 0;
    }
  }

  const result = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    result.data[i*4] = result.data[i*4+1] = result.data[i*4+2] = out[i];
    result.data[i*4+3] = 255;
  }
  return result;
}

// --- Camera ---
const constraints = { audio: false, video: true };

function handleSuccess(stream) {
  window.stream = stream;
  video.srcObject = stream;
}

function handleError(error) {
  console.log('navigator.MediaDevices.getUserMedia error: ', error.message, error.name);
}

navigator.mediaDevices.getUserMedia(constraints).then(handleSuccess).catch(handleError);
