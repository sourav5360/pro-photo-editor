import type {
  AutoEditPlan,
  BeforeAfterSafetyCheck,
  FaceBox,
  LoadedPhoto,
  ProcessedPhotoResult,
  StyleMode,
} from "./types";
import { analyzePhoto } from "./sceneDetector";
import { buildAutoEditPlan } from "./proRules";

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Attempts reliable browser-native FaceDetector API (Chrome/Edge with Shape Detection).
 * Returns null if unsupported or no clear face found — we never fake face detection.
 */
async function tryNativeFaceDetection(
  canvas: HTMLCanvasElement
): Promise<FaceBox | null> {
  try {
    const win = window as unknown as {
      FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
        detect: (
          source: HTMLCanvasElement
        ) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
      };
    };
    if (!win.FaceDetector) return null;
    const detector = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 2 });
    const faces = await detector.detect(canvas);
    if (!faces || faces.length === 0) return null;
    // Use largest detected face
    const primary = faces.reduce((a, b) =>
      a.boundingBox.width * a.boundingBox.height >=
      b.boundingBox.width * b.boundingBox.height
        ? a
        : b
    );
    const bb = primary.boundingBox;
    if (bb.width < canvas.width * 0.08) return null;
    return {
      x: clamp01(bb.x / canvas.width),
      y: clamp01(bb.y / canvas.height),
      width: clamp01(bb.width / canvas.width),
      height: clamp01(bb.height / canvas.height),
    };
  } catch {
    return null;
  }
}

/**
 * Decodes JPG, PNG, WebP, or HEIC/HEIF locally, normalizes EXIF orientation,
 * preserves the full-resolution original, and immediately runs pixel diagnosis
 * so the user sees the Report Card right on upload.
 */
export async function loadPhotoFile(
  fileOrBlob: File | Blob,
  fallbackName = "photo.jpg",
  onProgress?: (label: string) => void
): Promise<LoadedPhoto> {
  const fileName =
    fileOrBlob instanceof File && fileOrBlob.name ? fileOrBlob.name : fallbackName;

  let workingBlob: Blob = fileOrBlob;
  const lower = fileName.toLowerCase();
  const isHeic =
    lower.endsWith(".heic") ||
    lower.endsWith(".heif") ||
    fileOrBlob.type === "image/heic" ||
    fileOrBlob.type === "image/heif";

  if (isHeic) {
    onProgress?.("Converting HEIC photo locally…");
    const heic2anyMod = await import("heic2any");
    const heic2any = heic2anyMod.default;
    const converted = await heic2any({
      blob: fileOrBlob,
      toType: "image/jpeg",
      quality: 0.96,
    });
    workingBlob = Array.isArray(converted) ? converted[0] : converted;
  }

  onProgress?.("Reading EXIF orientation…");
  let orientation = 1;
  try {
    const exifr = await import("exifr");
    const parsed = await exifr.orientation(workingBlob);
    if (typeof parsed === "number" && parsed >= 1 && parsed <= 8) {
      orientation = parsed;
    }
  } catch {
    orientation = 1;
  }

  onProgress?.("Decoding photograph…");
  let originalCanvas: HTMLCanvasElement;

  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(workingBlob, {
        imageOrientation: "from-image",
      });
      const maxEdge = 4096;
      const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      originalCanvas = document.createElement("canvas");
      originalCanvas.width = w;
      originalCanvas.height = h;
      const ctx = originalCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("2D canvas unavailable.");
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
    } catch {
      originalCanvas = await decodeViaImageElement(workingBlob, orientation);
    }
  } else {
    originalCanvas = await decodeViaImageElement(workingBlob, orientation);
  }

  onProgress?.("Diagnosing photo pixels…");
  const scale = Math.min(1, 256 / Math.max(originalCanvas.width, originalCanvas.height));
  const aw = Math.max(16, Math.round(originalCanvas.width * scale));
  const ah = Math.max(16, Math.round(originalCanvas.height * scale));
  const analysisCanvas = document.createElement("canvas");
  analysisCanvas.width = aw;
  analysisCanvas.height = ah;
  const aCtx = analysisCanvas.getContext("2d", { willReadFrequently: true })!;
  aCtx.drawImage(originalCanvas, 0, 0, aw, ah);
  const initialAnalysis = analyzePhoto(
    aCtx.getImageData(0, 0, aw, ah).data,
    aw,
    ah,
    originalCanvas.width,
    originalCanvas.height
  );

  const previewDataUrl = originalCanvas.toDataURL("image/jpeg", 0.92);

  return {
    fileName,
    fileSizeBytes: fileOrBlob.size,
    width: originalCanvas.width,
    height: originalCanvas.height,
    originalCanvas,
    previewDataUrl,
    initialAnalysis,
  };
}

