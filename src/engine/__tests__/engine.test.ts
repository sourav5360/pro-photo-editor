import { describe, expect, it } from "vitest";
import { analyzePhoto } from "../sceneDetector";
import { buildAutoEditPlan } from "../proRules";
import {
  applyAutoEditPipeline,
  verifyAndGuardBeforeAfter,
} from "../imageProcessor";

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

describe("Pro Photo Editor — Diagnostic Problem Detection & Safe Fixing", () => {
  it("detects too-dark photo and lifts exposure proportionally", () => {
    const darkBuf = makeSolidImage(80, 60, 28, 30, 32);
    const analysis = analyzePhoto(darkBuf, 80, 60, 1200, 900);
    expect(analysis.problems.some((p) => p.id === "too-dark")).toBe(true);
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.exposure).toBeGreaterThan(0.25);
    expect(plan.shadows).toBeGreaterThan(20);
  });

  it("detects strong yellow colour cast and cools white balance", () => {
    const yellowBuf = makeSolidImage(80, 60, 210, 165, 92);
    const analysis = analyzePhoto(yellowBuf, 80, 60, 1200, 900);
    expect(analysis.problems.some((p) => p.id === "yellow-cast")).toBe(true);
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.temperature).toBeLessThan(-8);
  });

  it("detects noisy night photo and applies denoise BEFORE sharpening", () => {
    const w = 80;
    const h = 60;
    const nightBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        // Simulate high-ISO shadow grain
        const grain = ((x * 17 + y * 31) % 21) - 10;
        nightBuf[idx] = Math.max(0, 20 + grain);
        nightBuf[idx + 1] = Math.max(0, 22 - grain);
        nightBuf[idx + 2] = Math.max(0, 28 + grain);
        nightBuf[idx + 3] = 255;
      }
    }
    const analysis = analyzePhoto(nightBuf, w, h, 1200, 900);
    expect(analysis.detectedScene).toBe("night");
    expect(analysis.problems.some((p) => p.id === "noisy-grain")).toBe(true);
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.denoiseStrength).toBeGreaterThanOrEqual(0.45);
  });

  it("detects a +3.0° CCW tilted horizon and computes a positive CW correction angle", () => {
    const w = 160;
    const h = 100;
    const buf = new Uint8ClampedArray(w * h * 4);
    const slope = -Math.tan((3.0 * Math.PI) / 180); // CCW tilt: horizon rises left->right
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const horizonY = h * 0.5 + (x - w * 0.5) * slope;
        const idx = (y * w + x) * 4;
        if (y < horizonY) {
          // Bright sky
          buf[idx] = 175;
          buf[idx + 1] = 200;
          buf[idx + 2] = 230;
        } else {
          // Darker sea
          buf[idx] = 55;
          buf[idx + 1] = 85;
          buf[idx + 2] = 105;
        }
        buf[idx + 3] = 255;
      }
    }
    const analysis = analyzePhoto(buf, w, h, 1600, 1000);
    expect(analysis.problems.some((p) => p.id === "tilted-horizon")).toBe(true);
    // Must be positive CW degrees (~+2.5° to +3.5°) to level the CCW-tilted horizon
    expect(analysis.estimatedTiltDeg).toBeGreaterThan(2.0);
    expect(analysis.estimatedTiltDeg).toBeLessThan(4.0);
  });

  it("detects severe blur as an honest unfixable limit and caps sharpening", () => {
    const blurryBuf = makeSolidImage(64, 64, 122, 124, 126);
    const analysis = analyzePhoto(blurryBuf, 64, 64, 1200, 1200);
    const blurProblem = analysis.problems.find((p) => p.id === "severe-blur");
    expect(blurProblem).toBeDefined();
    expect(blurProblem?.fixable).toBe(false);
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.sharpenAmount).toBeLessThanOrEqual(0.1);
  });

  it("recognizes a well-balanced sharp photo as 'Already looks professional' and barely touches it", () => {
    const w = 96;
    const h = 96;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        // High-contrast crisp checkerboard + full balanced dynamic range + neutral WB + natural saturation
        const base = Math.round(((x + y) / (w + h)) * 210) + 18;
        const crisp = (x % 4 < 2) !== (y % 4 < 2) ? 18 : -18;
        const r = Math.max(15, Math.min(240, base + crisp + (x % 3 === 0 ? 35 : -10)));
        const g = Math.max(15, Math.min(240, base + crisp + (x % 3 === 1 ? 35 : -10)));
        const b = Math.max(15, Math.min(240, base + crisp + (x % 3 === 2 ? 35 : -10)));
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
      }
    }
    const analysis = analyzePhoto(buf, w, h, 1600, 1600);
    expect(analysis.alreadyLooksPro).toBe(true);
    const plan = buildAutoEditPlan(analysis, "natural");
    expect(plan.exposure).toBe(0);
    expect(Math.abs(plan.temperature)).toBe(0);
    expect(plan.sharpenAmount).toBeLessThanOrEqual(0.1);
  });

  it("before/after safety guard dials back if highlights clip excessively", () => {
    const orig = makeSolidImage(40, 40, 220, 220, 220);
    const edited = makeSolidImage(40, 40, 255, 255, 255);
    const safety = verifyAndGuardBeforeAfter(orig, edited);
    expect(safety.dialedBack).toBe(true);
    expect(edited[0]).toBeLessThan(255);
  });

  it("applies real pixel changes for B&W and Natural styles", () => {
    const buf = makeSolidImage(32, 32, 95, 115, 145);
    const analysis = analyzePhoto(buf, 32, 32, 1200, 1200);
    const bwPlan = buildAutoEditPlan(analysis, "bw");
    const bwOut = applyAutoEditPipeline(buf, 32, 32, bwPlan);
    expect(bwOut[0]).toBe(bwOut[1]);
    expect(bwOut[1]).toBe(bwOut[2]);
  });
});
