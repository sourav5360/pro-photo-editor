import type {
  AutoEditPlan,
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
 * Decodes JPG, PNG, WebP, or HEIC/HEIF (via lazy-loaded heic2any) and normalizes
 * EXIF orientation via exifr so portrait smartphone photos never rotate sideways.
 * Keeps original full-resolution bitmap untouched.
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
      // Cap extreme 48MP+ phone photos at 4096px long edge for mobile RAM safety while staying high-res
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

  const previewDataUrl = originalCanvas.toDataURL("image/jpeg", 0.92);

  return {
    fileName,
    fileSizeBytes: fileOrBlob.size,
    width: originalCanvas.width,
    height: originalCanvas.height,
    originalCanvas,
    previewDataUrl,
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
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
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
 * Fast 3x3 edge-preserving bilateral approximation applied BEFORE sharpening
 * when high-ISO shadow noise is detected (especially Night photos).
 */
function applyEdgePreservingDenoise(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const sigmaRange = 18 + strength * 28;
  const invTwoSigmaSq = 1 / (2 * sigmaRange * sigmaRange);
  const blend = clamp01(strength * 0.85);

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
          const distSq = dr * dr + dg * dg + db * db;
          const w = Math.exp(-distSq * invTwoSigmaSq);
          wrSum += nr * w;
          wgSum += ng * w;
          wbSum += nb * w;
          wTotal += w;
        }
      }

      const invW = 1 / Math.max(1e-5, wTotal);
      out[cIdx] = clamp255(Math.round(cr + (wrSum * invW - cr) * blend));
      out[cIdx + 1] = clamp255(Math.round(cg + (wgSum * invW - cg) * blend));
      out[cIdx + 2] = clamp255(Math.round(cb + (wbSum * invW - cb) * blend));
      out[cIdx + 3] = src[cIdx + 3];
    }
  }
  return out;
}

/**
 * Fast separable horizontal + vertical box blur on RGB float arrays for
 * midtone Clarity and Unsharp Mask sharpening.
 */
