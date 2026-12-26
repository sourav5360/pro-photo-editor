export type PhotoSceneType =
  | "portrait"
  | "landscape"
  | "night"
  | "wedding"
  | "product"
  | "street"
  | "food";

export type StyleMode = "natural" | "cinematic" | "bw";

export interface SceneAnalysis {
  detectedScene: PhotoSceneType;
  sceneLabel: string;
  confidence: number; // 0 to 1
  reasons: string[];

  // Measured pixel telemetry
  meanLuma: number; // 0 to 1
  medianLuma: number; // 0 to 1
  lowPercentile: number; // 0.5% luma (0..1)
  highPercentile: number; // 99.5% luma (0..1)
  darkPixelRatio: number; // fraction < 0.20
  brightPixelRatio: number; // fraction > 0.85
  nearWhiteNeutralRatio: number; // clean white clothing/background ratio
  centerSkinRatio: number; // YCbCr skin ratio in center portrait zone
  topSkyRatio: number; // sky-like pixels in top 35%
  greenFoliageRatio: number; // foliage/nature hue ratio
  warmFoodRatio: number; // warm appetizing red/orange/gold center ratio
  borderUniformity: number; // 0..1 (high = studio/product backdrop)
  edgeDensity: number; // 0..1 average Sobel edge strength
  estimatedNoise: number; // 0..1 shadow noise estimate
  estimatedTiltDeg: number; // -5..+5 deg (0 if no confident horizon)

  // Measured white balance illuminant shift
  wbTempOffset: number; // -40..+40
  wbTintOffset: number; // -30..+30
}

export interface AutoEditPlan {
  scene: PhotoSceneType;
  style: StyleMode;

  // Color & White Balance
  temperature: number; // -45..+45
  tint: number; // -35..+35
  vibrance: number; // -30..+45 (skin-safe)
  saturation: number; // -100..+30
  skinRedOrangeDamp: number; // 0..0.35 (protects skin from oversaturation)
  warmFoodBoost: number; // 0..0.25
  greenTame: number; // 0..0.25

  // Tone (Adobe Lightroom tone order)
  exposure: number; // -1.2..+1.2 EV
  highlights: number; // -60..+30
  shadows: number; // -20..+65
  whites: number; // -30..+35
  blacks: number; // -35..+20
  contrast: number; // -20..+45
  dehaze: number; // 0..35

  // Detail & Optics
  denoiseStrength: number; // 0..1 (applied BEFORE sharpening)
  clarity: number; // -15..+35
  sharpenAmount: number; // 0..0.85
  vignette: number; // -35..0 (negative darkens corners)
  centerLift: number; // 0..0.12 (subtle radial subject lift)

  // Geometry
  straightenDeg: number; // -4.5..+4.5

  // Style finishing
  splitWarmHighlight: number; // 0..0.25
  splitCoolShadow: number; // 0..0.25
  monochrome: boolean;
  bwWeights: [number, number, number];

  // Human-readable breakdown of pro decisions applied
  decisions: string[];
}

export interface LoadedPhoto {
  fileName: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  originalCanvas: HTMLCanvasElement;
  previewDataUrl: string;
}

export interface ProcessedPhotoResult {
  analysis: SceneAnalysis;
  plan: AutoEditPlan;
  editedCanvas: HTMLCanvasElement;
  editedDataUrl: string;
  processingMs: number;
}
