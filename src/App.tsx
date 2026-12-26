import React, { useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  ImagePlus,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type {
  LoadedPhoto,
  ProcessedPhotoResult,
  StyleMode,
} from "./engine/types";
import { loadPhotoFile, runOneTapProEdit } from "./engine/imageProcessor";
import { BeforeAfterSlider } from "./components/BeforeAfterSlider";

const BASE = import.meta.env.BASE_URL;

interface SampleItem {
  id: string;
  label: string;
  problemTag: string;
  url: string;
  fileName: string;
}

const SAMPLES: SampleItem[] = [
  {
    id: "dark",
    label: "Too Dark",
    problemTag: "Underexposed · Crushed shadows",
    url: `${BASE}samples/dark.jpg`,
    fileName: "sample-dark.jpg",
  },
  {
    id: "yellow-cast",
    label: "Yellow Cast",
    problemTag: "Warm tungsten colour cast",
    url: `${BASE}samples/yellow-cast.jpg`,
    fileName: "sample-yellow-cast.jpg",
  },
  {
    id: "noisy-night",
    label: "Noisy Night",
    problemTag: "High-ISO grain · Blown lamps",
    url: `${BASE}samples/night.jpg`,
    fileName: "sample-noisy-night.jpg",
  },
  {
    id: "hazy-landscape",
    label: "Hazy Landscape",
    problemTag: "Washed sky · Flat haze",
    url: `${BASE}samples/landscape.jpg`,
    fileName: "sample-hazy-landscape.jpg",
  },
  {
    id: "tilted",
    label: "Tilted Horizon",
    problemTag: "Crooked sea horizon (~3°)",
    url: `${BASE}samples/tilted.jpg`,
    fileName: "sample-tilted.jpg",
  },
  {
    id: "flat-portrait",
    label: "Flat Portrait",
    problemTag: "Overcast · Flat skin tones",
    url: `${BASE}samples/portrait.jpg`,
    fileName: "sample-flat-portrait.jpg",
  },
];

const STYLE_OPTIONS: { id: StyleMode; label: string; desc: string }[] = [
  { id: "natural", label: "Natural", desc: "True-to-life fix" },
  { id: "cinematic", label: "Cinematic", desc: "Warm hi, cool shadow" },
  { id: "bw", label: "Black & White", desc: "Fine-art monochrome" },
];

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [style, setStyle] = useState<StyleMode>("natural");
  const [result, setResult] = useState<ProcessedPhotoResult | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleLoadBlob = async (blob: File | Blob, fallbackName: string) => {
    setError(null);
    setResult(null);
    setBusyLabel("Preparing photograph…");
    setProgress(15);
    try {
      const loaded = await loadPhotoFile(blob, fallbackName, (label) =>
        setBusyLabel(label)
      );
      setPhoto(loaded);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not open this image. Try JPG, PNG, WebP, or HEIC."
      );
    } finally {
      setBusyLabel(null);
      setProgress(0);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void handleLoadBlob(file, file.name);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleLoadBlob(file, file.name);
  };

  const handleSampleClick = async (sample: SampleItem) => {
    setError(null);
    setBusyLabel(`Loading ${sample.label} sample…`);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = "anonymous";
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Failed to load sample photo."));
        el.src = sample.url;
      });
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable.");
      ctx.drawImage(img, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        c.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Failed to encode sample."))),
          "image/jpeg",
          0.95
        );
      });
      await handleLoadBlob(blob, sample.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sample.");
      setBusyLabel(null);
    }
  };

  const handleMakeProfessional = async (overrideStyle?: StyleMode) => {
    if (!photo) return;
    const chosenStyle = overrideStyle ?? style;
    setError(null);
    setBusyLabel("Diagnosing & fixing photo…");
    setProgress(15);
    try {
      const processed = await runOneTapProEdit(
        photo,
        chosenStyle,
        (pct, label) => {
          setProgress(pct);
          setBusyLabel(label);
        }
      );
      setResult(processed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Processing failed on this device."
      );
    } finally {
      setBusyLabel(null);
      setProgress(0);
    }
  };

  const handleStyleSelect = (nextStyle: StyleMode) => {
    setStyle(nextStyle);
    if (result && photo) {
      void handleMakeProfessional(nextStyle);
    }
  };

  const handleDownload = () => {
    if (!result || !photo) return;
    result.editedCanvas.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const base = photo.fileName.replace(/\.[^.]+$/, "");
        a.href = url;
        a.download = `${base}-pro-${result.plan.style}.jpg`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      "image/jpeg",
      0.95
    );
  };

  const handleReset = () => {
    setPhoto(null);
    setResult(null);
    setError(null);
    setStyle("natural");
  };

  const activeAnalysis = result?.analysis ?? photo?.initialAnalysis ?? null;

  return (
    <div className="min-h-screen bg-[#0e0f11] text-[#f3f4f6] flex flex-col">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#1f2228] bg-[#0e0f11]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1a1d23] border border-[#2a2e37] text-[#f59e0b]">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white leading-tight">
                Pro Photo Editor
              </h1>
              <p className="text-[11px] text-[#9ca3af] leading-tight">
                Auto photo fixer · One tap · Zero sliders
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-full border border-[#232730] bg-[#16191f] px-3 py-1 text-[11px] text-[#cbd5e1]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#34d399]" />
            <span className="hidden sm:inline">100% On-Device · Never Uploaded</span>
            <span className="sm:hidden">100% Local</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6">
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            {error}
          </div>
        )}

        {/* STEP 1: Upload / Empty State */}
        {!photo && (
          <div className="flex flex-col gap-6">
            <div className="text-center pt-1">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Automatic Pro Photo Fixer.
              </h2>
              <p className="mt-2 text-sm sm:text-base text-[#9ca3af] max-w-xl mx-auto">
                Upload a photo. We measure the actual pixels to spot exposure,
                colour cast, noise, haze, blur, or tilt — and fix only what needs
                fixing in one tap.
              </p>
            </div>

            {/* Big Tap / Drop Zone */}
            <div
              id="upload-dropzone"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  fileInputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all ${
                isDragging
                  ? "border-[#f59e0b] bg-[#f59e0b]/10"
                  : "border-[#2c313c] bg-[#14171d] hover:border-[#4b5263] hover:bg-[#181c23]"
              }`}
            >
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1f242d] text-[#f59e0b]">
                {busyLabel ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : (
                  <ImagePlus className="h-7 w-7" />
                )}
              </div>
              <span className="text-lg font-semibold text-white">
                {busyLabel ? busyLabel : "Tap to Upload or Drop a Photo"}
              </span>
              <span className="mt-1.5 text-xs sm:text-sm text-[#9ca3af]">
                JPG, PNG, WebP, or iPhone HEIC · Original untouched · No watermarks
              </span>
            </div>

            {/* 6 Diagnostic Problem Test Samples */}
            <div>
              <p className="mb-3 text-center text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                Test instantly on 6 real photo problems
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {SAMPLES.map((s) => (
                  <button
                    key={s.id}
                    id={`sample-${s.id}`}
                    type="button"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void handleSampleClick(s)}
                    className="group flex flex-col overflow-hidden rounded-xl border border-[#242830] bg-[#14171d] text-left transition-colors hover:border-[#f59e0b]/60 hover:bg-[#1a1e26] disabled:opacity-50"
                  >
                    <img
                      src={s.url}
                      alt={s.label}
                      className="h-28 sm:h-32 w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="p-2.5">
                      <div className="text-sm font-semibold text-white">
                        {s.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#9ca3af] line-clamp-1">
                        {s.problemTag}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2 & 3: Photo Loaded -> Report Card -> One-Tap Fix & Compare */}
        {photo && activeAnalysis && (
          <div className="flex flex-col gap-4">
            {/* Progress Bar */}
            {busyLabel && (
              <div className="rounded-xl border border-[#2b303a] bg-[#15181e] p-4">
                <div className="flex items-center justify-between text-sm font-medium text-white">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-[#f59e0b]" />
                    {busyLabel}
                  </span>
                  <span className="font-mono text-xs text-[#f59e0b]">
                    {progress}%
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#242933]">
                  <div
                    className="h-full rounded-full bg-[#f59e0b] transition-all duration-200"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Plain-English Diagnostic Report Card */}
            <div
              id="diagnostic-report-card"
              className="mx-auto w-full max-w-3xl rounded-2xl border border-[#262b36] bg-[#14171d] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  id="detected-scene-badge"
                  className="rounded-full border border-[#f59e0b]/40 bg-[#f59e0b]/15 px-3 py-0.5 text-xs font-semibold text-[#fbbf24]"
                >
                  Scene: {activeAnalysis.sceneLabel}
                </span>
                <span className="text-[11px] text-[#9ca3af]">
                  {photo.width} × {photo.height} px
                </span>
              </div>

              <p
                id="report-card-headline"
                className="mt-2.5 text-sm sm:text-base font-semibold text-white"
              >
                {result
                  ? activeAnalysis.reportCardHeadline
                  : activeAnalysis.alreadyLooksPro
                    ? "Already looks professional — no major problems detected"
                    : `Problems found: ${activeAnalysis.problems.map((p) => p.label).join(", ")}`}
              </p>

              {/* Problem Pills */}
              {activeAnalysis.problems.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {activeAnalysis.problems.map((prob) => (
                    <span
                      key={prob.id}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        !prob.fixable
                          ? "border border-slate-600/50 bg-slate-800/70 text-slate-300"
                          : result
                            ? "border border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                            : "border border-amber-500/35 bg-amber-500/15 text-amber-200"
                      }`}
                    >
                      {!prob.fixable ? (
                        <Info className="h-3 w-3" />
                      ) : result ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <AlertCircle className="h-3 w-3" />
                      )}
                      {prob.label}
                      {result && prob.fixable ? " ✓" : ""}
                    </span>
                  ))}
                </div>
              )}

              {/* Honest Limits Notice (if any unfixable issue detected) */}
              {activeAnalysis.honestLimits.length > 0 && (
                <div className="mt-3 rounded-xl border border-slate-700/60 bg-slate-900/60 px-3 py-2 text-xs text-slate-300">
                  <strong className="text-slate-200">Honest limit:</strong>{" "}
                  {activeAnalysis.honestLimits.join(" ")}
                </div>
              )}
            </div>

            {/* Image Preview or Before/After Comparison */}
            {result ? (
              <BeforeAfterSlider
                beforeUrl={photo.previewDataUrl}
                afterUrl={result.editedDataUrl}
                alt={photo.fileName}
              />
            ) : (
              <div className="relative mx-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-[#262930] bg-[#14161a] shadow-xl">
                <img
                  src={photo.previewDataUrl}
                  alt={photo.fileName}
                  className="block max-h-[58vh] w-full object-contain bg-[#0c0d0f]"
                />
                <span className="absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-[#e5e7eb]">
                  Original
                </span>
              </div>
            )}

            {/* Optional Style Selector (3 choices only — zero manual sliders) */}
            <div className="mx-auto w-full max-w-3xl">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                Style (Optional)
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {STYLE_OPTIONS.map((opt) => {
                  const active = style === opt.id;
                  return (
                    <button
                      key={opt.id}
                      id={`style-${opt.id}`}
                      type="button"
                      disabled={Boolean(busyLabel)}
                      onClick={() => handleStyleSelect(opt.id)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition-all disabled:opacity-50 ${
                        active
                          ? "border-[#f59e0b] bg-[#f59e0b]/15 text-white"
                          : "border-[#252932] bg-[#15181e] text-[#cbd5e1] hover:border-[#3b4150]"
                      }`}
                    >
                      <div className="text-sm font-semibold">{opt.label}</div>
                      <div className="mt-0.5 hidden sm:block text-[11px] text-[#9ca3af]">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Action Buttons */}
            <div className="mx-auto flex w-full max-w-3xl flex-col sm:flex-row gap-3">
              {!result ? (
                <button
                  id="btn-make-pro"
                  type="button"
                  disabled={Boolean(busyLabel)}
                  onClick={() => void handleMakeProfessional()}
                  className="flex flex-1 items-center justify-center gap-2.5 rounded-2xl bg-[#f59e0b] px-6 py-4 text-base font-bold text-[#111317] shadow-lg shadow-[#f59e0b]/20 transition-all hover:bg-[#fbbf24] active:scale-[0.99] disabled:opacity-50"
                >
                  <Sparkles className="h-5 w-5" />
                  <span>Make it Professional</span>
                </button>
              ) : (
                <button
                  id="btn-download"
                  type="button"
                  onClick={handleDownload}
                  className="flex flex-1 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 rounded-2xl bg-[#f59e0b] px-6 py-3.5 text-base font-bold text-[#111317] shadow-lg shadow-[#f59e0b]/20 transition-all hover:bg-[#fbbf24] active:scale-[0.99]"
                >
                  <span className="flex items-center gap-2">
                    <Download className="h-5 w-5" />
                    <span>Download JPEG</span>
                  </span>
                  <span className="text-xs font-semibold opacity-80">
                    (95% Quality · {result.outputWidth} × {result.outputHeight} px)
                  </span>
                </button>
              )}

              <button
                id="btn-new-photo"
                type="button"
                onClick={handleReset}
                className="flex items-center justify-center gap-2 rounded-2xl border border-[#2a2e38] bg-[#161920] px-5 py-4 text-sm font-semibold text-[#e5e7eb] transition-colors hover:bg-[#1f242d]"
              >
                <RefreshCw className="h-4 w-4" />
                <span>New Photo</span>
              </button>
            </div>

            {/* Fixes Applied Breakdown & Safety Verification */}
            {result && (
              <div className="mx-auto w-full max-w-3xl rounded-2xl border border-[#22262e] bg-[#14171d] p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                    Fixes Applied ({result.processingMs} ms)
                  </span>
                  <span className="text-xs text-[#34d399]">
                    {result.safety.note}
                  </span>
                </div>
                <ul className="space-y-1.5 text-xs sm:text-sm text-[#d1d5db]">
                  {result.plan.decisions.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#34d399]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#1c1f26] py-4 text-center text-xs text-[#6b7280]">
        Pro Photo Editor · Measured local pixel diagnosis &amp; DSP fixing · No
        uploads, no watermarks, no ads
      </footer>
    </div>
  );
}