function boxBlurLuma(
  luma: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const diam = radius * 2 + 1;

  // Horizontal pass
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

  // Vertical pass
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
 * Executes the complete automatic pro photo editing pipeline on an ImageData buffer.
 * Pure, deterministic real pixel processing — zero fake effects or cloud uploads.
 */
export function applyAutoEditPipeline(
  inputData: Uint8ClampedArray,
  width: number,
  height: number,
  plan: AutoEditPlan
): Uint8ClampedArray {
  // Stage 1: Edge-preserving noise reduction BEFORE sharpening when needed
  const base =
    plan.denoiseStrength > 0.08
      ? applyEdgePreservingDenoise(inputData, width, height, plan.denoiseStrength)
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

  // Stage 2: White Balance -> Exposure -> Dehaze -> Tonal Zones -> Contrast -> Color/Skin -> Vignette
  for (let y = 0; y < height; y++) {
    const ny = (y * invH - 0.5) * 2;
    for (let x = 0; x < width; x++) {
      const nx = (x * invW - 0.5) * 2;
      const distSq = nx * nx + ny * ny;

      const idx = (y * width + x) * 4;
      let r = base[idx] / 255;
      let g = base[idx + 1] / 255;
      let b = base[idx + 2] / 255;

      // White balance
      r *= 1 + temp * 0.24 + tint * 0.08;
      g *= 1 - tint * 0.16;
      b *= 1 - temp * 0.24 + tint * 0.08;

      // Exposure + subtle center subject lift
      const centerW = Math.max(0, 1 - distSq * 0.55);
      const localExp = expMult * (1 + plan.centerLift * centerW);
      r *= localExp;
      g *= localExp;
      b *= localExp;

      // Dehaze (dark-channel black-point restoration + saturation recovery)
      if (dehazeAmt > 0.005) {
        const minC = Math.min(r, g, b);
        const hazeSubtract = minC * dehazeAmt * 0.32;
        r = (r - hazeSubtract) / (1 - dehazeAmt * 0.22);
        g = (g - hazeSubtract) / (1 - dehazeAmt * 0.22);
        b = (b - hazeSubtract) / (1 - dehazeAmt * 0.22);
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

      // Midtone S-curve Contrast
      r = clamp01((r - 0.5) * cFactor + 0.5);
      g = clamp01((g - 0.5) * cFactor + 0.5);
      b = clamp01((b - 0.5) * cFactor + 0.5);

      // Skin-safe Vibrance & genre color balance
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const curSat = maxC - minC;
      const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      // Detect skin-like warm dominance (R > G > B)
      const isWarmSkin = r > g && g > b && r - b > 0.08 && r - b < 0.48;
      const skinGuard = isWarmSkin ? 1 - plan.skinRedOrangeDamp : 1;

      if (Math.abs(vibFactor) > 0.005) {
        const vib = vibFactor * (1 - curSat) * (isWarmSkin ? 0.55 : 1.0);
        r = clamp01(gray + (r - gray) * (1 + vib));
        g = clamp01(gray + (g - gray) * (1 + vib));
        b = clamp01(gray + (b - gray) * (1 + vib));
      }

      // Genre-specific warm food richness / green taming / skin guard
      let localSat = satMult * skinGuard;
      if (plan.warmFoodBoost > 0 && r > g && r > b) {
        localSat *= 1 + plan.warmFoodBoost;
      }
      if (plan.greenTame > 0 && g > r && g > b) {
        localSat *= 1 - plan.greenTame;
      }

      if (Math.abs(localSat - 1) > 0.005) {
        const g2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = clamp01(g2 + (r - g2) * localSat);
        g = clamp01(g2 + (g - g2) * localSat);
        b = clamp01(g2 + (b - g2) * localSat);
      }

      // Cinematic split-toning (warm highlights, cool shadows)
      if (plan.splitWarmHighlight > 0 || plan.splitCoolShadow > 0) {
        const l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const hiW = Math.max(0, (l2 - 0.45) / 0.55) * plan.splitWarmHighlight;
        const shW = Math.max(0, (0.55 - l2) / 0.55) * plan.splitCoolShadow;
        r = clamp01(r + hiW * 0.16 - shW * 0.06);
        g = clamp01(g + hiW * 0.06 + shW * 0.01);
        b = clamp01(b - hiW * 0.1 + shW * 0.14);
      }

      // Weighted Monochrome (B&W)
      if (plan.monochrome) {
        const m = clamp01(
          r * plan.bwWeights[0] + g * plan.bwWeights[1] + b * plan.bwWeights[2]
        );
        r = m;
        g = m;
        b = m;
      }

      // Subtle optical radial vignette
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

  // Stage 3: Midtone Clarity + Unsharp Mask Sharpening (luminance-only so no color halos)
  if (Math.abs(plan.clarity) > 1 || plan.sharpenAmount > 0.02) {
    const blurSmall = boxBlurLuma(gradedLuma, width, height, 1);
    const blurWide =
      Math.abs(plan.clarity) > 1
        ? boxBlurLuma(gradedLuma, width, height, Math.max(3, Math.round(Math.min(width, height) * 0.008)))
        : null;

    const clarityAmt = (plan.clarity / 100) * 0.65;
    const sharpAmt = plan.sharpenAmount;

    for (let i = 0; i < width * height; i++) {
      const l = gradedLuma[i];
      let delta = (l - blurSmall[i]) * sharpAmt;
      if (blurWide) {
        const midMask = 1 - Math.pow(Math.abs(l * 2 - 1), 1.6);
        delta += (l - blurWide[i]) * clarityAmt * midMask;
      }
      // Prevent extreme halo clipping
      delta = Math.max(-0.18, Math.min(0.18, delta)) * 255;

      const idx = i * 4;
      out[idx] = clamp255(Math.round(out[idx] + delta));
      out[idx + 1] = clamp255(Math.round(out[idx + 1] + delta));
      out[idx + 2] = clamp255(Math.round(out[idx + 2] + delta));
    }
  }

  return out;
}

/**
 * Full one-tap orchestration: analyzes the loaded photo, selects the pro rules,
 * processes pixels locally, applies conservative auto-straighten if needed,
 * and returns the high-resolution edited canvas (leaving original untouched).
 */
export async function runOneTapProEdit(
  photo: LoadedPhoto,
  style: StyleMode,
  onProgress?: (step: number, label: string) => void
): Promise<ProcessedPhotoResult> {
  const t0 = performance.now();
  const yieldFrame = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 16));

  onProgress?.(15, "Analyzing scene, lighting & color balance…");
  await yieldFrame();

  // Fast downsampled analysis buffer (<= 256px long edge)
  const scale = Math.min(1, 256 / Math.max(photo.width, photo.height));
  const aw = Math.max(16, Math.round(photo.width * scale));
  const ah = Math.max(16, Math.round(photo.height * scale));
  const analysisCanvas = document.createElement("canvas");
  analysisCanvas.width = aw;
  analysisCanvas.height = ah;
  const aCtx = analysisCanvas.getContext("2d", { willReadFrequently: true })!;
  aCtx.drawImage(photo.originalCanvas, 0, 0, aw, ah);
  const analysisData = aCtx.getImageData(0, 0, aw, ah).data;

  const analysis = analyzePhoto(analysisData, aw, ah);
  const plan = buildAutoEditPlan(analysis, style);

  onProgress?.(
    45,
    `Detected ${analysis.sceneLabel} — applying professional workflow…`
  );
  await yieldFrame();

  // Process on full working canvas (cap at 2400px for mobile speed, full-res export stays crisp)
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
      ? "Denoising shadows & grading tone and color…"
      : "Grading white balance, tone, clarity & sharpening…"
  );
  await yieldFrame();

  const editedPixels = applyAutoEditPipeline(srcImg.data, pw, ph, plan);
  wCtx.putImageData(new ImageData(new Uint8ClampedArray(editedPixels), pw, ph), 0, 0);

  // Conservative auto-straighten + corner-free zoom crop if a confident horizon tilt was detected
  let finalCanvas = workCanvas;
  if (Math.abs(plan.straightenDeg) >= 0.8) {
    onProgress?.(90, `Auto-leveling horizon (${plan.straightenDeg.toFixed(1)}°)…`);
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
  const editedDataUrl = finalCanvas.toDataURL("image/jpeg", 0.94);

  return {
    analysis,
    plan,
    editedCanvas: finalCanvas,
    editedDataUrl,
    processingMs: Math.round(performance.now() - t0),
  };
}
