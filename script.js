const canvas = document.getElementById('asciiCanvas');
const ctx = canvas.getContext('2d', { alpha: false });
const video = document.getElementById('srcVideo');
const audio = document.getElementById('bgMusic');
const overlay = document.getElementById('overlay');
const hud = document.getElementById('hud');

// Trimmer Elements
const trimmerModal = document.getElementById('trimmerModal');
const waveCanvas = document.getElementById('waveCanvas');
const waveCtx = waveCanvas.getContext('2d');
const waveformWrapper = document.getElementById('waveformWrapper');
const selectionWindow = document.getElementById('selectionWindow');
const playhead = document.getElementById('playhead');
const timeRangeDisplay = document.getElementById('timeRangeDisplay');
const trackTitle = document.getElementById('trackTitle');

// ASCII Settings
const density = " .`',:;~+-=*#%@Ñ";
let gridCols = 190;
let styleMode = 0;
const styleNames = ["Silver", "Color", "Cyber"];

let isUsingVideo = true;
let fallbackImg = null;
let isInitialized = false;

// Reveal & Camera State
let revealProgress = 0;
let currentZoom = 1.0;
let targetZoom = 1.0;
let panX = 0;
let panY = 0;
let isDraggingCanvas = false;
let dragStart = { x: 0, y: 0 };
let autoZoomPhase = true;
let startTime = 0;

// Audio Trimmer State (Instagram Story Style)
let clipStart = 0;        // Start time in seconds
let clipDuration = 15;    // Selected segment length (0 = full song)
let totalDuration = 0;
let isDraggingWindow = false;
let windowDragOffsetX = 0;
let waveformPeaks = [];

// Organic noise map for reveal wave
const noiseMap = new Float32Array(400 * 400);
for (let i = 0; i < noiseMap.length; i++) noiseMap[i] = Math.random() * 0.22;

const offCanvas = document.createElement('canvas');
const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

// Mouse interaction
const mouse = { x: -9999, y: -9999 };
window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;

  if (isDraggingCanvas) {
    panX = e.clientX - dragStart.x;
    panY = e.clientY - dragStart.y;
  }

  if (isDraggingWindow && totalDuration > 0) {
    handleScrubDrag(e.clientX);
  }
});

// Touch support for mobile waveform dragging
window.addEventListener('touchmove', (e) => {
  if (isDraggingWindow && totalDuration > 0) {
    handleScrubDrag(e.touches[0].clientX);
  }
}, { passive: true });

canvas.addEventListener('mousedown', (e) => {
  isDraggingCanvas = true;
  autoZoomPhase = false;
  dragStart.x = e.clientX - panX;
  dragStart.y = e.clientY - panY;
});

window.addEventListener('mouseup', () => {
  isDraggingCanvas = false;
  isDraggingWindow = false;
});
window.addEventListener('touchend', () => { isDraggingWindow = false; });

window.addEventListener('wheel', (e) => {
  autoZoomPhase = false;
  targetZoom = Math.min(3.0, Math.max(0.7, targetZoom - e.deltaY * 0.001));
  document.getElementById('zoomSlider').value = targetZoom.toFixed(2);
}, { passive: true });

// Format seconds to M:SS
function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// Decode Audio File & Generate Visual Waveform Bars
async function analyzeWaveform(arrayBuffer) {
  try {
    const tempCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await tempCtx.decodeAudioData(arrayBuffer);
    const rawData = audioBuffer.getChannelData(0);
    const bars = 110;
    const blockSize = Math.floor(rawData.length / bars);
    waveformPeaks = [];

    for (let i = 0; i < bars; i++) {
      let sum = 0;
      for (let j = 0; j < blockSize; j++) {
        sum += Math.abs(rawData[i * blockSize + j]);
      }
      waveformPeaks.push(sum / blockSize);
    }

    const maxPeak = Math.max(...waveformPeaks, 0.01);
    waveformPeaks = waveformPeaks.map(p => p / maxPeak);
    drawWaveform();
    tempCtx.close();
  } catch (err) {
    // Fallback decorative waveform if default file CORS blocks decode
    waveformPeaks = Array.from({ length: 110 }, (_, i) => 0.25 + 0.7 * Math.abs(Math.sin(i * 0.22) * Math.cos(i * 0.07)));
    drawWaveform();
  }
}

