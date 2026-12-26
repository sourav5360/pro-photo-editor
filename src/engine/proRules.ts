import type { AutoEditPlan, FaceBox, ProblemId, SceneAnalysis, StyleMode } from "./types";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function hasProblem(analysis: SceneAnalysis, id: ProblemId): boolean {
  return analysis.problems.some((p) => p.id === id);
}

/**
 * Builds a measured, problem-driven automatic editing plan.
 * Rules:
 * - Starts from neutral zero (NO blind generic filter).
 * - Applies fixes proportional to measured pixel diagnostics.
 * - Caps every adjustment so a good photo is never ruined.
 * - If alreadyLooksPro && style === "natural", changes almost nothing.
 */
export function buildAutoEditPlan(
  analysis: SceneAnalysis,
  style: StyleMode,
  faceBox?: FaceBox | null
): AutoEditPlan {
  const {
    detectedScene,
    alreadyLooksPro,
    medianLuma,
    lowPercentile,
    estimatedNoise,
    chromaNoise,
    estimatedTiltDeg,
    wbTempOffset,
    wbTintOffset,
    redEyeSpots,
  } = analysis;

  // Start completely neutral — every change must be earned by measured evidence
  let temperature = 0;
  let tint = 0;
  let vibrance = 0;
  let saturation = 0;
  let skinRedOrangeDamp = 0;
  let warmFoodBoost = 0;
  let greenTame = 0;
  let greenBoost = 0;

  let exposure = 0;
  let highlights = 0;
  let shadows = 0;
  let whites = 0;
  let blacks = 0;
  let contrast = 0;
  let dehaze = 0;
  let skyHighlightPull = 0;

  let denoiseStrength = 0;
  let chromaDenoise = 0;
  let clarity = 0;
  let sharpenAmount = 0;
  let vignette = 0;
  let centerLift = 0;
  let straightenDeg = 0;
  let applyBackgroundSoften = false;

  let splitWarmHighlight = 0;
  let splitCoolShadow = 0;
  let monochrome = false;
  let bwWeights: [number, number, number] = [0.32, 0.56, 0.12];

  const decisions: string[] = [];

  // Guard: If no problems were found and user wants Natural, change almost nothing!
  if (alreadyLooksPro && style === "natural") {
    decisions.push("Already looks professional — preserved original look with minimal polish");
    return {
      scene: detectedScene,
      style,
      alreadyLooksPro: true,
      temperature: 0,
      tint: 0,
      vibrance: 3,
      saturation: 0,
      skinRedOrangeDamp: detectedScene === "portrait" ? 0.05 : 0,
      warmFoodBoost: 0,
      greenTame: 0,
      greenBoost: 0,
      exposure: 0,
      highlights: -3,
      shadows: 3,
      whites: 0,
      blacks: 0,
      contrast: 3,
      dehaze: 0,
      skyHighlightPull: 0,
      denoiseStrength: 0,
      chromaDenoise: 0,
      clarity: 2,
      sharpenAmount: 0.08,
      vignette: 0,
      centerLift: 0,
      straightenDeg: 0,
      redEyeSpots: [],
      applyBackgroundSoften: false,
      faceBox: null,
      splitWarmHighlight: 0,
      splitCoolShadow: 0,
      monochrome: false,
      bwWeights,
      decisions,
    };
  }

  // 1. Exposure & Tone Fixes (only when measured)
  if (hasProblem(analysis, "too-dark")) {
    // Preserve authentic night mood on night shots; lift indoor/day shots more generously
    const target = detectedScene === "night" ? 0.30 : 0.48;
    const rawLift = (target - medianLuma) * 2.1;
    exposure = Number(
      clamp(rawLift, 0.25, detectedScene === "night" ? 0.52 : 0.95).toFixed(2)
    );
    shadows = Math.round(clamp(detectedScene === "night" ? 28 : 44, 18, 52));
    highlights = -22; // protect lamps/windows while lifting darks
    whites = detectedScene === "night" ? 6 : 16;
    decisions.push(`Lifted underexposed image (+${exposure.toFixed(2)} EV) & recovered dark shadows`);
  } else if (hasProblem(analysis, "too-bright")) {
    const rawDrop = (0.54 - medianLuma) * 1.5;
    exposure = Number(clamp(rawDrop, -0.75, -0.2).toFixed(2));
    highlights = -36;
    blacks = -10;
    decisions.push(`Reduced overexposure (${exposure.toFixed(2)} EV) & protected bright tones`);
  }

  if (hasProblem(analysis, "blown-highlights")) {
    highlights = Math.min(highlights, detectedScene === "night" ? -48 : -40);
    whites = Math.min(whites, -8);
    decisions.push("Pulled back blown highlights to preserve bright detail");
  }

  if (hasProblem(analysis, "crushed-shadows")) {
    shadows = Math.max(shadows, detectedScene === "night" ? 26 : 36);
    blacks = Math.max(blacks, 6);
    decisions.push("Opened crushed shadow regions gently");
  }

  // 2. White Balance Cast Fixes (measured from Shades-of-Gray)
  if (hasProblem(analysis, "yellow-cast")) {
    // Keep night streetlamps slightly warm (50% damp), neutralize indoor tungsten strongly (75%)
    const damp = detectedScene === "night" ? 0.5 : 0.78;
    temperature = Math.round(clamp(wbTempOffset * damp, -36, -8));
    decisions.push("Neutralized yellow colour cast for clean whites & natural colour");
  } else if (hasProblem(analysis, "blue-cast")) {
    temperature = Math.round(clamp(wbTempOffset * 0.72, 8, 32));
    decisions.push("Warmed cool blue colour cast");
  }

  if (hasProblem(analysis, "green-cast")) {
    tint = Math.round(clamp(wbTintOffset * 0.65, 6, 22));
    decisions.push("Corrected green tint cast");
  }

  // 3. Color Vibrance & Saturation
  if (hasProblem(analysis, "dull-colors")) {
    vibrance = detectedScene === "portrait" ? 16 : 24;
    decisions.push("Boosted natural vibrance while protecting skin tones");
  } else if (hasProblem(analysis, "oversaturated")) {
    saturation = -18;
    vibrance = -6;
    decisions.push("Tamed oversaturated colours to look natural");
  }

  // 4. Noise / Grain (ALWAYS applied before sharpening!)
  if (hasProblem(analysis, "noisy-grain")) {
    denoiseStrength = Number(
      clamp(Math.max(0.45, estimatedNoise * 0.9), 0.45, 0.82).toFixed(2)
    );
    chromaDenoise = Number(
      clamp(Math.max(0.4, chromaNoise * 0.95), 0.4, 0.85).toFixed(2)
    );
    decisions.push("Applied edge-preserving luminance & chroma noise reduction before sharpening");
  }

  // 5. Contrast / Hazy / Flat
  if (hasProblem(analysis, "flat-hazy")) {
    dehaze = detectedScene === "landscape" ? 24 : 12;
    contrast = Math.max(contrast, 18);
    clarity = Math.max(clarity, detectedScene === "portrait" ? 8 : 22);
    blacks = Math.min(blacks, lowPercentile > 0.04 ? -16 : -10);
    decisions.push(
      detectedScene === "landscape"
        ? "Cleared atmospheric haze & restored crisp midtone contrast"
        : "Restored contrast & anchored clean black point"
    );
  }

  // 6. Sharpness / Blur (Safe halo-free edge-masked sharpening; honest cap on severe blur)
  if (hasProblem(analysis, "severe-blur")) {
    sharpenAmount = 0.08; // Do NOT create ugly halos on unfixable motion/defocus blur
    decisions.push("Severe blur detected — skipped aggressive sharpening to prevent halos");
  } else if (hasProblem(analysis, "soft-blur")) {
    sharpenAmount = denoiseStrength > 0 ? 0.24 : 0.42;
    decisions.push("Applied edge-masked sharpening to restore crispness without halos");
  } else {
    sharpenAmount = denoiseStrength > 0 ? 0.16 : 0.22;
  }

  // 7. Tilted Horizon
  if (hasProblem(analysis, "tilted-horizon")) {
    straightenDeg = clamp(estimatedTiltDeg, -4.5, 4.5);
    decisions.push(`Auto-straightened tilted horizon (${straightenDeg.toFixed(1)}°)`);
  }

  // 8. Portrait-Specific Pro Fixes
  if (detectedScene === "portrait" || detectedScene === "wedding") {
    skinRedOrangeDamp = 0.14;
    if (hasProblem(analysis, "flat-skin")) {
      temperature = clamp(temperature + 5, -24, 24);
      highlights = Math.min(highlights, -18);
      shadows = Math.max(shadows, 18);
      contrast = Math.max(contrast, 12);
      vibrance = Math.max(vibrance, 14);
      centerLift = 0.07;
      vignette = -14;
      decisions.push("Applied skin-friendly portrait tone curve, gentle shadow lift & subject focus");
    }
    if (redEyeSpots.length > 0) {
      decisions.push(`Removed ${redEyeSpots.length} red-eye reflection(s)`);
    }
    if (faceBox) {
      applyBackgroundSoften = true;
      decisions.push("Applied subtle background softening around reliably detected face");
    }
  }

  // 9. Landscape-Specific Pro Fixes
  if (detectedScene === "landscape") {
    if (hasProblem(analysis, "washed-sky")) {
      skyHighlightPull = 0.24;
      highlights = Math.min(highlights, -28);
      decisions.push("Applied graduated top-sky highlight recovery");
    }
    if (hasProblem(analysis, "dull-greens")) {
      greenBoost = 0.18;
      vibrance = Math.max(vibrance, 18);
      decisions.push("Enriched dull landscape greens naturally");
    }
  }

  // 10. Food / Product / Street targeted balance (only mild polish if needed)
  if (detectedScene === "food" && !hasProblem(analysis, "oversaturated")) {
    warmFoodBoost = 0.12;
    clarity = Math.max(clarity, 14);
    whites = Math.max(whites, 8);
  } else if (detectedScene === "product") {
    clarity = Math.max(clarity, 18);
    vignette = 0;
  } else if (detectedScene === "street") {
    contrast = Math.max(contrast, 18);
    clarity = Math.max(clarity, 16);
    vignette = Math.min(vignette, -12);
  }

  // 11. Optional Style Finishing (Natural / Cinematic / Black & White) — still zero sliders
  if (style === "cinematic") {
    contrast = clamp(contrast + 8, -10, 36);
    blacks = clamp(blacks + 5, -24, 14);
    saturation = clamp(saturation - 8, -28, 15);
    splitWarmHighlight = 0.15;
    splitCoolShadow = 0.14;
    vignette = clamp(vignette - 10, -28, 0);
    decisions.push("Cinematic style: warm highlights & cool shadow split-toning");
  } else if (style === "bw") {
    monochrome = true;
    bwWeights =
      detectedScene === "portrait" || detectedScene === "wedding"
        ? [0.38, 0.52, 0.1]
        : [0.34, 0.54, 0.12];
    contrast = clamp(contrast + 14, 10, 38);
    blacks = clamp(blacks - 6, -30, 0);
    clarity = clamp(clarity + 8, 0, 30);
    vignette = clamp(vignette - 10, -28, 0);
    decisions.push("Black & White style: fine-art luminance-weighted monochrome");
  }

  // Final strict safety caps so we NEVER ruin a photo
  exposure = Number(clamp(exposure, -0.85, 0.95).toFixed(2));
  contrast = clamp(contrast, -15, 36);
  highlights = clamp(highlights, -55, 20);
  shadows = clamp(shadows, -15, 52);
  whites = clamp(whites, -20, 28);
  blacks = clamp(blacks, -30, 16);
  temperature = clamp(temperature, -38, 38);
  tint = clamp(tint, -25, 25);
  vibrance = clamp(vibrance, -25, 32);
  saturation = clamp(saturation, -30, 20);
  dehaze = clamp(dehaze, 0, 28);
  clarity = clamp(clarity, -10, 28);
  sharpenAmount = clamp(sharpenAmount, 0, 0.5);

  return {
    scene: detectedScene,
    style,
    alreadyLooksPro: false,
    temperature,
    tint,
    vibrance,
    saturation,
    skinRedOrangeDamp,
    warmFoodBoost,
    greenTame,
    greenBoost,
    exposure,
    highlights,
    shadows,
    whites,
    blacks,
    contrast,
    dehaze,
    skyHighlightPull,
    denoiseStrength,
    chromaDenoise,
    clarity,
    sharpenAmount,
    vignette,
    centerLift,
    straightenDeg,
    redEyeSpots,
    applyBackgroundSoften,
    faceBox: faceBox ?? null,
    splitWarmHighlight,
    splitCoolShadow,
    monochrome,
    bwWeights,
    decisions,
  };
}
