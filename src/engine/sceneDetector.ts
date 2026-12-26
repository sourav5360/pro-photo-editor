import type { PhotoSceneType, SceneAnalysis } from "./types";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const SCENE_LABELS: Record<PhotoSceneType, string> = {
  portrait: "Portrait",
  landscape: "Landscape",
  night: "Night / Low-Light",
  wedding: "Wedding / Bright Event",
  product: "Product / Still Life",
  street: "Street / Urban",
  food: "Food & Dining",
};

/**
 * RGB -> Hue (0..360), Saturation (0..1), Value (0..1)
 */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d > 1e-5) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, s, max];
}

/**
 * Classic YCbCr skin-tone locus check (Chai & Ngan / Kovac range).
 * Deterministic color-space heuristic (not a neural face detector).
 */
function isSkinPixel(r255: number, g255: number, b255: number): boolean {
  if (r255 < 65 || g255 < 35 || b255 < 20) return false;
  if (r255 <= g255 || r255 <= b255) return false;
  if (Math.abs(r255 - g255) < 12) return false;
  const cb = 128 - 0.168736 * r255 - 0.331264 * g255 + 0.5 * b255;
  const cr = 128 + 0.5 * r255 - 0.418688 * g255 - 0.081312 * b255;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * Analyzes an RGBA image buffer (ideally downsampled to ~240–320px long edge for speed)
 * and extracts real pixel telemetry + classifies the photo genre.
 */
export function analyzePhoto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): SceneAnalysis {
  const totalPixels = Math.max(1, width * height);
  const lumaBins = new Uint32Array(256);
  const lumaGrid = new Float32Array(totalPixels);

  let sumLuma = 0;
  let darkPixels = 0;
  let brightPixels = 0;
  let nearWhiteNeutral = 0;

  let centerPixels = 0;
  let centerSkinPixels = 0;
  let centerWarmFoodPixels = 0;

  let topPixels = 0;
  let topSkyPixels = 0;
  let greenFoliagePixels = 0;

  // Shades-of-Gray (p=6) illuminant estimation
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbCount = 0;

  // Border uniformity stats (for product/studio backdrop detection)
  let borderSum = 0;
  let borderSqSum = 0;
  let borderCount = 0;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const isTop = ny < 0.36;
    const isCenterY = ny >= 0.14 && ny <= 0.78;
    const isBorderY = ny < 0.08 || ny > 0.92;

    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const isCenterX = nx >= 0.2 && nx <= 0.8;
      const isBorderX = nx < 0.08 || nx > 0.92;

      const idx = (y * width + x) * 4;
      const r255 = rgba[idx];
      const g255 = rgba[idx + 1];
      const b255 = rgba[idx + 2];

      const r = r255 / 255;
      const g = g255 / 255;
      const b = b255 / 255;

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lumaGrid[y * width + x] = luma;
      const lBin = clamp(Math.round(luma * 255), 0, 255);
      lumaBins[lBin]++;
      sumLuma += luma;

      if (luma < 0.2) darkPixels++;
      if (luma > 0.85) brightPixels++;

      const [h, s, v] = rgbToHsv(r, g, b);
      if (luma > 0.82 && s < 0.14) nearWhiteNeutral++;

      if (isBorderX || isBorderY) {
        borderSum += luma;
        borderSqSum += luma * luma;
        borderCount++;
      }

      if (isCenterX && isCenterY) {
        centerPixels++;
        if (isSkinPixel(r255, g255, b255)) {
          centerSkinPixels++;
        }
        // Appetizing warm food hues: rich reds, oranges, golden yellows
        if (((h >= 0 && h <= 52) || h >= 345) && s >= 0.32 && v >= 0.25 && v <= 0.94) {
          centerWarmFoodPixels++;
        }
      }

      if (isTop) {
        topPixels++;
        // Sky-like: bright low-sat overcast sky OR blue/cyan sky OR sunset warm sky
        const isBlueSky = h >= 185 && h <= 245 && s >= 0.12 && v >= 0.35;
        const isOvercastSky = s < 0.18 && luma > 0.62;
        if (isBlueSky || isOvercastSky) {
          topSkyPixels++;
        }
      }

      if (h >= 62 && h <= 165 && s >= 0.14 && v >= 0.12) {
        greenFoliagePixels++;
      }

      // Shades-of-Gray illuminant samples (skip clipped highlights & deep black)
      const maxC = Math.max(r, g, b);
      if (maxC > 0.04 && maxC < 0.97) {
        wbR += Math.pow(r, 6);
        wbG += Math.pow(g, 6);
        wbB += Math.pow(b, 6);
        wbCount++;
      }
    }
  }

  // Percentiles from histogram
  const lowTarget = totalPixels * 0.005;
  const medTarget = totalPixels * 0.5;
  const highTarget = totalPixels * 0.995;
  let cum = 0;
  let lowBin = 0;
  let medBin = 128;
  let highBin = 255;
  let gotLow = false;
  let gotMed = false;
  for (let b = 0; b < 256; b++) {
    cum += lumaBins[b];
    if (!gotLow && cum >= lowTarget) {
      lowBin = b;
      gotLow = true;
    }
    if (!gotMed && cum >= medTarget) {
      medBin = b;
      gotMed = true;
    }
    if (cum >= highTarget) {
      highBin = b;
      break;
    }
  }

  // Edge density, shadow noise, and conservative horizon tilt via Sobel gradients
  let edgeSum = 0;
  let edgeCount = 0;
  let darkNoiseSum = 0;
  let darkNoiseCount = 0;

  // Horizon angle accumulator in [-5°, +5°] at 0.5° bins (21 bins)
  const angleBins = new Float32Array(21);
  let strongHorizontalEdges = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx =
        -lumaGrid[i - width - 1] +
        lumaGrid[i - width + 1] -
        2 * lumaGrid[i - 1] +
        2 * lumaGrid[i + 1] -
        lumaGrid[i + width - 1] +
        lumaGrid[i + width + 1];
      const gy =
        -lumaGrid[i - width - 1] -
        2 * lumaGrid[i - width] -
        lumaGrid[i - width + 1] +
        lumaGrid[i + width - 1] +
        2 * lumaGrid[i + width] +
        lumaGrid[i + width + 1];

      const mag = Math.hypot(gx, gy);
      edgeSum += mag;
      edgeCount++;

      // Laplacian estimate in dark regions for high-ISO noise detection
      const cLuma = lumaGrid[i];
      if (cLuma < 0.25 && mag < 0.22) {
        const lap = Math.abs(
          4 * cLuma -
            lumaGrid[i - 1] -
            lumaGrid[i + 1] -
            lumaGrid[i - width] -
            lumaGrid[i + width]
        );
        darkNoiseSum += lap;
        darkNoiseCount++;
      }

      // Strong near-horizontal edges in middle 60% vertically (potential horizon)
      if (mag > 0.28 && y > height * 0.18 && y < height * 0.78) {
        // Edge tangent angle relative to horizontal
        const deg = (Math.atan2(gx, -gy) * 180) / Math.PI;
        // Wrap around 0° (horizontal line has vertical gradient)
        let tilt = deg;
        if (tilt > 90) tilt -= 180;
        if (tilt < -90) tilt += 180;
        if (Math.abs(tilt) <= 5) {
          const bin = clamp(Math.round((tilt + 5) * 2), 0, 20);
          angleBins[bin] += mag;
          strongHorizontalEdges++;
        }
      }
    }
  }

  let estimatedTiltDeg = 0;
  if (strongHorizontalEdges > width * 0.35) {
    let bestBin = 10;
    let bestWeight = 0;
    let totalWeight = 0;
    for (let b = 0; b < 21; b++) {
      totalWeight += angleBins[b];
      if (angleBins[b] > bestWeight) {
        bestWeight = angleBins[b];
        bestBin = b;
      }
    }
    const candidateTilt = bestBin * 0.5 - 5;
    // Apply only if peak is dominant (>24% of near-horizontal energy) and tilt is subtle (0.8°..4.2°)
    if (
      totalWeight > 0 &&
      bestWeight / totalWeight > 0.24 &&
      Math.abs(candidateTilt) >= 0.8 &&
      Math.abs(candidateTilt) <= 4.2
    ) {
      estimatedTiltDeg = -candidateTilt;
    }
  }

  const meanLuma = sumLuma / totalPixels;
  const medianLuma = medBin / 255;
  const lowPercentile = lowBin / 255;
  const highPercentile = highBin / 255;
  const darkPixelRatio = darkPixels / totalPixels;
  const brightPixelRatio = brightPixels / totalPixels;
  const nearWhiteNeutralRatio = nearWhiteNeutral / totalPixels;
  const centerSkinRatio = centerSkinPixels / Math.max(1, centerPixels);
  const topSkyRatio = topSkyPixels / Math.max(1, topPixels);
  const greenFoliageRatio = greenFoliagePixels / totalPixels;
  const warmFoodRatio = centerWarmFoodPixels / Math.max(1, centerPixels);
  const edgeDensity = clamp(edgeSum / Math.max(1, edgeCount) / 0.55, 0, 1);

  const borderMean = borderSum / Math.max(1, borderCount);
  const borderVar = Math.max(
    0,
    borderSqSum / Math.max(1, borderCount) - borderMean * borderMean
  );
  const borderStd = Math.sqrt(borderVar);
  const borderUniformity = clamp(1 - borderStd / 0.26, 0, 1);

  const estimatedNoise =
    darkNoiseCount > 25
      ? clamp((darkNoiseSum / darkNoiseCount) * 14, 0, 1)
      : 0.08;

  // White balance offset from Shades-of-Gray
  let wbTempOffset = 0;
  let wbTintOffset = 0;
  if (wbCount > 16) {
    const rN = Math.pow(wbR / wbCount, 1 / 6);
    const gN = Math.pow(wbG / wbCount, 1 / 6);
    const bN = Math.pow(wbB / wbCount, 1 / 6);
    const avg = (rN + gN + bN) / 3 || 0.5;
    wbTempOffset = Math.round(clamp(((bN - rN) / avg) * 52, -36, 36));
    wbTintOffset = Math.round(
      clamp(((gN - (rN + bN) * 0.5) / avg) * 40, -24, 24)
    );
  }

  // Deterministic Genre Classification Rules
  const aspect = width / Math.max(1, height);
  const scores: Record<PhotoSceneType, number> = {
    portrait: 0,
    landscape: 0,
    night: 0,
    wedding: 0,
    product: 0,
    street: 0,
    food: 0,
  };

  // Night / Low-Light
  if (medianLuma < 0.28 && darkPixelRatio > 0.42) {
    scores.night += 0.85 + (0.28 - medianLuma);
  } else if (meanLuma < 0.26 && darkPixelRatio > 0.48) {
    scores.night += 0.8;
  }

  // Portrait & Wedding
  if (centerSkinRatio > 0.11 && darkPixelRatio < 0.65) {
    scores.portrait += 0.52 + Math.min(0.4, centerSkinRatio * 1.6);
    if (aspect <= 1.05) scores.portrait += 0.12;
    if (nearWhiteNeutralRatio > 0.2 && meanLuma > 0.48) {
      scores.wedding += 0.72 + Math.min(0.25, nearWhiteNeutralRatio * 0.6);
    }
  }

  // Landscape
  if (topSkyRatio > 0.34 && aspect >= 1.05 && centerSkinRatio < 0.16) {
    scores.landscape += 0.58 + topSkyRatio * 0.35 + greenFoliageRatio * 0.35;
  } else if (greenFoliageRatio > 0.26 && topSkyRatio > 0.2) {
    scores.landscape += 0.62;
  }

  // Product / Still Life (clean uniform studio borders + sharp centered subject)
  if (borderUniformity > 0.72 && centerSkinRatio < 0.1 && topSkyRatio < 0.45) {
    scores.product += 0.58 + (borderUniformity - 0.72) * 1.1;
  }

  // Food (rich warm center tones, close-up, no sky, low skin ratio)
  if (
    warmFoodRatio > 0.32 &&
    topSkyRatio < 0.2 &&
    centerSkinRatio < 0.12 &&
    darkPixelRatio < 0.55
  ) {
    scores.food += 0.55 + Math.min(0.35, warmFoodRatio * 0.6);
  }

  // Street / Urban (high architectural edge density, mixed contrast)
  if (edgeDensity > 0.34 && darkPixelRatio < 0.55 && topSkyRatio < 0.45) {
    scores.street += 0.44 + edgeDensity * 0.35;
  }

  // Pick highest scoring scene (fallback to landscape/street/portrait gracefully)
  let detectedScene: PhotoSceneType = "street";
  let bestScore = 0;
  for (const key of Object.keys(scores) as PhotoSceneType[]) {
    if (scores[key] > bestScore) {
      bestScore = scores[key];
      detectedScene = key;
    }
  }
  if (bestScore < 0.35) {
    detectedScene = aspect >= 1.15 ? "landscape" : "portrait";
    bestScore = 0.48;
  }

  const reasons: string[] = [];
  if (detectedScene === "night") {
    reasons.push(
      `Low-light exposure (${Math.round(darkPixelRatio * 100)}% dark pixels, median luma ${Math.round(medianLuma * 100)}%)`
    );
    if (estimatedNoise > 0.22) reasons.push("Elevated shadow grain detected");
  } else if (detectedScene === "portrait") {
    reasons.push(
      `Central skin-tone region (${Math.round(centerSkinRatio * 100)}% of subject zone)`
    );
  } else if (detectedScene === "wedding") {
    reasons.push(
      `Skin tones paired with bright neutral whites (${Math.round(nearWhiteNeutralRatio * 100)}%)`
    );
  } else if (detectedScene === "landscape") {
    reasons.push(
      `Wide scene with sky gradient (${Math.round(topSkyRatio * 100)}% upper frame)`
    );
  } else if (detectedScene === "product") {
    reasons.push(
      `Uniform studio/tabletop backdrop (${Math.round(borderUniformity * 100)}% border consistency)`
    );
  } else if (detectedScene === "food") {
    reasons.push(
      `Warm appetizing color palette (${Math.round(warmFoodRatio * 100)}% center focus)`
    );
  } else {
    reasons.push(
      `High urban/architectural detail (${Math.round(edgeDensity * 100)}% edge energy)`
    );
  }

  if (Math.abs(wbTempOffset) >= 6) {
    reasons.push(
      wbTempOffset > 0
        ? "Cool color cast detected — warming white balance"
        : "Warm color cast detected — neutralizing white balance"
    );
  }

  return {
    detectedScene,
    sceneLabel: SCENE_LABELS[detectedScene],
    confidence: Number(clamp(bestScore, 0.45, 0.96).toFixed(2)),
    reasons,
    meanLuma,
    medianLuma,
    lowPercentile,
    highPercentile,
    darkPixelRatio,
    brightPixelRatio,
    nearWhiteNeutralRatio,
    centerSkinRatio,
    topSkyRatio,
    greenFoliageRatio,
    warmFoodRatio,
    borderUniformity,
    edgeDensity,
    estimatedNoise,
    estimatedTiltDeg,
    wbTempOffset,
    wbTintOffset,
  };
}
