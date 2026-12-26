import type { AutoEditPlan, SceneAnalysis, StyleMode } from "./types";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Translates researched professional photography workflows (Adobe Lightroom Tone Control
 * Procedure, Shotkit Portrait workflow, PetaPixel/Adobe composition rules, Night noise-first
 * workflow, Food/Product/Street/Wedding color principles) into deterministic automatic parameters.
 */
export function buildAutoEditPlan(
  analysis: SceneAnalysis,
  style: StyleMode
): AutoEditPlan {
  const {
    detectedScene,
    medianLuma,
    lowPercentile,
    highPercentile,
    estimatedNoise,
    estimatedTiltDeg,
    wbTempOffset,
    wbTintOffset,
  } = analysis;

  const decisions: string[] = [];

  // 1. Baseline Adaptive Exposure & Tonal Range (Adobe Lightroom Tone Order)
  // Target midtone median varies by genre so night stays moody and wedding stays airy
  const targetMedianByScene: Record<typeof detectedScene, number> = {
    portrait: 0.48,
    landscape: 0.47,
    night: 0.26,
    wedding: 0.56,
    product: 0.52,
    street: 0.44,
    food: 0.5,
  };

  const targetMedian = targetMedianByScene[detectedScene];
  let exposure = Number(
    clamp((targetMedian - medianLuma) * 1.35, -0.65, 0.75).toFixed(2)
  );
  let highlights = Math.round(
    clamp(highPercentile > 0.86 ? -(highPercentile - 0.82) * 170 : -14, -48, 0)
  );
  let shadows = Math.round(
    clamp(medianLuma < 0.42 ? (0.42 - medianLuma) * 75 + 12 : 14, 0, 42)
  );
  let whites = Math.round(clamp((0.96 - highPercentile) * 105, -20, 28));
  let blacks = Math.round(clamp((0.03 - lowPercentile) * 130, -28, 12));
  let contrast = 14;

  // Damped white balance correction so natural ambient light is respected
  let temperature = Math.round(clamp(wbTempOffset * 0.65, -30, 30));
  let tint = Math.round(clamp(wbTintOffset * 0.55, -18, 18));

  let vibrance = 14;
  let saturation = 0;
  let dehaze = 0;
  let clarity = 10;
  let sharpenAmount = 0.28;
  let denoiseStrength = estimatedNoise > 0.28 ? clamp(estimatedNoise * 0.5, 0, 0.45) : 0;
  let skinRedOrangeDamp = 0;
  let warmFoodBoost = 0;
  let greenTame = 0;
  let vignette = -10;
  let centerLift = 0.04;
  let straightenDeg = 0;
  let splitWarmHighlight = 0;
  let splitCoolShadow = 0;
  let monochrome = false;
  let bwWeights: [number, number, number] = [0.32, 0.56, 0.12];

  // 2. Genre-Specific Professional Rules
  switch (detectedScene) {
    case "portrait":
      // Shotkit + Adobe: protect skin tones (Vibrance over Saturation, tame orange/red slightly),
      // soft shadow lift + highlight recovery for flattering facial modeling, avoid harsh global clarity.
      temperature = clamp(temperature + 4, -22, 26);
      highlights = Math.min(highlights, -22);
      shadows = Math.max(shadows, 22);
      contrast = 12;
      vibrance = 14;
      saturation = -4;
      skinRedOrangeDamp = 0.14;
      clarity = 4;
      sharpenAmount = 0.24;
      vignette = -16;
      centerLift = 0.08;
      decisions.push("Protected skin tones (Vibrance + orange/red saturation guard)");
      decisions.push("Softened highlights & lifted facial shadows for flattering contrast");
      decisions.push("Added subtle center subject lift & gentle vignette");
      break;

    case "landscape":
      // Adobe Landscape guide: Dehaze atmospheric mist, Clarity for midtone texture,
      // Highlights down to recover sky, deep Blacks anchor, auto-level horizon if tilted.
      highlights = Math.min(highlights, -32);
      shadows = Math.max(shadows, 24);
      blacks = Math.min(blacks, -14);
      contrast = 18;
      dehaze = lowPercentile > 0.05 ? 20 : 12;
      clarity = 22;
      vibrance = 22;
      saturation = 4;
      sharpenAmount = 0.36;
      vignette = -10;
      centerLift = 0.02;
      straightenDeg = estimatedTiltDeg;
      decisions.push("Applied atmospheric Dehaze & midtone Clarity for rock/foliage detail");
      decisions.push("Recovered bright sky highlights & anchored deep blacks");
      if (Math.abs(straightenDeg) >= 0.8) {
        decisions.push(`Auto-leveled horizon by ${straightenDeg.toFixed(1)}°`);
      }
      break;

    case "night":
      // Night workflow: Denoise BEFORE sharpening, gradual shadow recovery (keep night mood),
      // tame neon/streetlamp highlights, modest warm-cast correction.
      exposure = clamp(exposure, -0.2, 0.42);
      highlights = Math.min(highlights, -40);
      shadows = clamp(shadows + 10, 16, 36);
      blacks = clamp(blacks - 6, -24, 0);
      contrast = 16;
      temperature = Math.round(clamp(wbTempOffset * 0.45, -24, 18));
      denoiseStrength = clamp(Math.max(0.45, estimatedNoise * 0.85), 0.45, 0.85);
      clarity = 14;
      sharpenAmount = 0.22; // gentle after denoise
      vibrance = 18;
      vignette = -14;
      centerLift = 0.03;
      decisions.push("Applied edge-preserving noise reduction before sharpening");
      decisions.push("Controlled bright streetlamp highlights while preserving night atmosphere");
      decisions.push("Gradually lifted shadow detail without washing out blacks");
      break;

    case "wedding":
      // Airy, luminous whites, gentle highlight recovery for dress detail, skin-safe warmth.
      exposure = clamp(exposure + 0.12, -0.2, 0.65);
      highlights = Math.min(highlights, -28);
      shadows = Math.max(shadows, 28);
      whites = clamp(whites + 8, 0, 30);
      blacks = clamp(blacks + 4, -12, 10);
      contrast = 10;
      temperature = clamp(temperature + 3, -18, 20);
      vibrance = 12;
      saturation = -3;
      skinRedOrangeDamp = 0.14;
      greenTame = 0.12;
      clarity = 4;
      sharpenAmount = 0.24;
      vignette = -8;
      centerLift = 0.06;
      decisions.push("Preserved bright dress/highlight detail with airy lifted shadows");
      decisions.push("Balanced neutral-warm white balance & skin-safe color grading");
      break;

    case "product":
      // Clean neutral whites, elevated Clarity + Unsharp Mask for crisp material texture, no vignette.
      temperature = Math.round(clamp(wbTempOffset * 0.8, -32, 32));
      whites = clamp(whites + 12, 0, 32);
      blacks = Math.min(blacks, -12);
      contrast = 20;
      clarity = 26;
      vibrance = 14;
      saturation = 4;
      sharpenAmount = 0.44;
      vignette = 0;
      centerLift = 0;
      decisions.push("Corrected white balance for clean, color-accurate neutral whites");
      decisions.push("Boosted micro-contrast Clarity & crisp sharpening for surface detail");
      break;

    case "food":
      // Food color grading: natural-warm WB, rich appetizing reds/oranges, crisp texture, clean whites.
      temperature = clamp(temperature + 6, -15, 24);
      highlights = Math.min(highlights, -18);
      shadows = Math.max(shadows, 18);
      whites = clamp(whites + 8, 0, 26);
      contrast = 16;
      clarity = 20;
      vibrance = 18;
      warmFoodBoost = 0.16;
      greenTame = 0.08;
      sharpenAmount = 0.36;
      vignette = -12;
      centerLift = 0.05;
      decisions.push("Enhanced appetizing warm reds/oranges while keeping whites clean");
      decisions.push("Added crisp food texture clarity & subtle center focus");
      break;

    case "street":
    default:
      // Street workflow: punchy contrast, deeper blacks, elevated clarity for architecture & texture.
      highlights = Math.min(highlights, -24);
      shadows = clamp(shadows, 8, 26);
      blacks = Math.min(blacks, -18);
      contrast = 26;
      dehaze = 10;
      clarity = 24;
      vibrance = 14;
      sharpenAmount = 0.36;
      vignette = -18;
      centerLift = 0.03;
      straightenDeg = estimatedTiltDeg;
      decisions.push("Applied punchy street contrast, deep blacks & architectural clarity");
      if (Math.abs(straightenDeg) >= 0.8) {
        decisions.push(`Auto-straightened framing by ${straightenDeg.toFixed(1)}°`);
      }
      break;
  }

  // 3. Optional Style Modifier (Natural / Cinematic / Black & White) — still zero sliders
  if (style === "cinematic") {
    contrast = clamp(contrast + 8, -20, 42);
    blacks = clamp(blacks + 6, -24, 16); // subtle filmic matte toe
    saturation = clamp(saturation - 8, -30, 20);
    splitWarmHighlight = 0.16;
    splitCoolShadow = 0.14;
    vignette = clamp(vignette - 10, -32, 0);
    decisions.push("Cinematic style: warm highlight / cool shadow split-toning & filmic contrast");
  } else if (style === "bw") {
    monochrome = true;
    // Classic red-weighted fine art B&W (deepens blue skies, flatters skin luminance)
    bwWeights =
      detectedScene === "portrait" || detectedScene === "wedding"
        ? [0.38, 0.52, 0.1]
        : [0.34, 0.54, 0.12];
    contrast = clamp(contrast + 14, 10, 45);
    blacks = clamp(blacks - 8, -32, 0);
    clarity = clamp(clarity + 10, 0, 35);
    vignette = clamp(vignette - 10, -32, 0);
    decisions.push("Black & White style: luminance-weighted monochrome with deep tonal separation");
  } else {
    decisions.push("Natural style: true-to-life color balance & clean dynamic range");
  }

  return {
    scene: detectedScene,
    style,
    temperature,
    tint,
    vibrance,
    saturation,
    skinRedOrangeDamp,
    warmFoodBoost,
    greenTame,
    exposure,
    highlights,
    shadows,
    whites,
    blacks,
    contrast,
    dehaze,
    denoiseStrength,
    clarity,
    sharpenAmount,
    vignette,
    centerLift,
    straightenDeg,
    splitWarmHighlight,
    splitCoolShadow,
    monochrome,
    bwWeights,
    decisions,
  };
}