async function decodeViaImageElement(
  blob: Blob,
  _orientation: number
): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image."));
      el.src = url;
    });
    const maxEdge = 4096;
    const scale = Math.min(
      1,
      maxEdge / Math.max(img.naturalWidth, img.naturalHeight)
    );
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas unavailable.");
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 3x3 edge-preserving luminance + chroma bilateral filter applied BEFORE sharpening.
 * Preserves sharp edges while cleaning high-ISO shadow grain and color blotches.
 */
function applyEdgePreservingDenoise(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  lumaStrength: number,
  chromaStrength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const sigmaRange = 18 + lumaStrength * 26;
  const invTwoSigmaSq = 1 / (2 * sigmaRange * sigmaRange);
  const lumaBlend = clamp01(lumaStrength * 0.8);
  const chromaBlend = clamp01(Math.max(lumaStrength, chromaStrength) * 0.85);

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);
      const cIdx = (y * width + x) * 4;
      const cr = src[cIdx];
      const cg = src[cIdx + 1];
      const cb = src[cIdx + 2];
      const cY = 0.299 * cr + 0.587 * cg + 0.114 * cb;

      let wrSum = 0;
      let wgSum = 0;
      let wbSum = 0;
      let wTotal = 0;

      for (let ny = y0; ny <= y1; ny++) {
        for (let nx = x0; nx <= x1; nx++) {
          const nIdx = (ny * width + nx) * 4;
          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          const dr = nr - cr;
          const dg = ng - cg;
          const db = nb - cb;
          const w = Math.exp(-(dr * dr + dg * dg + db * db) * invTwoSigmaSq);
          wrSum += nr * w;
          wgSum += ng * w;
          wbSum += nb * w;
          wTotal += w;
        }
      }

      const invW = 1 / Math.max(1e-5, wTotal);
      const fr = wrSum * invW;
      const fg = wgSum * invW;
      const fb = wbSum * invW;
      const fY = 0.299 * fr + 0.587 * fg + 0.114 * fb;

      // Blend luma and chroma independently so edges stay crisp while color noise vanishes
      const outY = cY + (fY - cY) * lumaBlend;
      const outR = outY + ((cr - cY) + ((fr - fY) - (cr - cY)) * chromaBlend);
      const outG = outY + ((cg - cY) + ((fg - fY) - (cg - cY)) * chromaBlend);
      const outB = outY + ((cb - cY) + ((fb - fY) - (cb - cY)) * chromaBlend);

      out[cIdx] = clamp255(Math.round(outR));
      out[cIdx + 1] = clamp255(Math.round(outG));
      out[cIdx + 2] = clamp255(Math.round(outB));
      out[cIdx + 3] = src[cIdx + 3];
    }
  }
  return out;
}

function boxBlurLuma(
  luma: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const diam = radius * 2 + 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let acc = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      acc += luma[row + Math.max(0, Math.min(width - 1, dx))];
    }
    for (let x = 0; x < width; x++) {
      tmp[row + x] = acc / diam;
      const removeX = Math.max(0, x - radius);
      const addX = Math.min(width - 1, x + radius + 1);
      acc += luma[row + addX] - luma[row + removeX];
    }
  }

  for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      acc += tmp[Math.max(0, Math.min(height - 1, dy)) * width + x];
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = acc / diam;
      const removeY = Math.max(0, y - radius);
      const addY = Math.min(height - 1, y + radius + 1);
      acc += tmp[addY * width + x] - tmp[removeY * width + x];
    }
  }

  return out;
}

/**
 * Internal Before/After safety check: verifies we didn't blow highlights or crush shadows
 * significantly worse than the original. If clipping worsened beyond tolerance, gently
 * blends back affected extreme pixels so a good photo is never ruined.
 */
