import type {
  DetectedProblem,
  PhotoSceneType,
  RedEyeSpot,
  SceneAnalysis,
} from "./types";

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
 */
function isSkinPixel(r255: number, g255: number, b255: number): boolean {
  if (r255 < 65 || g255 < 35 || b255 < 20) return false;
  if (r255 <= g255 || r255 <= b255) return false;
  if (Math.abs(r255 - g255) < 10) return false;
  const cb = 128 - 0.168736 * r255 - 0.331264 * g255 + 0.5 * b255;
  const cr = 128 + 0.5 * r255 - 0.418688 * g255 - 0.081312 * b255;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * Conservative localized red-eye detector inside the upper-center portrait region.
 * Only flags tiny, isolated high-red pupil clusters surrounded by darker eye-socket pixels.
 */
function detectRedEyeSpots(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): RedEyeSpot[] {
  const spots: RedEyeSpot[] = [];
  const xMin = Math.floor(width * 0.25);
  const xMax = Math.floor(width * 0.75);
  const yMin = Math.floor(height * 0.18);
  const yMax = Math.floor(height * 0.58);

  const visited = new Uint8Array(width * height);
  for (let y = yMin; y < yMax; y++) {
    for (let x = xMin; x < xMax; x++) {
      const idx = y * width + x;
      if (visited[idx]) continue;
      const p = idx * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      // Strict red-eye pupil signature: strong red dominating green & blue
      if (r > 155 && r > g * 1.95 && r > b * 1.95 && g < 95 && b < 95) {
        // Flood-fill tiny cluster
        const queue: number[] = [idx];
        visited[idx] = 1;
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;

        while (queue.length > 0 && count < 60) {
          const cur = queue.pop()!;
          const cx = cur % width;
          const cy = (cur - cx) / width;
          sumX += cx;
          sumY += cy;
          count++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const neighbors = [cur - 1, cur + 1, cur - width, cur + width];
          for (const n of neighbors) {
            if (n < 0 || n >= width * height || visited[n]) continue;
            const np = n * 4;
            const nr = rgba[np];
            const ng = rgba[np + 1];
            const nb = rgba[np + 2];
            if (nr > 140 && nr > ng * 1.8 && nr > nb * 1.8 && ng < 105) {
              visited[n] = 1;
              queue.push(n);
            }
          }
        }

        // Pupil must be small, roughly circular (not red lips or clothing!)
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const ratio = bw / Math.max(1, bh);
        if (
          count >= 3 &&
          count <= 28 &&
          bw <= width * 0.04 &&
          bh <= height * 0.04 &&
          ratio >= 0.55 &&
          ratio <= 1.8
        ) {
          spots.push({
            x: sumX / count / width,
            y: sumY / count / height,
            radius: Math.max(bw, bh) / Math.min(width, height) * 0.75,
          });
        }
      }
    }
  }
  // Real red-eye normally occurs as 1–2 spots (eyes); >4 spots implies red fabric/pattern
  return spots.length <= 4 ? spots : [];
}

/**
 * Analyzes an RGBA image buffer and produces real pixel telemetry,
 * scene classification, and a plain-English diagnostic report card.
 */
export function analyzePhoto(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  originalWidth: number = width,
  originalHeight: number = height
): SceneAnalysis {
  const totalPixels = Math.max(1, width * height);
  const lumaBins = new Uint32Array(256);
  const lumaGrid = new Float32Array(totalPixels);
  const cbGrid = new Float32Array(totalPixels);
  const crGrid = new Float32Array(totalPixels);

  let sumLuma = 0;
  let sumSat = 0;
  let darkPixels = 0;
  let brightPixels = 0;
  let clippedHighlights = 0;
  let crushedShadows = 0;
  let nearWhiteNeutral = 0;

  let centerPixels = 0;
  let centerSkinPixels = 0;
  let centerSkinSatSum = 0;
  let centerWarmFoodPixels = 0;

  let topPixels = 0;
  let topSkyPixels = 0;
  let topSkyLumaSum = 0;
  let topSkySatSum = 0;

  let greenFoliagePixels = 0;
  let greenSatSum = 0;

  // Dark-channel haze metric in upper-mid 65% of image
  let hazeMinSum = 0;
  let hazeCount = 0;

  // Shades-of-Gray (p=6) illuminant estimation
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbCount = 0;

  // Border uniformity stats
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
      const pIdx = y * width + x;
      lumaGrid[pIdx] = luma;
      cbGrid[pIdx] = -0.1687 * r - 0.3313 * g + 0.5 * b;
      crGrid[pIdx] = 0.5 * r - 0.4187 * g - 0.0813 * b;

      const lBin = clamp(Math.round(luma * 255), 0, 255);
      lumaBins[lBin]++;
      sumLuma += luma;

      if (luma < 0.2) darkPixels++;
      if (luma > 0.85) brightPixels++;
      if (r255 >= 248 && g255 >= 248 && b255 >= 248) clippedHighlights++;
      if (lBin <= 12) crushedShadows++;

      const [h, s, v] = rgbToHsv(r, g, b);
      sumSat += s;

      if (luma > 0.82 && s < 0.14) nearWhiteNeutral++;

      if (ny < 0.72) {
        hazeMinSum += Math.min(r, g, b);
        hazeCount++;
      }

      if (isBorderX || isBorderY) {
        borderSum += luma;
        borderSqSum += luma * luma;
        borderCount++;
      }

      if (isCenterX && isCenterY) {
        centerPixels++;
        if (isSkinPixel(r255, g255, b255)) {
          centerSkinPixels++;
          centerSkinSatSum += s;
        }
        if (((h >= 0 && h <= 52) || h >= 345) && s >= 0.32 && v >= 0.25 && v <= 0.94) {
          centerWarmFoodPixels++;
        }
      }

      if (isTop) {
        topPixels++;
        const isBlueSky = h >= 185 && h <= 245 && s >= 0.1 && v >= 0.35;
        const isOvercastSky = s < 0.18 && luma > 0.6;
        if (isBlueSky || isOvercastSky) {
          topSkyPixels++;
          topSkyLumaSum += luma;
          topSkySatSum += s;
        }
      }

      if (h >= 62 && h <= 165 && s >= 0.12 && v >= 0.12) {
        greenFoliagePixels++;
        greenSatSum += s;
      }

      const maxC = Math.max(r, g, b);
      if (maxC > 0.04 && maxC < 0.97) {
        wbR += Math.pow(r, 6);
        wbG += Math.pow(g, 6);
        wbB += Math.pow(b, 6);
        wbCount++;
      }
    }
  }

  // Histogram percentiles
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

  // Sobel edge density, sharpness (Laplacian variance), noise (luma + chroma)
  let edgeSum = 0;
  let edgeCount = 0;
  let lapSumSq = 0;
  let lapCount = 0;
  let darkNoiseSum = 0;
  let chromaNoiseSum = 0;
  let darkNoiseCount = 0;

  // Per-column strongest vertical edge (for RANSAC horizon tilt detection)
  const colPeakY = new Int16Array(width).fill(-1);
  const colPeakMag = new Float32Array(width);

  for (let y = 1; y < height - 1; y++) {
    const inHorizonBand = y > height * 0.18 && y < height * 0.82;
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

      const cLuma = lumaGrid[i];
      const lap =
        4 * cLuma -
        lumaGrid[i - 1] -
        lumaGrid[i + 1] -
        lumaGrid[i - width] -
        lumaGrid[i + width];

      if (mag > 0.08) {
        lapSumSq += lap * lap;
        lapCount++;
      }

      if (cLuma < 0.28 && mag < 0.22) {
        darkNoiseSum += Math.abs(lap);
        const cLap =
          Math.abs(
            4 * cbGrid[i] -
              cbGrid[i - 1] -
              cbGrid[i + 1] -
              cbGrid[i - width] -
              cbGrid[i + width]
          ) +
          Math.abs(
            4 * crGrid[i] -
              crGrid[i - 1] -
              crGrid[i + 1] -
              crGrid[i - width] -
              crGrid[i + width]
          );
        chromaNoiseSum += cLap;
        darkNoiseCount++;
      }

      // Track strongest near-horizontal vertical gradient per column for horizon fitting
      if (inHorizonBand && Math.abs(gy) > 0.18 && Math.abs(gy) > Math.abs(gx) * 2.0) {
        const score = Math.abs(gy);
        if (score > colPeakMag[x]) {
          colPeakMag[x] = score;
          colPeakY[x] = y;
        }
      }
    }
  }

  // RANSAC / Hough line fit over column horizon peaks (handles discrete pixel steps accurately)
  let estimatedTiltDeg = 0;
  const horizonPts: { x: number; y: number }[] = [];
  for (let x = 2; x < width - 2; x++) {
    if (colPeakY[x] >= 0) {
      horizonPts.push({ x, y: colPeakY[x] });
    }
  }

  if (horizonPts.length >= width * 0.35) {
    let bestInliers = 0;
    let bestSlope = 0;
    let bestIntercept = 0;
    const halfW = width * 0.5;
    const step = Math.max(1, Math.floor(horizonPts.length / 40));

    for (let i = 0; i < horizonPts.length; i += step) {
      for (let j = i + Math.max(1, Math.floor(horizonPts.length / 6)); j < horizonPts.length; j += step) {
        const dx = horizonPts[j].x - horizonPts[i].x;
        if (dx < width * 0.18) continue;
        const slope = (horizonPts[j].y - horizonPts[i].y) / dx;
        const deg = (-Math.atan(slope) * 180) / Math.PI;
        if (Math.abs(deg) > 6.0) continue;

        const yMid = horizonPts[i].y + slope * (halfW - horizonPts[i].x);
        let inliers = 0;
        for (let k = 0; k < horizonPts.length; k++) {
          const predY = yMid + slope * (horizonPts[k].x - halfW);
          if (Math.abs(horizonPts[k].y - predY) <= 2.2) {
            inliers++;
          }
        }
        if (inliers > bestInliers) {
          bestInliers = inliers;
          bestSlope = slope;
          bestIntercept = yMid;
        }
      }
    }

    // Refine slope with ordinary least squares over inliers
    if (bestInliers >= width * 0.38) {
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      let n = 0;
      for (const pt of horizonPts) {
        const predY = bestIntercept + bestSlope * (pt.x - halfW);
        if (Math.abs(pt.y - predY) <= 2.5) {
          const cx = pt.x - halfW;
          sx += cx;
          sy += pt.y;
          sxx += cx * cx;
          sxy += cx * pt.y;
          n++;
        }
      }
      if (n >= 10) {
        const denom = n * sxx - sx * sx;
        const refinedSlope = denom > 1e-5 ? (n * sxy - sx * sy) / denom : bestSlope;
        const refinedDeg = (-Math.atan(refinedSlope) * 180) / Math.PI;
        if (Math.abs(refinedDeg) >= 0.8 && Math.abs(refinedDeg) <= 5.0) {
          estimatedTiltDeg = Number(refinedDeg.toFixed(1));
        }
      }
    }
  }

  const meanLuma = sumLuma / totalPixels;
  const medianLuma = medBin / 255;
  const lowPercentile = lowBin / 255;
  const highPercentile = highBin / 255;
  const clippedHighlightRatio = clippedHighlights / totalPixels;
  const crushedShadowRatio = crushedShadows / totalPixels;
  const darkPixelRatio = darkPixels / totalPixels;
  const brightPixelRatio = brightPixels / totalPixels;
  const nearWhiteNeutralRatio = nearWhiteNeutral / totalPixels;
  const meanSaturation = sumSat / totalPixels;
  const centerSkinRatio = centerSkinPixels / Math.max(1, centerPixels);
  const centerSkinAvgSat =
    centerSkinPixels > 0 ? centerSkinSatSum / centerSkinPixels : 0.25;
  const topSkyRatio = topSkyPixels / Math.max(1, topPixels);
  const topSkyLuma = topSkyPixels > 0 ? topSkyLumaSum / topSkyPixels : 0;
  const topSkySat = topSkyPixels > 0 ? topSkySatSum / topSkyPixels : 0;
  const greenFoliageRatio = greenFoliagePixels / totalPixels;
  const greenAvgSat =
    greenFoliagePixels > 0 ? greenSatSum / greenFoliagePixels : 0.3;
  const warmFoodRatio = centerWarmFoodPixels / Math.max(1, centerPixels);
  const edgeDensity = clamp(edgeSum / Math.max(1, edgeCount) / 0.55, 0, 1);
  const sharpnessScore =
    lapCount > 20 ? clamp(Math.sqrt(lapSumSq / lapCount) * 4.5, 0, 1) : 0.02;
  const hazeIndex = hazeCount > 0 ? clamp(hazeMinSum / hazeCount, 0, 1) : 0;

  const borderMean = borderSum / Math.max(1, borderCount);
  const borderVar = Math.max(
    0,
    borderSqSum / Math.max(1, borderCount) - borderMean * borderMean
  );
  const borderUniformity = clamp(1 - Math.sqrt(borderVar) / 0.26, 0, 1);

  const estimatedNoise =
    darkNoiseCount > 20
      ? clamp((darkNoiseSum / darkNoiseCount) * 14, 0, 1)
      : 0.06;
  const chromaNoise =
    darkNoiseCount > 20
      ? clamp((chromaNoiseSum / darkNoiseCount) * 12, 0, 1)
      : 0.05;

  // Shades-of-Gray white balance cast measurement
  let wbTempOffset = 0;
  let wbTintOffset = 0;
  if (wbCount > 16) {
    const rN = Math.pow(wbR / wbCount, 1 / 6);
    const gN = Math.pow(wbG / wbCount, 1 / 6);
    const bN = Math.pow(wbB / wbCount, 1 / 6);
    const avg = (rN + gN + bN) / 3 || 0.5;
    wbTempOffset = Math.round(clamp(((bN - rN) / avg) * 62, -45, 45));
    wbTintOffset = Math.round(
      clamp(((gN - (rN + bN) * 0.5) / avg) * 48, -30, 30)
    );
  }

  // --- Scene Classification ---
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

  if (medianLuma < 0.26 && darkPixelRatio > 0.44) {
    scores.night += 0.85 + (0.26 - medianLuma);
  } else if (meanLuma < 0.25 && darkPixelRatio > 0.48) {
    scores.night += 0.8;
  }

  if (centerSkinRatio > 0.11 && darkPixelRatio < 0.65) {
    // Heavy tungsten yellow cast makes white tablecloths fall in YCbCr skin range;
    // dampen portrait score when wide landscape photo has extreme warm cast + food hues
    const tungstenFoodOverlap = wbTempOffset <= -26 && warmFoodRatio > 0.25 && aspect > 1.05;
    scores.portrait += tungstenFoodOverlap
      ? 0.25
      : 0.52 + Math.min(0.4, centerSkinRatio * 1.6);
    if (aspect <= 1.05) scores.portrait += 0.12;
    if (nearWhiteNeutralRatio > 0.2 && meanLuma > 0.48 && !tungstenFoodOverlap) {
      scores.wedding += 0.72 + Math.min(0.25, nearWhiteNeutralRatio * 0.6);
    }
  }

  if (topSkyRatio > 0.34 && aspect >= 1.05 && centerSkinRatio < 0.16) {
    scores.landscape += 0.58 + topSkyRatio * 0.35 + greenFoliageRatio * 0.35;
  } else if (greenFoliageRatio > 0.26 && topSkyRatio > 0.2) {
    scores.landscape += 0.62;
  }

  if (borderUniformity > 0.72 && centerSkinRatio < 0.1 && topSkyRatio < 0.45) {
    scores.product += 0.58 + (borderUniformity - 0.72) * 1.1;
  }

  if (
    warmFoodRatio > 0.24 &&
    topSkyRatio < 0.2 &&
    darkPixelRatio < 0.55 &&
    (centerSkinRatio < 0.14 || wbTempOffset <= -26)
  ) {
    scores.food += 0.62 + Math.min(0.35, warmFoodRatio * 0.65);
  }

  if (edgeDensity > 0.34 && darkPixelRatio < 0.55 && topSkyRatio < 0.45) {
    scores.street += 0.44 + edgeDensity * 0.35;
  }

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

  // --- Measured Problem Detection (No Generic Blind Filters) ---
  const problems: DetectedProblem[] = [];
  const honestLimits: string[] = [];

  // 1. Exposure & Clipping
  if (medianLuma < 0.27) {
    problems.push({
      id: "too-dark",
      label: "too dark",
      category: "exposure",
      severity: medianLuma < 0.16 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Lifted exposure & shadow detail while protecting highlights",
    });
  } else if (medianLuma > 0.72) {
    problems.push({
      id: "too-bright",
      label: "too bright",
      category: "exposure",
      severity: medianLuma > 0.82 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Lowered exposure & recovered bright midtones",
    });
  }

  if (clippedHighlightRatio > 0.045) {
    const severeClip = clippedHighlightRatio > 0.18;
    problems.push({
      id: "blown-highlights",
      label: "blown highlights",
      category: "exposure",
      severity: severeClip ? "severe" : "moderate",
      fixable: true,
      fixSummary: severeClip
        ? "Rolled off bright highlights (pure white clipped pixels lack original texture)"
        : "Recovered highlight roll-off to restore bright detail",
    });
    if (severeClip) {
      honestLimits.push(
        "Some pure-white highlight areas are clipped in the original file and cannot fully recover lost texture."
      );
    }
  }

  if (
    (detectedScene !== "night" && crushedShadowRatio > 0.16) ||
    (detectedScene === "night" && crushedShadowRatio > 0.38)
  ) {
    problems.push({
      id: "crushed-shadows",
      label: "crushed shadows",
      category: "exposure",
      severity: crushedShadowRatio > 0.3 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Opened shadow tones gently without washing out blacks",
    });
  }

  // 2. White Balance & Color Cast
  if (wbTempOffset <= -10) {
    problems.push({
      id: "yellow-cast",
      label: "yellow colour cast",
      category: "color",
      severity: wbTempOffset <= -20 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Neutralized warm yellow/tungsten cast with balanced white balance",
    });
  } else if (wbTempOffset >= 10) {
    problems.push({
      id: "blue-cast",
      label: "blue colour cast",
      category: "color",
      severity: wbTempOffset >= 20 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Warmed cool blue colour cast for natural tones",
    });
  }

  if (wbTintOffset >= 8) {
    problems.push({
      id: "green-cast",
      label: "green tint cast",
      category: "color",
      severity: wbTintOffset >= 15 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Corrected fluorescent green tint cast",
    });
  }

  // Saturation check (ignore pure B&W photos with meanSaturation < 0.02)
  if (meanSaturation >= 0.02 && meanSaturation < 0.19) {
    problems.push({
      id: "dull-colors",
      label: "dull colours",
      category: "color",
      severity: meanSaturation < 0.12 ? "moderate" : "mild",
      fixable: true,
      fixSummary: "Boosted natural vibrance while protecting skin tones",
    });
  } else if (meanSaturation > 0.56 && wbTempOffset > -20) {
    // Don't double-flag oversaturation when it's just caused by a heavy tungsten yellow cast
    problems.push({
      id: "oversaturated",
      label: "oversaturated colours",
      category: "color",
      severity: "moderate",
      fixable: true,
      fixSummary: "Tamed excessive saturation for natural colour fidelity",
    });
  }

  // 3. Noise / High-ISO Grain (calibrated so clean daylight textures aren't falsely flagged)
  const isNoisy =
    detectedScene === "night"
      ? estimatedNoise > 0.22 || chromaNoise > 0.22
      : estimatedNoise > 0.45 || chromaNoise > 0.38;
  if (isNoisy) {
    problems.push({
      id: "noisy-grain",
      label: "noisy / grainy",
      category: "noise",
      severity: estimatedNoise > 0.5 ? "severe" : "moderate",
      fixable: true,
      fixSummary: "Applied edge-preserving luminance & chroma noise reduction before sharpening",
    });
  }

  // 4. Contrast / Flat / Hazy
  const dynamicRange = highPercentile - lowPercentile;
  const isHazyLandscape =
    detectedScene === "landscape" && (hazeIndex > 0.22 || lowPercentile > 0.045);
  if (dynamicRange < 0.65 || isHazyLandscape) {
    problems.push({
      id: "flat-hazy",
      label: isHazyLandscape ? "hazy / flat contrast" : "flat contrast",
      category: "contrast",
      severity: dynamicRange < 0.48 || isHazyLandscape ? "moderate" : "mild",
      fixable: true,
      fixSummary: isHazyLandscape
        ? "Removed atmospheric haze & enhanced local contrast"
        : "Restored tonal contrast & anchored clean blacks",
    });
  }

  // 5. Sharpness / Blur (Honest limit on severe blur!)
  if (sharpnessScore < 0.075 && edgeDensity < 0.15) {
    problems.push({
      id: "severe-blur",
      label: "severe blur",
      category: "sharpness",
      severity: "severe",
      fixable: false,
      fixSummary:
        "Too blurry to reconstruct cleanly in-browser — avoided harsh over-sharpening halos",
    });
    honestLimits.push(
      "Severe optical or motion blur detected: sharpening cannot invent lost focus detail without halos."
    );
  } else if (sharpnessScore < 0.22) {
    problems.push({
      id: "soft-blur",
      label: "slightly soft",
      category: "sharpness",
      severity: "mild",
      fixable: true,
      fixSummary: "Applied edge-masked sharpening without creating halos",
    });
  }

  // 6. Tilted Horizon
  if (Math.abs(estimatedTiltDeg) >= 0.8) {
    problems.push({
      id: "tilted-horizon",
      label: `tilted horizon (${Math.abs(estimatedTiltDeg).toFixed(1)}°)`,
      category: "geometry",
      severity: Math.abs(estimatedTiltDeg) >= 2.2 ? "moderate" : "mild",
      fixable: true,
      fixSummary: `Auto-straightened horizon by ${estimatedTiltDeg.toFixed(1)}° with clean edge trim`,
    });
  }

  // 7. Portrait-specific checks
  const redEyeSpots =
    detectedScene === "portrait" || detectedScene === "wedding"
      ? detectRedEyeSpots(rgba, width, height)
      : [];

  if (redEyeSpots.length > 0) {
    problems.push({
      id: "red-eye",
      label: "red eyes",
      category: "portrait",
      severity: "moderate",
      fixable: true,
      fixSummary: `Corrected ${redEyeSpots.length} localized red-eye reflection(s)`,
    });
  }

  if (
    detectedScene === "portrait" &&
    (centerSkinAvgSat < 0.28 || dynamicRange < 0.78 || Math.abs(wbTempOffset) >= 6)
  ) {
    problems.push({
      id: "flat-skin",
      label: "flat portrait tones",
      category: "portrait",
      severity: "mild",
      fixable: true,
      fixSummary: "Balanced flattering skin tones, facial shadow lift & subtle subject focus",
    });
  }

  // 8. Landscape-specific checks
  if (detectedScene === "landscape" && topSkyRatio > 0.3 && topSkyLuma > 0.68 && topSkySat < 0.16) {
    problems.push({
      id: "washed-sky",
      label: "washed-out sky",
      category: "landscape",
      severity: "moderate",
      fixable: true,
      fixSummary: "Pulled down upper-sky highlights to bring back sky tone & clouds",
    });
  }

  if (detectedScene === "landscape" && greenFoliageRatio > 0.1 && greenAvgSat < 0.28) {
    problems.push({
      id: "dull-greens",
      label: "dull foliage",
      category: "landscape",
      severity: "mild",
      fixable: true,
      fixSummary: "Enriched natural greens without oversaturating",
    });
  }

  // 9. Low resolution check (Honest limit)
  if (Math.max(originalWidth, originalHeight) < 600) {
    problems.push({
      id: "low-resolution",
      label: "low resolution",
      category: "resolution",
      severity: "moderate",
      fixable: false,
      fixSummary:
        "Original resolution is small — kept clean output without inventing fake detail",
    });
    honestLimits.push(
      `Low resolution (${originalWidth}×${originalHeight} px): we do not hallucinate fake detail.`
    );
  }

  const fixableProblems = problems.filter((p) => p.fixable);
  const unfixableProblems = problems.filter((p) => !p.fixable);
  const alreadyLooksPro = problems.length === 0;

  let reportCardHeadline = "Already looks professional — no major issues found ✓";
  if (!alreadyLooksPro) {
    const labels = problems.map((p) => p.label).join(", ");
    if (fixableProblems.length > 0 && unfixableProblems.length === 0) {
      reportCardHeadline = `Problems found: ${labels} — fixed ✓`;
    } else if (fixableProblems.length > 0 && unfixableProblems.length > 0) {
      reportCardHeadline = `Problems found: ${labels} — fixable issues corrected ✓`;
    } else {
      reportCardHeadline = `Noted: ${labels} (honest browser limit)`;
    }
  }

  const reasons =
    problems.length > 0
      ? problems.map((p) => p.label)
      : ["Balanced exposure, neutral colour, clean sharpness"];

  return {
    detectedScene,
    sceneLabel: SCENE_LABELS[detectedScene],
    confidence: Number(clamp(bestScore, 0.45, 0.96).toFixed(2)),
    reasons,
    problems,
    alreadyLooksPro,
    reportCardHeadline,
    honestLimits,
    meanLuma,
    medianLuma,
    lowPercentile,
    highPercentile,
    clippedHighlightRatio,
    crushedShadowRatio,
    darkPixelRatio,
    brightPixelRatio,
    nearWhiteNeutralRatio,
    meanSaturation,
    centerSkinRatio,
    topSkyRatio,
    topSkyLuma,
    topSkySat,
    greenFoliageRatio,
    greenAvgSat,
    warmFoodRatio,
    borderUniformity,
    edgeDensity,
    sharpnessScore,
    hazeIndex,
    estimatedNoise,
    chromaNoise,
    estimatedTiltDeg,
    redEyeSpots,
    wbTempOffset,
    wbTintOffset,
  };
}
