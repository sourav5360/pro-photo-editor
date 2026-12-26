# Pro Photo Editor

**One-tap, fully automatic professional photo editor — zero sliders, zero uploads, zero watermarks.**

Upload any photo (JPG, PNG, WebP, or iPhone HEIC). **Pro Photo Editor** automatically analyzes the photo's scene type, exposure, white balance, and noise level, then applies real digital signal processing (DSP) rules modeled on verified professional photography workflows — all directly inside your browser.

---

## Why React + Vite + TypeScript + Tailwind CSS?

- **Zero backend required**: Pure static bundle (`dist/`) deploys in seconds on Cloudflare Pages, Netlify, Render, or GitHub Pages for free.
- **Fast on mobile**: Lightweight initial bundle; HEIC decoding (`heic2any`) and EXIF parsing (`exifr`) are lazy-loaded only when needed.
- **100% private**: Your photos never leave your device. There are no servers, no cloud APIs, no tracking, no login, and no watermarks.

---

## Professional Photography Research & Sources

Before writing code, the editing rules in `src/engine/proRules.ts` and `src/engine/imageProcessor.ts` were synthesized from public professional photography documentation (summarized in our own words; no copyrighted text, presets, or LUTs were copied):

1. **Tonal Order & Baseline Workflow**
   - *Source*: Adobe Help Center — [Tone Control Adjustment Procedure (Lightroom Classic)](https://helpx.adobe.com/lightroom-classic/desktop/help/tone-control-adjustment.html) and [Essentials to enhance your photos](https://helpx.adobe.com/ph_fil/lightroom-cc/how-to/tools-overview.html)
   - *Applied Rule*: Correct white balance first, then set midtone exposure, recover highlights and lift shadows to restore dynamic range, anchor white/black clipping points, apply midtone contrast, and finish with local detail/sharpening.
2. **Portrait & Skin-Tone Protection**
   - *Source*: Adobe Help Center — [Essentials to enhance your photos](https://helpx.adobe.com/ph_fil/lightroom-cc/how-to/tools-overview.html) and Shotkit — [How to Edit Portraits in Lightroom](https://shotkit.com/edit-portraits-lightroom/)
   - *Applied Rule*: Prefer Vibrance over raw Saturation, damp red/orange oversaturation on skin-like hues, soften highlights while lifting facial shadows, keep global Clarity restrained so skin stays flattering, and add a subtle center subject lift + gentle vignette.
3. **Landscape & Atmospheric Haze**
   - *Source*: Adobe Help Center — [Enhance texture and details (Texture, Clarity, Dehaze)](https://helpx.adobe.com/ph_fil/lightroom-cc/how-to/enhance-texture-details.html)
   - *Applied Rule*: Apply dark-channel Dehaze for misty/flat skies, elevate midtone Clarity for foliage and rock texture, pull down sky highlights, deepen blacks, and auto-level tilted horizons when detected.
4. **Night & Low-Light Photography**
   - *Source*: Sky Replacement Pack — [How to Edit Long Exposure Night Pictures](https://www.skyreplacementpack.com/blog/editing-long-exposure-night-photos/) and Adobe Photoshop — [Reduce image noise](https://helpx.adobe.com/photoshop/desktop/effects-filters/artistic-stylize-filters/reduce-image-noise-and-jpeg-artifacts.html)
   - *Applied Rule*: Always apply edge-preserving noise reduction **before** sharpening so high-ISO grain is not amplified; pull down bright streetlamp/neon highlights; recover shadows gradually without destroying authentic nighttime blacks.
5. **Street, Food, Product & Wedding Color Balance**
   - *Sources*: LutraShift — [Street Photography Editing Tips](https://www.lutrashift.app/blog/street-photography-editing-tips), FoodShot — [Food Color Grading Guide](https://foodshot.ai/blog/food-color-grading), Monika Normand Creative — [How to Edit Timeless and Colorful Wedding Photos](https://monikanormandphoto.com/how-to-edit-timeless-and-colorful-wedding-photos/)
   - *Applied Rules*: Punchy contrast + clarity for street; natural-warm white balance + subtle red/orange richness for food; clean neutral whites + sharp texture with no vignette for product; airy lifted shadows + highlight preservation for bright wedding/event scenes.
6. **Composition & Horizon Straightening**
   - *Sources*: Adobe — [How to take professional-looking photos with your phone](https://www.adobe.com/express/learn/blog/professional-photos-phone) and PetaPixel — [Rule of Thirds in Photography](https://petapixel.com/rule-of-thirds/)
   - *Applied Rule*: Detect dominant near-horizontal horizon lines (0.8°–4.2° tilt) and auto-level with corner-free zoom trim.

---

## Honest Transparency: Real Processing vs. Approximation

| Capability | What Is Real Processing | What Is Approximation / Limitation |
|---|---|---|
| **White Balance, Exposure, Tone, Contrast, Dehaze, Vibrance, Split-Toning, B&W** | 100% real pixel-level DSP math (Shades-of-Gray illuminant estimation, 0.5%/99.5% histogram percentiles, tonal zone masks, filmic S-curve, dark-channel dehaze). | Fully automatic targets are tuned for natural-looking results; extreme artistically stylized exposures may differ from a human's creative intent. |
| **Noise Reduction & Sharpening** | Real 3×3 edge-preserving bilateral filter applied **before** separable luminance Unsharp Mask and midtone Clarity. | Faster and lighter than heavy neural raw denoisers, so extreme ISO 12800+ grain is smoothed gently rather than reconstructed. |
| **Auto Scene Detection** | Real deterministic pixel telemetry (YCbCr skin locus, sky/foliage ratios, luminance percentiles, border uniformity, Sobel edge density). | Heuristic classification — not a deep neural object detector. Unusual lighting (e.g., orange-lit indoor room) can occasionally misclassify between similar genres. |
| **Auto-Straighten** | Real Sobel gradient orientation histogram around horizontal edges. | Applied conservatively (only when a strong horizon between 0.8°–4.2° is detected) so intentional diagonal angles aren't accidentally rotated. |
| **Background Enhancement** | Subtle radial subject center-lift + optical vignette for portraits/food/street. | No heavy background replacement or synthetic portrait bokeh cutout (keeps mobile processing instant and artifact-free). |

---

## Local Development & Tests

```bash
npm install
npm test
npm run dev
```

Build production bundle:
```bash
npm run build
```
Output folder: `dist/`

---

## Deploy Anywhere (Free Static Hosting)

- **Cloudflare Pages**: Build command `npm run build` · Build output directory `dist`
- **Netlify**: Build command `npm run build` · Publish directory `dist`
- **Render (Static Site)**: Build command `npm install && npm run build` · Publish directory `dist`
- **GitHub Pages**: Included `.github/workflows/deploy-pages.yml` automatically builds with `VITE_BASE_PATH=/pro-photo-editor/` and deploys `dist/` on every push to `main`.