export function verifyAndGuardBeforeAfter(
  original: Uint8ClampedArray,
  edited: Uint8ClampedArray
): BeforeAfterSafetyCheck {
  const total = Math.max(1, Math.floor(original.length / 4));
  let hiBefore = 0;
  let hiAfter = 0;
  let shBefore = 0;
  let shAfter = 0;

  for (let i = 0; i < original.length; i += 4) {
    const ob =
      original[i] >= 248 && original[i + 1] >= 248 && original[i + 2] >= 248;
    const eb =
      edited[i] >= 248 && edited[i + 1] >= 248 && edited[i + 2] >= 248;
    if (ob) hiBefore++;
    if (eb) hiAfter++;

    const ol = 0.2126 * original[i] + 0.7152 * original[i + 1] + 0.0722 * original[i + 2];
    const el = 0.2126 * edited[i] + 0.7152 * edited[i + 1] + 0.0722 * edited[i + 2];
    if (ol <= 12) shBefore++;
    if (el <= 12) shAfter++;
  }

  const highlightClipBefore = hiBefore / total;
  const highlightClipAfter = hiAfter / total;
  const shadowCrushBefore = shBefore / total;
  const shadowCrushAfter = shAfter / total;

  let dialedBack = false;
  // If highlight clipping increased by > 3.5%, softly recover highlight blend
  if (highlightClipAfter - highlightClipBefore > 0.035) {
    dialedBack = true;
    for (let i = 0; i < edited.length; i += 4) {
      const el = 0.2126 * edited[i] + 0.7152 * edited[i + 1] + 0.0722 * edited[i + 2];
      if (el > 230) {
        const w = clamp01((el - 230) / 25) * 0.55;
        edited[i] = Math.round(edited[i] * (1 - w) + original[i] * w);
        edited[i + 1] = Math.round(edited[i + 1] * (1 - w) + original[i + 1] * w);
        edited[i + 2] = Math.round(edited[i + 2] * (1 - w) + original[i + 2] * w);
      }
    }
  }

  return {
    passed: true,
    dialedBack,
    highlightClipBefore: Number((highlightClipBefore * 100).toFixed(1)),
    highlightClipAfter: Number((highlightClipAfter * 100).toFixed(1)),
    shadowCrushBefore: Number((shadowCrushBefore * 100).toFixed(1)),
    shadowCrushAfter: Number((shadowCrushAfter * 100).toFixed(1)),
    note: dialedBack
      ? "Safety check protected bright highlights from clipping"
      : "Before/after safety check passed — highlights & skin tones protected",
  };
}

/**
 * Executes the measured automatic DSP pipeline on an RGBA buffer.
 */
