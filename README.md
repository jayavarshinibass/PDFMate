# PDFMate 📄

**PDFMate** oru offline PDF toolkit app. Merge, split, organize, sign, images-ah PDF aakkradhu, compress ellame phone-kulla nadakkum. Server illa, upload illa.

Built with **React 19 + TypeScript + Vite**, PDF processing **pdf-lib** & **pdf.js** vechu, Android app **Capacitor** vechu.

## ✨ Features

| Tool | Enna pannum |
|---|---|
| Merge PDF | Pala PDF-ah unga order-la onna serkkum |
| Split PDF | Page ranges (`1-3, 5`) illa ovvoru page-um thani file-ah pirikkum |
| Organize | Pages rotate, delete, reorder pannalam (thumbnails-oda) |
| Edit & Sign | PDF-la irukka text-ah edit pannalam (English & தமிழ்), pudhu text ezhudhalam, finger-la signature pottu place pannalam, drag/resize pannalam |
| Mask Aadhaar | Aadhaar/VID number-ah automatic-ah kandupidichu first 8 digits-ah hide pannum (UIDAI masked Aadhaar maadhiri `XXXX XXXX 1234`). Digits file-la irundhe remove aagum (just cover illa), save aana file-ah thirumba check pannum. e-Aadhaar password support, PAN/mobile optional. Scan/photo copy-la-um offline OCR moolama number-ah kandupidikkum; theva-na "Draw box" |
| Scan to Text | **Offline Tamil + English OCR**. Scanned PDF illa photos-la irukka text-ah padichu copy / .txt save pannalam, illa "searchable PDF" (paakka adhe maadhiri, aana search, select, copy ellam work aagum; Tamil copy order-um correct). Internet theva illa, ella processing-um phone-kulla |
| Tamil Font Fix | Pazhaya Bamini / TSCII font-la irukka PDF text (copy panna `jkpo;` maadhiri gibberish varum) -ah proper Unicode Tamil-ah maathum. Text copy / .txt save, illa "Unicode PDF" (pazhaya text remove panni, adhe idathula Unicode Tamil, copy & search work aagum). Paste text mode-um irukku |
| Images → PDF | Camera/gallery photos-ah PDF aakkum (A4 illa fit-to-image) |
| Convert PDF → | **PDF to Word** (editable paragraphs, headings, bullet list; scanned pages Tamil + English OCR moolama), **PDF to Excel** (columns kandupidichu, `1,25,000.50` maadhiri numbers real number-ah, `00123` roll no text-ah), **PDF to PowerPoint** (ovvoru page-um picture slide), **PDF to JPG/PNG** (pala pages-na .zip), **PDF to Text** (Unicode .txt) |
| PDF to AutoCAD | Drawing PDF-la irukka lines, curves, circles, text-ah real AutoCAD objects-ah (LINE, LWPOLYLINE, CIRCLE, TEXT) maathum. Dropdown-la **AutoCAD 2000 to 2027** varaikkum endha version-um select pannalam (AC1015 / AC1018 / AC1021 / AC1024 / AC1027 / AC1032 format). Units (mm / inch / pt) + drawing scale (1:50, 1:100…). Output `.dxf`, AutoCAD-la direct-ah open aagum, angeye `.dwg`-ah save pannalam. Scan panna drawing (picture) -la lines illa, adhu convert aagaadhu |
| Convert → PDF | **Word (.docx) to PDF**, **Excel (.xlsx / .csv) to PDF**, **PowerPoint (.pptx) to PDF**, **Text (.txt) to PDF**. Tamil, headings, lists, tables, pictures, number formats (`#,##,##0.00`, %, dates) ellam varum. Ellame offline, phone-kulla |
| Scan to PDF | Camera-la paper-ah photo edunga: page edges-ah automatic-ah kandupidichu (dots drag panni maathalam) straight aakki, shadow-ah remove panni white paper maadhiri clean pannum. Clean / Grey / Black & white / Photo looks, pala pages onna PDF |
| Exam Photo & Sign | Photo/signature-ah crop box-la face-ku mela vechu exact size-ku (cm illa px, 100/200/300 DPI) + KB range-ku (e.g. 20–50 KB) JPG aakkum. Venumna keela name (Tamil-um) + date strip podum. Ovvoru exam-um rules vera, so notification check pannunga |
| ID Card Copy | Aadhaar / PAN / voter ID / licence front & back-ah photo (illa e-Aadhaar PDF, password-oda) -la irundhu real card size-la (85.6 × 54 mm) oru A4 page-la vekkum. 1/2/4 copies, cut lines, grey Xerox look |
| Fill PDF Form | Fillable application form boxes-la type pannalam, checkbox tick, dropdown, radio. Page preview-la box-ah tap panna andha field-ku pogum. Tamil answers Tamil font-la page-la print aagum. "Lock the answers" option |
| Unlock PDF | Password theriyum-na adha remove pannum (RC4 40/128, AES-128, AES-256 ellam). Print/copy restriction mattum irukka file-ah password illama unlock pannum. Password guess / break pannaadhu |
| Protect PDF | PDF-ku AES-256 password podum (ella PDF readers-la-um open aagum). Venumna print/copy/edit block. ⚠️ Password marandhaa yaarum open panna mudiyaadhu |
| Watermark | "Only for KYC", "COPY", நகல் maadhiri text-ah ella pages-la-um podum: naduvula onnu illa page muzhukka, colour, size, see-through, angle |
| Page Numbers | "Page 3 of 12" maadhiri 4 styles, 6 positions, starting number, cover page-ku number illama |
| Remove Hidden Details | PDF-kulla hidden-ah irukka author name, software, dates, XMP, attached files, scripts kaatti remove pannum (venumna comments-um). Pages maaraadhu |
| Open with PDFMate | Android-la Files / WhatsApp / Gmail-la irundhu PDF-ah "Open with" illa photos/PDFs-ah "Share" panna PDFMate open aagi "What do you want to do?" kekkum. Computer-la home screen-la file drop pannalum adhe maadhiri |
| Compress | **Exam portal ready**: PDF-ah exact size-ku keela kondu varum (e.g. *under 200 KB*), photo/signature-ah JPG-ah KB range + pixel size-la (e.g. 20–50 KB, 350×450 px) maathum. Quality levels-um irukku |

