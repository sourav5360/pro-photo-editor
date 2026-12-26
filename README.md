# Pro Photo Editor — Automatic Pro Photo Fixer

**One-tap, fully automatic photo fixer — zero manual sliders, 100% private in-browser pixel diagnosis & DSP fixing, zero watermarks or ads.**

Upload any photo (JPG, PNG, WebP, or iPhone HEIC). **Pro Photo Editor** analyzes the actual pixels on your device, displays a plain-English **Diagnostic Report Card** (for example: *"Problems found: too dark, yellow colour cast, noisy — fixed ✓"*, or *"Already looks professional"* when no major problems exist), and applies only the measured professional fixes your photo needs.

---

## Why React + Vite + TypeScript + Tailwind CSS?

- **Zero backend / zero uploads**: Pure static bundle (`dist/`) deploys free on GitHub Pages, Cloudflare Pages, Netlify, or Render.
- **Fast on mobile**: Main bundle is ~84 KB gzipped; `heic2any` and `exifr` are lazy-loaded only when needed.
- **100% private**: Photos never leave your device. No login, no tracking, no watermarks.

---

## Professional Photography Research & Sources

Every diagnostic threshold and automatic fix in `src/engine/sceneDetector.ts`, `src/engine/proRules.ts`, and `src/engine/imageProcessor.ts` was designed from verified public photography documentation (summarized in our own words; no copyrighted text, presets, or LUTs were copied):

1. **Correct First, Then Grade & Tone Order**
   - *Sources*:
     - Adobe Help Center — [Tone Control Adjustment Procedure (Lightroom Classic)](https://helpx.adobe.com/lightroom-classic/desktop/help/tone-control-adjustment.html)
     - FrameOS — [Color Grading Explained: Correct First, Then Grade](https://frameos.studio/blog/color-grading)
     - DaVinci Resolve Scopes Guide — [How to Read Every Scope](https://davinciresolveclub.com/davinci-resolve-scopes-explained/)
   - *Applied Rule*: Diagnose measurable objective problems first (exposure clipping, white balance cast, noise, haze, tilt). Apply creative style (Natural / Cinematic / Black & White) only afterward. If a photo is already balanced on the scopes, leave it virtually untouched.
2. **Skin-Tone Science & Portrait Workflows**
   - *Sources*:
     - Adobe Help Center — [Analyze colors and skin tones using Vectorscope](https://helpx.adobe.com/lightroom-classic/desktop/process-and-develop-photos/analyze-color-tones-using-vectorscope.html)
     - Frame.io — [5 Tips for Getting Perfect Skin Tones](https://blog.frame.io/2020/10/05/skin-tones-in-davinci-resolve/)
     - Shotkit — [How to Edit Portraits in Lightroom](https://shotkit.com/edit-portraits-lightroom/)
   - *Applied Rule*: Use skin-safe Vibrance rather than raw Saturation, guard red/orange hues near the human skin-tone locus from oversaturating, lift facial shadows softly while protecting highlights, and correct localized red-eye reflections without altering lips or clothing.
3. **Noise Reduction & Halo-Free Edge-Masked Sharpening**
   - *Sources*:
     - Adobe Help Center — [Lightroom Detail Panel (Sharpening, Radius, Masking, Luminance & Chroma Noise)](https://helpx.adobe.com/lightroom/desktop/edit-photos/edit-photos.html)
     - Sky Replacement Pack — [How to Edit Long Exposure Night Pictures](https://www.skyreplacementpack.com/blog/editing-long-exposure-night-photos/)
   - *Applied Rule*: Always run edge-preserving luminance + chroma denoising **before** sharpening on noisy night/high-ISO photos. Restrict sharpening via an edge mask so smooth skies and skin do not get halos or amplified grain. When severe blur is detected, avoid aggressive sharpening and state the limit honestly.
4. **Landscape Haze, Sky Recovery & Composition**
   - *Sources*:
     - Adobe Help Center — [Enhance texture and details (Clarity & Dehaze)](https://helpx.adobe.com/ph_fil/lightroom-cc/how-to/enhance-texture-details.html)
     - PetaPixel — [Rule of Thirds & Level Horizons](https://petapixel.com/rule-of-thirds/)
   - *Applied Rule*: Apply dark-channel Dehaze and graduated top-sky highlight recovery for washed-out hazy skies, enrich dull greens naturally, and auto-level tilted horizons using Sobel edge orientation with corner-free trim.
5. **Street, Food, Product & Wedding Balance**
   - *Sources*: LutraShift ([Street Photography Editing](https://www.lutrashift.app/blog/street-photography-editing-tips)), FoodShot ([Food Color Grading](https://foodshot.ai/blog/food-color-grading)), Monika Normand Creative ([Wedding Photo Editing](https://monikanormandphoto.com/how-to-edit-timeless-and-colorful-wedding-photos/)).

---

## Built-In Test Samples (6 Problem Types)

The landing page includes 6 real test photos so anyone can verify automatic diagnosis and before/after fixes in one tap:
1. **Too Dark** (`public/samples/dark.jpg`) — underexposed bookstore interior
2. **Yellow Cast** (`public/samples/yellow-cast.jpg`) — tungsten indoor dinner table
3. **Noisy Night** (`public/samples/night.jpg`) — grainy wet night street with bright lamps
4. **Hazy Landscape** (`public/samples/landscape.jpg`) — washed sky & atmospheric coastal haze
5. **Tilted Horizon** (`public/samples/tilted.jpg`) — visibly crooked ~3.2° ocean horizon
6. **Flat Portrait** (`public/samples/portrait.jpg`) — overcast flat portrait tones

---

## Honest Transparency: Real Processing vs. Limits

| Feature | Real Browser Processing | Honest Limits |
|---|---|---|
| **Exposure, Clipping & Safety Check** | Real histogram percentiles, tonal zone masks, and an internal before/after safety check that dials back highlights if clipping worsens. | Pure white (`255`) clipped pixels in a JPEG have lost original sensor texture and cannot be fully invented. |
| **White Balance & Skin Protection** | Shades-of-Gray illuminant estimation + YCbCr skin-tone saturation guard. | Strong mixed lighting (e.g., neon + tungsten) is balanced conservatively to avoid unnatural colour shifts. |
| **Denoising & Sharpening** | Real 3×3 edge-preserving luminance + chroma bilateral filter before edge-masked halo-free Unsharp Mask. | Severe optical/motion blur cannot be reconstructed in-browser — the app warns you honestly instead of creating halos. |
| **Tilted Horizon** | Real Sobel gradient orientation histogram around near-horizontal edges (`0.8°–4.8°`) with corner-free zoom trim. | Only rotates when a strong horizon peak is detected so intentional diagonal angles stay intact. |
| **Portrait Red-Eye & Background Blur** | Localized red-eye pupil correction + gentle background softening **only** when the browser's native `FaceDetector` API reliably detects a face. | If the browser does not support `FaceDetector`, background blur is skipped rather than guessing a fake mask. |
| **Low Resolution** | Honest warning when the photo is `< 600 px` on the long edge. | Never invents or hallucinates fake pixels. |

---

## Local Development & Tests

```bash
npm install
npm test
npm run dev
```

Build static bundle (`dist/`):
```bash
npm run build
```

---

## Free Static Deployment

- **GitHub Pages**: Automatic via `.github/workflows/deploy-pages.yml` (`https://sourav5360.github.io/pro-photo-editor/`)
- **Cloudflare Pages / Netlify**: Build command `npm run build` · Output directory `dist`
- **Render (Static Site)**: Build command `npm install && npm run build` · Publish directory `dist`