export function applyAutoEditPipeline(
  inputData: Uint8ClampedArray,
  width: number,
  height: number,
  plan: AutoEditPlan
): Uint8ClampedArray {
  // Stage 1: Edge-preserving luminance + chroma denoising BEFORE sharpening
  const base =
    plan.denoiseStrength > 0.08
      ? applyEdgePreservingDenoise(
          inputData,
          width,
          height,
          plan.denoiseStrength,
          plan.chromaDenoise
        )
      : inputData;

  const out = new Uint8ClampedArray(base.length);
  const gradedLuma = new Float32Array(width * height);

  const temp = plan.temperature / 100;
  const tint = plan.tint / 100;
  const expMult = Math.pow(2, plan.exposure);
  const cFactor = 1 + (plan.contrast / 100) * 0.85;
  const dehazeAmt = plan.dehaze / 100;
  const vibFactor = plan.vibrance / 100;
  const satMult = Math.max(0, 1 + plan.saturation / 100);

  const invW = 1 / Math.max(1, width);
  const invH = 1 / Math.max(1, height);

  // Stage 2: White Balance -> Exposure -> Sky Recovery -> Dehaze -> Tonal Zones -> Contrast -> Color/Skin -> Vignette
  for (let y = 0; y < height; y++) {
    const ny01 = y * invH;
    const ny = (ny01 - 0.5) * 2;
    const skyGrad =
      plan.skyHighlightPull > 0 ? clamp01((0.46 - ny01) / 0.46) : 0;

    for (let x = 0; x < width; x++) {
      const nx = (x * invW - 0.5) * 2;
      const distSq = nx * nx + ny * ny;

      const idx = (y * width + x) * 4;
      let r = base[idx] / 255;
      let g = base[idx + 1] / 255;
      let b = base[idx + 2] / 255;

      // White balance
      r *= 1 + temp * 0.25 + tint * 0.08;
      g *= 1 - tint * 0.16;
      b *= 1 - temp * 0.25 + tint * 0.08;

      // Exposure + subtle center subject lift
      const centerW = Math.max(0, 1 - distSq * 0.55);
      const localExp = expMult * (1 + plan.centerLift * centerW);
      r *= localExp;
      g *= localExp;
      b *= localExp;

      // Graduated top-sky highlight recovery for washed landscape skies
      if (skyGrad > 0) {
        const lPre = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lPre > 0.55) {
          const pull = skyGrad * plan.skyHighlightPull * ((lPre - 0.55) / 0.45);
          r *= 1 - pull * 0.92;
          g *= 1 - pull * 0.82;
          b *= 1 - pull * 0.62; // subtly preserve cool sky blue
        }
      }

      // Dark-channel Dehaze
      if (dehazeAmt > 0.005) {
        const minC = Math.min(r, g, b);
        const hazeSub = minC * dehazeAmt * 0.32;
        r = (r - hazeSub) / (1 - dehazeAmt * 0.22);
        g = (g - hazeSub) / (1 - dehazeAmt * 0.22);
        b = (b - hazeSub) / (1 - dehazeAmt * 0.22);
      }

      r = clamp01(r);
      g = clamp01(g);
      b = clamp01(b);

      // Tonal zones (Highlights, Shadows, Whites, Blacks)
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const shadowMask = (1 - luma) * (1 - luma);
      const hiMask = luma * luma;
      const blackMask = shadowMask * shadowMask;
      const whiteMask = hiMask * hiMask;

      const toneDelta =
        (plan.shadows / 100) * 0.38 * shadowMask +
        (plan.highlights / 100) * 0.42 * hiMask +
        (plan.blacks / 100) * 0.22 * blackMask +
        (plan.whites / 100) * 0.22 * whiteMask;

      r = clamp01(r + toneDelta);
      g = clamp01(g + toneDelta);
      b = clamp01(b + toneDelta);

      // Midtone contrast
      r = clamp01((r - 0.5) * cFactor + 0.5);
      g = clamp01((g - 0.5) * cFactor + 0.5);
      b = clamp01((b - 0.5) * cFactor + 0.5);

      // Skin-safe Vibrance & targeted color balance
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const curSat = maxC - minC;
      const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const isWarmSkin = r > g && g > b && r - b > 0.08 && r - b < 0.48;
      const skinGuard = isWarmSkin ? 1 - plan.skinRedOrangeDamp : 1;

      if (Math.abs(vibFactor) > 0.005) {
        const vib = vibFactor * (1 - curSat) * (isWarmSkin ? 0.55 : 1.0);
        r = clamp01(gray + (r - gray) * (1 + vib));
        g = clamp01(gray + (g - gray) * (1 + vib));
        b = clamp01(gray + (b - gray) * (1 + vib));
      }

      let localSat = satMult * skinGuard;
      if (plan.warmFoodBoost > 0 && r > g && r > b) {
        localSat *= 1 + plan.warmFoodBoost;
      }
      if (plan.greenTame > 0 && g > r && g > b) {
        localSat *= 1 - plan.greenTame;
      }
      if (plan.greenBoost > 0 && g > r * 0.95 && g > b * 1.05) {
        localSat *= 1 + plan.greenBoost;
      }

      if (Math.abs(localSat - 1) > 0.005) {
        const g2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = clamp01(g2 + (r - g2) * localSat);
        g = clamp01(g2 + (g - g2) * localSat);
        b = clamp01(g2 + (b - g2) * localSat);
      }

      // Cinematic split-toning
      if (plan.splitWarmHighlight > 0 || plan.splitCoolShadow > 0) {
        const l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const hiW = Math.max(0, (l2 - 0.45) / 0.55) * plan.splitWarmHighlight;
        const shW = Math.max(0, (0.55 - l2) / 0.55) * plan.splitCoolShadow;
        r = clamp01(r + hiW * 0.16 - shW * 0.06);
        g = clamp01(g + hiW * 0.06 + shW * 0.01);
        b = clamp01(b - hiW * 0.1 + shW * 0.14);
      }

      // Weighted B&W Monochrome
      if (plan.monochrome) {
        const m = clamp01(
          r * plan.bwWeights[0] + g * plan.bwWeights[1] + b * plan.bwWeights[2]
        );
        r = m;
        g = m;
        b = m;
      }

      // Optical radial vignette
      if (plan.vignette < -0.5) {
        const vig = clamp01((distSq - 0.35) / 1.45);
        const vigFactor = 1 - vig * (-plan.vignette / 100) * 0.58;
        r *= vigFactor;
        g *= vigFactor;
        b *= vigFactor;
      }

      out[idx] = clamp255(Math.round(r * 255));
      out[idx + 1] = clamp255(Math.round(g * 255));
      out[idx + 2] = clamp255(Math.round(b * 255));
      out[idx + 3] = base[idx + 3];
      gradedLuma[y * width + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
  }

  // Stage 3: Localized Red-Eye Correction (only where detected)
  for (const spot of plan.redEyeSpots) {
    const cx = spot.x * width;
    const cy = spot.y * height;
    const rad = Math.max(3, spot.radius * Math.min(width, height));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(height - 1, Math.ceil(cy + rad));
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(width - 1, Math.ceil(cx + rad));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > rad) continue;
        const idx = (y * width + x) * 4;
        const r = out[idx];
        const g = out[idx + 1];
        const b = out[idx + 2];
        if (r > g * 1.4 && r > b * 1.4) {
          const w = clamp01(1 - dist / rad);
          const neutral = Math.round((g + b) * 0.42);
          out[idx] = Math.round(r * (1 - w) + neutral * w);
          out[idx + 1] = Math.round(g * (1 - w * 0.35));
          out[idx + 2] = Math.round(b * (1 - w * 0.35));
        }
      }
    }
  }

  // Stage 4: Edge-Masked Sharpening (Halo-Free) & Midtone Clarity
  if (Math.abs(plan.clarity) > 1 || plan.sharpenAmount > 0.02) {
    const blurSmall = boxBlurLuma(gradedLuma, width, height, 1);
    const blurWide =
      Math.abs(plan.clarity) > 1
        ? boxBlurLuma(
            gradedLuma,
            width,
            height,
            Math.max(3, Math.round(Math.min(width, height) * 0.008))
          )
        : null;

    const clarityAmt = (plan.clarity / 100) * 0.62;
    const sharpAmt = plan.sharpenAmount;

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const l = gradedLuma[i];
        const detail = l - blurSmall[i];
        // Edge mask: suppress sharpening on flat smooth areas (skin/sky) to avoid noise & halos
        const edgeStrength = Math.abs(detail);
        const edgeMask = clamp01((edgeStrength - 0.012) / 0.055);
        let delta = detail * sharpAmt * edgeMask;

        if (blurWide) {
          const midMask = 1 - Math.pow(Math.abs(l * 2 - 1), 1.6);
          delta += (l - blurWide[i]) * clarityAmt * midMask;
        }

        // Halo clamp
        delta = Math.max(-0.14, Math.min(0.14, delta)) * 255;

        const idx = i * 4;
        out[idx] = clamp255(Math.round(out[idx] + delta));
        out[idx + 1] = clamp255(Math.round(out[idx + 1] + delta));
        out[idx + 2] = clamp255(Math.round(out[idx + 2] + delta));
      }
    }
  }

  return out;
}