> Tamil text-ku **Noto Sans Tamil** font app-kulla bundle aagirukku (`src/assets/fonts/`, SIL Open Font License, `OFL.txt` paarunga).
>
> Office files-ah unzip/zip panna [fflate](https://github.com/101arrowz/fflate) (MIT) mattum use pannrom; Word/Excel/PowerPoint read & write code ellam PDFMate-oda sondha code (`src/lib/docx.ts`, `sheet.ts`, `pptx.ts`, `officeWrite.ts`, `flow.ts`). Real Microsoft Word/Excel/PowerPoint-la create panna test files-oda (`tests/fixtures/`) check pannirukkom, generate panna .docx/.xlsx/.pptx Office-la repair prompt illama open aagudhu.
>
> OCR-ku [tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) + Tamil/English `best_int` models (`@tesseract.js-data/*`, Google tessdata, Apache-2.0). Build-la `vite.config.ts` indha files-ah `ocr/` folder-ku copy pannum (~12 MB), CDN-la irundhu edhuvum download aagaadhu.

## 🗂 Project structure

```
src/
  lib/pdf.ts        ← core PDF logic (pure functions, unit tested)
  lib/render.ts     ← pdf.js rendering, compress, image prep
  lib/files.ts      ← file read + save (browser download / Android share sheet)
  lib/ocr.ts        ← offline OCR engine (Tesseract web worker), searchable PDF
  lib/ocrLayer.ts   ← OCR results, invisible text layer, numbers in scans (pure, unit tested)
  lib/convert.ts    ← Convert PDF tools (browser side, lazy-loaded)
  lib/cad.ts        ← PDF to AutoCAD: vector paths + text → DXF, every version 2000–today (pure, unit tested)
  lib/docx.ts, sheet.ts, pptx.ts ← Word / Excel / PowerPoint readers (pure, unit tested)
  lib/flow.ts       ← text layout engine: wrap, tables, pages, Tamil shaping
  lib/officeWrite.ts← .docx / .xlsx / .pptx writers
  lib/fromPdf.ts    ← PDF text → paragraphs / table rows
  lib/cipher.ts, pdfCrypt.ts ← PDF passwords: MD5/RC4 + WebCrypto AES/SHA, unlock & protect (unit tested)
  lib/pageTools.ts  ← page numbers, watermark, hidden details, form read/fill (unit tested)
  lib/scan.ts       ← camera scan maths: page edges, straighten, clean-up (pure, unit tested)
  lib/photo.ts      ← scan browser side (decode photo, JPEG out)
  lib/idcard.ts     ← ID card A4 layout, JPEG DPI (unit tested)
  lib/incoming.ts   ← "Open with" / "Share to" files → tool picker
  components/       ← shared UI, SignaturePad
  tools/            ← one screen per tool
  App.tsx           ← home screen + navigation + Android back button
tests/pdf.test.ts   ← unit tests (Node built-in test runner)
android/            ← native Android project (Capacitor generated)
capacitor.config.ts
```

## 🚀 Run panna (local)

Requirements: **Node.js 20+** (https://nodejs.org)

```bash
npm install
npm run dev        # http://localhost:5173 la browser-la open aagum
npm test           # unit tests
npm run build      # production build -> dist/
```

Phone-la test panna: `npm run dev -- --host` run pannunga, same Wi-Fi-la phone browser-la kaattra IP address-ah open pannunga.

## 📱 Android app build panna

1. **Android Studio** install pannunga (https://developer.android.com/studio). Adhulaye Android SDK & JDK varum.
2. `capacitor.config.ts`-la `appId`-ah unga unique id-ah maathunga, e.g. `com.yourname.pdfmate`
   (Play Store-la publish aana apram maatha mudiyadhu!). Apram `android/` folder-ah delete panni `npx cap add android` thirumba run pannunga.
3. Build & sync:
   ```bash
   npm run build
   npx cap sync android
   npx cap open android     # Android Studio open aagum
   ```
4. Android Studio-la phone connect panni (USB debugging ON) ▶ Run click pannunga.
5. App icon: `npm i -D @capacitor/assets`, apram `assets/icon.png` (1024×1024) vechu `npx capacitor-assets generate --android` run pannunga.

Code maathuna ovvoru thadavaiyum: `npm run build && npx cap sync android`.

## 🏪 Play Store-la launch panna

1. **Play Console account**: https://play.google.com/console, one-time $25 fee, ID verification.
2. **Release build (AAB)**: Android Studio → *Build → Generate Signed App Bundle / APK* → **Android App Bundle** → puthu keystore create pannunga.
   ⚠️ Keystore file-um password-um safe-ah backup pannunga. Tholanjaa app-ah update panna mudiyadhu.
3. **Store listing**: app name, short description (80 chars), full description, 512×512 icon, 1024×500 feature graphic, minimum 2 phone screenshots.
4. **Privacy policy URL**: "No data collected, all files processed on device"-nu oru simple page ezhudhi GitHub Pages-la host pannunga.
5. **Data safety form**: "No data collected / shared"-nu select pannunga (indha app-la unmaiyaave adhuthaan).
6. **Content rating** questionnaire fill pannunga, target audience select pannunga.
7. **Closed testing**: puthu personal account-na, minimum **12 testers 14 days continuous-ah** opt-in panniyirukkanum. Adhukku apramthaan production access apply panna mudiyum. 15–20 friends-ah add pannunga.
8. **Production**-ku apply → review (konja naal aagum) → **Live!** 🎉

## 🌐 Web version (free hosting)

`npm run build` panni `dist/` folder-ah **Vercel** / **Netlify** / **GitHub Pages**-la upload pannunga. Resume-la live link podalam.

## ⚠️ Current limitations (next version ideas)

- Text-la English & Tamil mattum (Hindi, Telugu maadhiri vera scripts-ku andha font-um bundle pannanum)
- Text edit pannumbodhu original font illa, nearest standard font (Helvetica/Times/Courier, Tamil-ku Noto Sans Tamil) use aagum. Pazhaya text background colour-la cover aagum, aana file-kulla irukkum (copy/search-la varalaam), so sensitive info remove panna idhai use pannadheenga
- Edit panna Tamil-la கொ maadhiri split vowel letters copy pannumbodhu `ெகா`-nu varum (PDF format limitation; paakka correct-ah irukkum)
- Scanned PDF-la text edit panna mudiyadhu (adhu image). "Scan to Text" moolama text-ah edukkalam
- OCR: clear, straight photo-la nalla padikkum (test-la 95%); blurry / dark / romba tilt aana photo-la thappu varalaam. Upside-down / sideways pages-ah auto-rotate pannaadhu. Handwriting padikkaadhu. Password-protected PDF-ku OCR illa. Phone-la page-ku sila seconds aagum
- Tamil Font Fix: ippo Bamini & TSCII mattum (Vanavil/Avvaiyar, Shree-Lipi maadhiri matha pazhaya fonts innum illa). Unicode PDF-la copy order correct-ah varradhu ActualText support panra readers-la (Acrobat, MuPDF); pdf.js maadhiri readers-la `ெசன்ைன` order-la varalaam
- Compress pages-ah image-ah save pannum, adhanaala compressed file-la text select panna mudiyadhu
- Password podra PDF-ah matha tools-la open panna "Unlock PDF" use panna sollum (print/copy restriction mattum irukka files automatic-ah work aagum). Certificate (public-key) lock panna PDFs unlock aagaadhu
- Protect PDF AES-256 (PDF 2.0) use pannum: romba pazhaya readers (Acrobat 8-ku munnaadi) open panna mudiyaadhu. "Block printing/copying" ellaa apps-um follow pannaadhu
- Scan to PDF: dark table-la paper vechu, 4 corners-um photo-la irukkanum; illana dots-ah kai-la maathanum. Black & white file small-ah irukkum-nu sollamudiyaadhu (JPEG)
- Fill PDF Form: fillable boxes illadha printed forms-ku "Edit & Sign" use pannunga. XFA (Adobe LiveCycle) forms-la sila Adobe Reader-la mattum answers kaattum
- Open with / Share to: Android native code (`MainActivity.java`, `IncomingFilesPlugin.java`) ezhudhi irukkom aana indha computer-la Android SDK illadhadhaala innum build / phone-la test pannala
- Convert: PDF to Word-la pictures & exact page design copy aagaadhu (text, headings, lists mattum); tables tab-separated lines-ah varum. PDF to PowerPoint slides pictures (text edit panna mudiyaadhu). Word/Excel/PowerPoint → PDF: headers/footers, footnotes, charts, SmartArt, video varaadhu; layout Office maadhiri close-ah irukkum, exact-ah illa (Office fonts phone-la illa, Arial/Helvetica maadhiri font use aagum). Pazhaya .doc/.xls/.ppt support illa (.docx-ah save panni kudunga). Android phone-la innum test pannala
- Mask Aadhaar: scan/photo-la OCR kandupidikkaadha number-ah "Draw box" use panni cover pannunga. QR code & photo-va maathaadhu

## 🛣 Roadmap (portfolio-ku add pannalam)

- [ ] Tamil/Unicode text support
- [x] PDF → images export
- [x] Convert to / from Word, Excel, PowerPoint
- [x] Password protect / unlock
- [ ] Recent files history (Capacitor Preferences)
- [x] Dark mode
- [ ] Drag-and-drop reorder
- [x] Watermark & page numbers
- [x] Share-intent: WhatsApp-la irundhu "Open with PDFMate" (phone-la test pannanum)
- [x] Camera scan, ID card copy, exam photo, form fill, hidden details remove

## License

MIT
