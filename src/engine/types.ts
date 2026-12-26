export type PhotoSceneType =
  | "portrait"
  | "landscape"
  | "night"
  | "wedding"
  | "product"
  | "street"
  | "food";

export type StyleMode = "natural" | "cinematic" | "bw";

export type ProblemId =
  | "too-dark"
  | "too-bright"
  | "blown-highlights"
  | "crushed-shadows"
  | "yellow-cast"
  | "blue-cast"
  | "green-cast"
  | "dull-colors"
  | "oversaturated"
  | "soft-blur"
  | "severe-blur"
  | "noisy-grain"
  | "flat-hazy"
  | "tilted-horizon"
  | "flat-skin"
  | "red-eye"
  | "washed-sky"
  | "dull-greens"
  | "low-resolution";

export type ProblemCategory =
  | "exposure"
  | "color"
  | "sharpness"
  | "noise"
  | "contrast"
  | "geometry"
  | "portrait"
  | "landscape"
  | "resolution";

export type ProblemSeverity = "mild" | "moderate" | "severe";

export interface DetectedProblem {
  id: ProblemId;
  label: string;
  category: ProblemCategory;
  severity: ProblemSeverity;
  fixable: boolean;
  fixSummary: string;
}

export interface RedEyeSpot {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  radius: number; // normalized 0..1
}

export interface FaceBox {
  x: number; // normalized 0..1
  y: number;
  width: number;
  height: number;
}

export interface SceneAnalysis {
  detectedScene: PhotoSceneType;
  sceneLabel: string;
  confidence: number; // 0 to 1
  reasons: string[];

  // Diagnostic report card
  problems: DetectedProblem[];
  alreadyLooksPro: boolean;
  reportCardHeadline: string;
  honestLimits: string[];

  // Measured pixel telemetry
  meanLuma: number;
  medianLuma: number;
  lowPercentile: number;
  highPercentile: number;
  clippedHighlightRatio: number; // pixels >= 248
  crushedShadowRatio: number; // pixels <= 12
  darkPixelRatio: number;
  brightPixelRatio: number;
  nearWhiteNeutralRatio: number;
  meanSaturation: number;
  centerSkinRatio: number;
  topSkyRatio: number;
  topSkyLuma: number;
  topSkySat: number;
  greenFoliageRatio: number;
  greenAvgSat: number;
  warmFoodRatio: number;
  borderUniformity: number;
  edgeDensity: number;
  sharpnessScore: number; // 0..1 Laplacian edge sharpness
  hazeIndex: number; // 0..1 dark-channel haze estimate
  estimatedNoise: number; // 0..1 luminance shadow noise
  chromaNoise: number; // 0..1 color noise in dark/flat areas
  estimatedTiltDeg: number; // signed CW correction degrees (-5..+5)
  redEyeSpots: RedEyeSpot[];

  // Measured white balance illuminant shift
  wbTempOffset: number; // negative = yellow/warm cast, positive = blue/cool cast
  wbTintOffset: number; // positive = green cast, negative = magenta cast
}

export interface AutoEditPlan {
  scene: PhotoSceneType;
  style: StyleMode;
  alreadyLooksPro: boolean;

  // Color & White Balance
  temperature: number; // -45..+45
  tint: number; // -35..+35
  vibrance: number; // -30..+45 (skin-safe)
  saturation: number; // -35..+25
  skinRedOrangeDamp: number; // 0..0.30
  warmFoodBoost: number; // 0..0.22
  greenTame: number; // 0..0.22
  greenBoost: number; // 0..0.25 (for dull landscape greens)

  // Tone
  exposure: number; // -0.9..+1.05 EV
  highlights: number; // -58..+20
  shadows: number; // -15..+58
  whites: number; // -25..+30
  blacks: number; // -32..+18
  contrast: number; // -15..+38
  dehaze: number; // 0..32
  skyHighlightPull: number; // 0..0.32 graduated top-sky recovery

  // Detail & Optics
  denoiseStrength: number; // 0..0.85 (applied BEFORE sharpening)
  chromaDenoise: number; // 0..0.85
  clarity: number; // -10..+30
  sharpenAmount: number; // 0..0.55 (edge-masked, halo-free)
  vignette: number; // -28..0
  centerLift: number; // 0..0.10

  // Geometry & Portrait targeted fixes
  straightenDeg: number; // -4.5..+4.5
  redEyeSpots: RedEyeSpot[];
  applyBackgroundSoften: boolean;
  faceBox?: FaceBox | null;

  // Style finishing
  splitWarmHighlight: number;
  splitCoolShadow: number;
  monochrome: boolean;
  bwWeights: [number, number, number];

  // Human-readable breakdown of applied fixes
  decisions: string[];
}

export interface BeforeAfterSafetyCheck {
  passed: boolean;
  dialedBack: boolean;
  highlightClipBefore: number;
  highlightClipAfter: number;
  shadowCrushBefore: number;
  shadowCrushAfter: number;
  note: string;
}

export interface LoadedPhoto {
  fileName: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  originalCanvas: HTMLCanvasElement;
  previewDataUrl: string;
  initialAnalysis: SceneAnalysis;
}

export interface ProcessedPhotoResult {
  analysis: SceneAnalysis;
  plan: AutoEditPlan;
  safety: BeforeAfterSafetyCheck;
  editedCanvas: HTMLCanvasElement;
  editedDataUrl: string;
  outputWidth: number;
  outputHeight: number;
  processingMs: number;
}
