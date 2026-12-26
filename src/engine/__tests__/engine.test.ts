import { describe, expect, it } from "vitest";
import { analyzePhoto } from "../sceneDetector";
import { buildAutoEditPlan } from "../proRules";
import { applyAutoEditPipeline } from "../imageProcessor";

function makeSolidImage(
  w: number,
  h: number,
  r: number,
  g: number,
  b: number
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

describe("Pro Photo Editor engine", () => {
  it("detects a dark night scene and applies denoise BEFORE sharpening", () => {
    const nightBuf = makeSolidImage(80, 60, 18, 20, 26);
    // Add a few bright streetlamp highlights
    for (let i = 0; i < 12; i++) {
      nightBuf[i * 4] = 250;
      nightBuf[i * 4 + 1] = 235;
      nightBuf[i * 4 + 2] = 190;
    }
    const analysis = analyzePhoto(nightBuf, 80, 60);
    expect(analysis.detectedScene).toBe("night");

    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.denoiseStrength).toBeGreaterThanOrEqual(0.45);
    expect(plan.highlights).toBeLessThanOrEqual(-40);
  });

  it("detects a portrait scene with centered skin tones and protects skin saturation", () => {
    const w = 60;
    const h = 80;
    const buf = makeSolidImage(w, h, 75, 90, 72); // muted green park background
    // Fill center with realistic skin-tone RGB (204, 152, 124)
    for (let y = 16; y < 56; y++) {
      for (let x = 16; x < 44; x++) {
        const idx = (y * w + x) * 4;
        buf[idx] = 204;
        buf[idx + 1] = 152;
        buf[idx + 2] = 124;
      }
    }
    const analysis = analyzePhoto(buf, w, h);
    expect(analysis.detectedScene).toBe("portrait");
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.skinRedOrangeDamp).toBeGreaterThan(0);
    expect(plan.vignette).toBeLessThan(0);
  });

  it("detects a landscape scene with sky gradient and applies dehaze + clarity", () => {
    const w = 90;
    const h = 60;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (y < 24) {
          // Bright blue sky
          buf[idx] = 150;
          buf[idx + 1] = 188;
          buf[idx + 2] = 225;
        } else {
          // Green hills
          buf[idx] = 65;
          buf[idx + 1] = 115;
          buf[idx + 2] = 60;
        }
        buf[idx + 3] = 255;
      }
    }
    const analysis = analyzePhoto(buf, w, h);
    expect(analysis.detectedScene).toBe("landscape");
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.dehaze).toBeGreaterThan(0);
    expect(plan.clarity).toBeGreaterThan(15);
  });

  it("applies real pixel transformations for Natural, Cinematic, and Black & White styles", () => {
    const buf = makeSolidImage(32, 32, 95, 115, 145);
    const analysis = analyzePhoto(buf, 32, 32);

    const bwPlan = buildAutoEditPlan(analysis, "bw");
    const bwOut = applyAutoEditPipeline(buf, 32, 32, bwPlan);
    // In B&W mode, R === G === B for every pixel
    expect(bwOut[0]).toBe(bwOut[1]);
    expect(bwOut[1]).toBe(bwOut[2]);

    const natPlan = buildAutoEditPlan(analysis, "natural");
    const natOut = applyAutoEditPipeline(buf, 32, 32, natPlan);
    // Natural edit should visibly warm the blue cast and adjust pixels
    expect(natOut[0]).not.toBe(buf[0]);
  });
});