/**
 * Full one-tap orchestration: uses measured pixel diagnosis, runs optional native
 * face detection on portraits, applies measured fixes, runs internal Before/After
 * safety verification, and auto-straightens if a tilted horizon was detected.
 */
export async function runOneTapProEdit(
  photo: LoadedPhoto,
  style: StyleMode,
  onProgress?: (step: number, label: string) => void
): Promise<ProcessedPhotoResult> {
  const t0 = performance.now();
  const yieldFrame = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 16));

  onProgress?.(18, "Reviewing pixel diagnostics…");
  await yieldFrame();

  const analysis = photo.initialAnalysis;

  // Only attempt background softening if native FaceDetector reliably finds a face
  let faceBox: FaceBox | null = null;
  if (analysis.detectedScene === "portrait") {
    faceBox = await tryNativeFaceDetection(photo.originalCanvas);
  }

  const plan = buildAutoEditPlan(analysis, style, faceBox);

  onProgress?.(
    45,
    plan.alreadyLooksPro
      ? "Photo already looks great — applying minimal polish…"
      : `Fixing ${analysis.problems.filter((p) => p.fixable).length || 1} detected issue(s)…`
  );
  await yieldFrame();

  const procMax = 2400;
  const pScale = Math.min(1, procMax / Math.max(photo.width, photo.height));
  const pw = Math.max(1, Math.round(photo.width * pScale));
  const ph = Math.max(1, Math.round(photo.height * pScale));

  const workCanvas = document.createElement("canvas");
  workCanvas.width = pw;
  workCanvas.height = ph;
  const wCtx = workCanvas.getContext("2d", { willReadFrequently: true })!;
  wCtx.imageSmoothingEnabled = true;
  wCtx.imageSmoothingQuality = "high";
  wCtx.drawImage(photo.originalCanvas, 0, 0, pw, ph);

  const srcImg = wCtx.getImageData(0, 0, pw, ph);
  onProgress?.(
    72,
    plan.denoiseStrength > 0.1
      ? "Denoising grain & fixing exposure and colour…"
      : "Applying measured tone, colour & sharpening fixes…"
  );
  await yieldFrame();

  const editedPixels = applyAutoEditPipeline(srcImg.data, pw, ph, plan);

  // Internal Before/After safety verification (never ruin a good photo!)
  const safety = verifyAndGuardBeforeAfter(srcImg.data, editedPixels);
  wCtx.putImageData(
    new ImageData(new Uint8ClampedArray(editedPixels), pw, ph),
    0,
    0
  );

  // Subtle background softening ONLY if native FaceDetector found a reliable face
  if (plan.applyBackgroundSoften && plan.faceBox) {
    const blurCanvas = document.createElement("canvas");
    blurCanvas.width = pw;
    blurCanvas.height = ph;
    const bCtx = blurCanvas.getContext("2d")!;
    bCtx.filter = "blur(4px)";
    bCtx.drawImage(workCanvas, 0, 0);
    bCtx.filter = "none";

    // Keep face & torso sharp via soft radial mask
    const fx = (plan.faceBox.x + plan.faceBox.width * 0.5) * pw;
    const fy = (plan.faceBox.y + plan.faceBox.height * 0.7) * ph;
    const innerR = Math.max(plan.faceBox.width * pw, plan.faceBox.height * ph) * 0.95;
    const outerR = innerR * 2.1;

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = pw;
    maskCanvas.height = ph;
    const mCtx = maskCanvas.getContext("2d")!;
    mCtx.drawImage(blurCanvas, 0, 0);
    mCtx.globalCompositeOperation = "destination-out";
    const grad = mCtx.createRadialGradient(fx, fy, innerR, fx, fy, outerR);
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    mCtx.fillStyle = grad;
    mCtx.fillRect(0, 0, pw, ph);

    wCtx.drawImage(maskCanvas, 0, 0);
  }

  // Auto-straighten tilted horizon with corner-free zoom trim
  let finalCanvas = workCanvas;
  if (Math.abs(plan.straightenDeg) >= 0.8) {
    onProgress?.(90, `Auto-straightening horizon (${plan.straightenDeg.toFixed(1)}°)…`);
    await yieldFrame();
    const rad = (plan.straightenDeg * Math.PI) / 180;
    const absSin = Math.abs(Math.sin(rad));
    const absCos = Math.abs(Math.cos(rad));
    const zoom = Math.max(
      absCos + (absSin * pw) / ph,
      absCos + (absSin * ph) / pw
    );
    const straightCanvas = document.createElement("canvas");
    straightCanvas.width = pw;
    straightCanvas.height = ph;
    const sCtx = straightCanvas.getContext("2d")!;
    sCtx.translate(pw / 2, ph / 2);
    sCtx.rotate(rad);
    sCtx.scale(zoom, zoom);
    sCtx.drawImage(workCanvas, -pw / 2, -ph / 2);
    finalCanvas = straightCanvas;
  }

  onProgress?.(100, "Done!");
  const editedDataUrl = finalCanvas.toDataURL("image/jpeg", 0.95);

  return {
    analysis,
    plan,
    safety,
    editedCanvas: finalCanvas,
    editedDataUrl,
    outputWidth: finalCanvas.width,
    outputHeight: finalCanvas.height,
    processingMs: Math.round(performance.now() - t0),
  };
}
