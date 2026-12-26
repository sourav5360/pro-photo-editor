import React, { useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Download,
  ImagePlus,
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
  tag: string;
  url: string;
  fileName: string;
}

const SAMPLES: SampleItem[] = [
  {
    id: "portrait",
    label: "Portrait",
    tag: "Overcast · Flat Skin",
    url: `${BASE}samples/portrait.jpg`,
    fileName: "sample-portrait.jpg",
  },
  {
    id: "landscape",
    label: "Landscape",
    tag: "Hazy Cliffs · Bright Sky",
    url: `${BASE}samples/landscape.jpg`,
    fileName: "sample-landscape.jpg",
  },
  {
    id: "night",
    label: "Night Street",
    tag: "High-ISO Grain · Neon",
    url: `${BASE}samples/night.jpg`,
    fileName: "sample-night.jpg",
  },
];

const STYLE_OPTIONS: { id: StyleMode; label: string; desc: string }[] = [
  { id: "natural", label: "Natural", desc: "True-to-life pro balance" },
  { id: "cinematic", label: "Cinematic", desc: "Warm highlights, cool shadows" },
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
    setProgress(10);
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
    setBusyLabel("Analyzing photo…");
    setProgress(12);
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
                One tap · Zero sliders · Real browser image processing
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
            <div className="text-center pt-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Professional edits in one tap.
              </h2>
              <p className="mt-2 text-sm sm:text-base text-[#9ca3af] max-w-xl mx-auto">
                Upload any photo. The app analyzes scene type, lighting, and color
                cast, then applies professional photography rules automatically —
                no sliders, no watermarks, no account needed.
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
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all ${
                isDragging
                  ? "border-[#f59e0b] bg-[#f59e0b]/10"
                  : "border-[#2c313c] bg-[#14171d] hover:border-[#4b5263] hover:bg-[#181c23]"
              }`}
            >
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1f242d] text-[#f59e0b]">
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
                Supports JPG, PNG, WebP, and iPhone HEIC · Original stays untouched
              </span>
            </div>

            {/* Instant Sample Photos */}
            <div>
              <p className="mb-3 text-center text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                Or test instantly with a real unedited sample
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {SAMPLES.map((s) => (
                  <button
                    key={s.id}
                    id={`sample-${s.id}`}
                    type="button"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void handleSampleClick(s)}
                    className="group flex sm:flex-col items-center sm:items-stretch gap-3 sm:gap-0 overflow-hidden rounded-xl border border-[#242830] bg-[#14171d] p-2 sm:p-0 text-left transition-colors hover:border-[#f59e0b]/60 hover:bg-[#1a1e26] disabled:opacity-50"
                  >
                    <img
                      src={s.url}
                      alt={s.label}
                      className="h-20 w-24 sm:h-36 sm:w-full shrink-0 rounded-lg sm:rounded-none object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="sm:p-3">
                      <div className="text-sm font-semibold text-white">
                        {s.label}
                      </div>
                      <div className="text-xs text-[#9ca3af]">{s.tag}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2 & 3: Photo Loaded -> One-Tap Edit & Compare */}
        {photo && (
          <div className="flex flex-col gap-5">
            {/* Progress Overlay Bar when processing */}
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
                  className="block max-h-[62vh] w-full object-contain bg-[#0c0d0f]"
                />
                <span className="absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-[#e5e7eb]">
                  Original · {photo.width} × {photo.height}
                </span>
              </div>
            )}

            {/* Optional Style Selector (Only 3 choices — zero sliders) */}
            <div className="mx-auto w-full max-w-3xl">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                  Style (Optional)
                </span>
                {result && (
                  <span
                    id="detected-scene-badge"
                    className="rounded-full border border-[#f59e0b]/40 bg-[#f59e0b]/15 px-3 py-0.5 text-xs font-semibold text-[#fbbf24]"
                  >
                    Detected: {result.analysis.sceneLabel}
                  </span>
                )}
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
                      className={`rounded-xl border px-3 py-3 text-left transition-all disabled:opacity-50 ${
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

            {/* Big Primary Action Buttons */}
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
                  className="flex flex-1 items-center justify-center gap-2.5 rounded-2xl bg-[#f59e0b] px-6 py-4 text-base font-bold text-[#111317] shadow-lg shadow-[#f59e0b]/20 transition-all hover:bg-[#fbbf24] active:scale-[0.99]"
                >
                  <Download className="h-5 w-5" />
                  <span>Download Edited Photo</span>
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

            {/* Transparent Summary of What Pro Rules Were Applied */}
            {result && (
              <div className="mx-auto w-full max-w-3xl rounded-2xl border border-[#22262e] bg-[#14171d] p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#9ca3af]">
                    Automatic Pro Workflow Applied ({result.processingMs} ms)
                  </span>
                  <span className="text-xs text-[#6b7280]">
                    Original untouched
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
        Pro Photo Editor · Real client-side DSP image processing · No uploads, no
        watermarks, no ads
      </footer>
    </div>
  );
}