function drawWaveform() {
  const rect = waveformWrapper.getBoundingClientRect();
  waveCanvas.width = rect.width * (window.devicePixelRatio || 1);
  waveCanvas.height = rect.height * (window.devicePixelRatio || 1);
  waveCtx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);

  const w = rect.width;
  const h = rect.height;
  waveCtx.clearRect(0, 0, w, h);

  const barCount = waveformPeaks.length || 110;
  const step = w / barCount;
  const barW = Math.max(2, step * 0.58);

  for (let i = 0; i < barCount; i++) {
    const peak = waveformPeaks[i] || 0.3;
    const barH = Math.max(6, peak * (h * 0.78));
    const x = i * step + (step - barW) / 2;
    const y = (h - barH) / 2;

    waveCtx.fillStyle = '#666';
    waveCtx.beginPath();
    waveCtx.roundRect(x, y, barW, barH, 2);
    waveCtx.fill();
  }
}

function updateSelectionUI() {
  totalDuration = audio.duration || 30;
  const activeDur = (clipDuration === 0 || clipDuration > totalDuration) ? totalDuration : clipDuration;
  if (clipStart + activeDur > totalDuration) {
    clipStart = Math.max(0, totalDuration - activeDur);
  }

  const leftPct = (clipStart / totalDuration) * 100;
  const widthPct = (activeDur / totalDuration) * 100;

  selectionWindow.style.left = `${leftPct}%`;
  selectionWindow.style.width = `${widthPct}%`;
  timeRangeDisplay.textContent = `${formatTime(clipStart)} - ${formatTime(clipStart + activeDur)}`;
}

function handleScrubDrag(clientX) {
  const rect = waveformWrapper.getBoundingClientRect();
  const activeDur = (clipDuration === 0 || clipDuration > totalDuration) ? totalDuration : clipDuration;
  const winWidthPx = (activeDur / totalDuration) * rect.width;

  let newLeftPx = clientX - rect.left - windowDragOffsetX;
  newLeftPx = Math.max(0, Math.min(rect.width - winWidthPx, newLeftPx));

  clipStart = (newLeftPx / rect.width) * totalDuration;
  audio.currentTime = clipStart;
  updateSelectionUI();
}

// Drag & Click Events on Waveform
selectionWindow.addEventListener('mousedown', (e) => {
  e.stopPropagation();
  isDraggingWindow = true;
  const winRect = selectionWindow.getBoundingClientRect();
  windowDragOffsetX = e.clientX - winRect.left;
});

selectionWindow.addEventListener('touchstart', (e) => {
  e.stopPropagation();
  isDraggingWindow = true;
  const winRect = selectionWindow.getBoundingClientRect();
  windowDragOffsetX = e.touches[0].clientX - winRect.left;
}, { passive: true });

waveformWrapper.addEventListener('mousedown', (e) => {
  if (!totalDuration) return;
  const rect = waveformWrapper.getBoundingClientRect();
  const activeDur = (clipDuration === 0 || clipDuration > totalDuration) ? totalDuration : clipDuration;
  const clickRatio = (e.clientX - rect.left) / rect.width;
  clipStart = Math.max(0, Math.min(totalDuration - activeDur, clickRatio * totalDuration - activeDur / 2));
  audio.currentTime = clipStart;
  updateSelectionUI();
});

// Duration Pill Buttons (15s / 30s / 45s / Full)
document.querySelectorAll('.dur-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.dur-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    clipDuration = parseInt(btn.dataset.dur, 10);
    audio.currentTime = clipStart;
    updateSelectionUI();
  });
});

document.getElementById('openTrimmerBtn').addEventListener('click', () => {
  trimmerModal.classList.toggle('hidden');
  if (!trimmerModal.classList.contains('hidden')) {
    drawWaveform();
    updateSelectionUI();
  }
});

document.getElementById('doneTrimBtn').addEventListener('click', () => {
  trimmerModal.classList.add('hidden');
  audio.currentTime = clipStart;
  audio.play();
  triggerReplay(); // Sync visual reveal with your chosen beat drop!
});

// Web Audio API Analyzer
let audioCtx, analyser, dataArray;
function setupAudio() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaElementSource(audio);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
  analyser.connect(audioCtx.destination);
  dataArray = new Uint8Array(analyser.frequencyBinCount);
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  canvas.style.width = `${window.innerWidth}px`;
  canvas.style.height = `${window.innerHeight}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function triggerReplay() {
  revealProgress = 0;
  currentZoom = 1.0;
  targetZoom = 1.0;
  panX = 0;
  panY = 0;
  autoZoomPhase = true;
  startTime = performance.now();
  if (isUsingVideo) {
    video.currentTime = 0;
    video.play();
  }
}

function loadFallbackImage(src) {
  isUsingVideo = false;
  fallbackImg = new Image();
  fallbackImg.crossOrigin = "Anonymous";
  fallbackImg.src = src;
  fallbackImg.onload = () => triggerReplay();
}

video.addEventListener('error', () => loadFallbackImage('portrait.jpg'));

audio.addEventListener('loadedmetadata', () => {
  totalDuration = audio.duration;
  updateSelectionUI();
});

// Main Render & Precision Audio Loop
function renderLoop(now) {
  const elapsed = (now - startTime) / 1000;

  // Enforce Instagram-style custom segment loop
  if (totalDuration > 0 && !audio.paused) {
    const activeDur = (clipDuration === 0 || clipDuration > totalDuration) ? totalDuration : clipDuration;
    const clipEnd = Math.min(totalDuration, clipStart + activeDur);

    if (audio.currentTime >= clipEnd || audio.currentTime < clipStart - 0.15) {
      audio.currentTime = clipStart;
    }

    // Move green playhead inside the selection box
    const progressInClip = Math.max(0, Math.min(1, (audio.currentTime - clipStart) / activeDur));
    playhead.style.left = `${progressInClip * 100}%`;
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

  let bass = 0;
  if (analyser) {
    analyser.getByteFrequencyData(dataArray);
    bass = (dataArray[1] + dataArray[2] + dataArray[3] + dataArray[4]) / 4;
  }
  const bassFactor = bass / 255;

  const source = isUsingVideo ? video : fallbackImg;
  if (!source || (isUsingVideo && video.readyState < 2) || (!isUsingVideo && !fallbackImg.complete)) {
    requestAnimationFrame(renderLoop);
    return;
  }

  const srcW = isUsingVideo ? video.videoWidth : fallbackImg.width;
  const srcH = isUsingVideo ? video.videoHeight : fallbackImg.height;
  if (!srcW || !srcH) {
    requestAnimationFrame(renderLoop);
    return;
  }

  if (revealProgress < 1.35) revealProgress += 0.011;

  if (autoZoomPhase && elapsed > 3.2 && elapsed < 9.5) {
    targetZoom = 1.0 + Math.min(0.42, (elapsed - 3.2) * 0.085);
    document.getElementById('zoomSlider').value = targetZoom.toFixed(2);
  }
  currentZoom += (targetZoom - currentZoom) * 0.06;

  const cols = gridCols;
  const aspect = srcH / srcW;
  const rows = Math.floor(cols * aspect * 0.52);

  offCanvas.width = cols;
  offCanvas.height = rows;

  offCtx.save();
  if (!isUsingVideo) {
    const breath = 1 + Math.sin(elapsed * 1.8) * 0.015;
    const swayX = Math.sin(elapsed * 1.1) * 1.5;
    offCtx.translate(cols / 2 + swayX, rows / 2);
    offCtx.scale(breath, breath);
    offCtx.translate(-cols / 2, -rows / 2);
  }
  offCtx.drawImage(source, 0, 0, cols, rows);
  offCtx.restore();

  const pixels = offCtx.getImageData(0, 0, cols, rows).data;

  const baseCellW = Math.min((window.innerWidth * 0.88) / cols, (window.innerHeight * 0.90) / (rows * 1.15));
  const zoomWithBeat = currentZoom + bassFactor * 0.025;
  const cellW = baseCellW * zoomWithBeat;
  const cellH = cellW * 1.15;

  const totalW = cols * cellW;
  const totalH = rows * cellH;
  const startX = (window.innerWidth - totalW) / 2 + panX;
  const startY = (window.innerHeight - totalH) / 2 + panY + (currentZoom - 1) * (totalH * 0.14);

  const fontSize = Math.max(4, cellH * 1.08);
  ctx.font = `bold ${fontSize}px Consolas, monospace`;
  ctx.textBaseline = 'top';

  const contrast = 1.35;

  for (let y = 0; y < rows; y++) {
    const rowNorm = y / rows;
    if (rowNorm > revealProgress) break;

    const screenY = startY + y * cellH;
    if (screenY < -cellH || screenY > window.innerHeight) continue;

    for (let x = 0; x < cols; x++) {
      const idx = (y * cols + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];

      let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lum = Math.max(0, Math.min(1, (lum - 0.5) * contrast + 0.5));
      if (lum < 0.08) continue;

      const noiseOffset = noiseMap[(y * 197 + x) % noiseMap.length];
      if (rowNorm + noiseOffset > revealProgress) continue;

      const char = density[Math.floor(lum * (density.length - 1))];

      let drawX = startX + x * cellW;
      let drawY = screenY;

      const dx = drawX - mouse.x;
      const dy = drawY - mouse.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < 4900 && distSq > 1) {
        const dist = Math.sqrt(distSq);
        const push = (70 - dist) * 0.18;
        drawX += (dx / dist) * push;
        drawY += (dy / dist) * push;
      }

      if (styleMode === 0) {
        const val = Math.min(255, Math.floor(lum * 255 + bassFactor * 35));
        ctx.fillStyle = `rgb(${val},${val},${val})`;
      } else if (styleMode === 1) {
        const boost = bassFactor * 30;
        ctx.fillStyle = `rgb(${Math.min(255, r + boost)},${Math.min(255, g + boost)},${Math.min(255, b + boost)})`;
      } else {
        const val = Math.min(255, Math.floor(lum * 255 + bassFactor * 35));
        ctx.fillStyle = `rgb(0,${val},${Math.floor(val * 0.72)})`;
      }

      ctx.fillText(char, drawX, drawY);
    }
  }

  requestAnimationFrame(renderLoop);
}

// Launch Studio
document.getElementById('startBtn').addEventListener('click', () => {
  overlay.style.opacity = '0';
  setTimeout(() => overlay.classList.add('hidden'), 500);
  hud.classList.remove('hidden');

  if (!isInitialized) {
    resizeCanvas();
    setupAudio();
    isInitialized = true;
    requestAnimationFrame(renderLoop);

    // Build initial waveform for default song.mp3
    fetch('song.mp3')
      .then(res => res.arrayBuffer())
      .then(buf => analyzeWaveform(buf))
      .catch(() => analyzeWaveform(null));
  }

  triggerReplay();
  audio.currentTime = clipStart;
  audio.play();
  if (isUsingVideo) video.play();
});

// Upload Video or Photo
document.getElementById('mediaInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);

  if (file.type.startsWith('video/')) {
    isUsingVideo = true;
    video.src = url;
    video.play();
    triggerReplay();
  } else {
    video.pause();
    loadFallbackImage(url);
  }
});

// Upload Song -> Automatically Open Instagram-Style Waveform Trimmer
document.getElementById('audioInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  trackTitle.textContent = file.name.replace(/\.[^/.]+$/, "");
  clipStart = 0;
  audio.src = URL.createObjectURL(file);
  audio.play();
  document.getElementById('playPauseBtn').textContent = 'Pause';

  // Show trimmer UI immediately just like Instagram Story music selection
  trimmerModal.classList.remove('hidden');

  const reader = new FileReader();
  reader.onload = (ev) => analyzeWaveform(ev.target.result);
  reader.readAsArrayBuffer(file);
});

document.getElementById('resSlider').addEventListener('input', (e) => {
  gridCols = parseInt(e.target.value, 10);
});

document.getElementById('zoomSlider').addEventListener('input', (e) => {
  autoZoomPhase = false;
  targetZoom = parseFloat(e.target.value);
});

document.getElementById('replayBtn').addEventListener('click', () => {
  audio.currentTime = clipStart;
  triggerReplay();
});

document.getElementById('colorBtn').addEventListener('click', (e) => {
  styleMode = (styleMode + 1) % styleNames.length;
  e.target.textContent = styleNames[styleMode];
});

document.getElementById('playPauseBtn').addEventListener('click', (e) => {
  if (audio.paused) {
    audio.play();
    if (isUsingVideo) video.play();
    e.target.textContent = 'Pause';
  } else {
    audio.pause();
    if (isUsingVideo) video.pause();
    e.target.textContent = 'Play';
  }
});

window.addEventListener('resize', () => {
  resizeCanvas();
  if (!trimmerModal.classList.contains('hidden')) drawWaveform();
});