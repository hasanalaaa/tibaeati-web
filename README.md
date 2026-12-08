# طباعتي (Tibaeati)

**الرابط:** https://tibaeati.pages.dev
(العنوان القديم https://tibaeati.steam-game-vault.workers.dev يبقى شغّالاً مع تنبيه بالانتقال.)

## بالعربية

تطبيق ويب تقدّمي (PWA) لطباعة البطاقات والصور الشخصية والجوازات والمستندات بقياساتها الحقيقية، مع وجه وظهر متطابقين.
يعمل على آيفون وآيباد وماك وويندوز من نفس الكود، وهو نسخة الويب من تطبيق iOS «طباعتي».

**يعمل بالكامل على جهازك:** عند أول فتح تظهر شاشة تثبيت بشريط تقدّم، يُحفظ خلالها التطبيق كاملاً على الجهاز.
بعدها يعمل كل شيء دون إنترنت: المحرر، المعاينة، تصدير PDF وPNG، الطباعة، الدفعات، المعايرة، والنسخ الاحتياطي.
لا يوجد خادم ولا حسابات ولا تحليلات، والصور والمشاريع لا تغادر جهازك. الاستضافة تقدّم الملفات الثابتة فقط عند
التثبيت الأول وعند وجود تحديث.

### التثبيت

- **آيفون وآيباد (Safari):** افتح الرابط وانتظر شاشة التثبيت، ثم زر المشاركة ← «إضافة إلى الشاشة الرئيسية».
- **ماك (Safari 17 أو أحدث):** ملف ← «إضافة إلى Dock».
- **ماك وويندوز (Chrome / Edge):** أيقونة التثبيت في شريط العنوان.

التحديثات تُعرض في الإعدادات ← «تحديث»، ولا تُفرض أثناء العمل.

### الميزات

- بطاقات ID-1 (85.60 × 53.98 مم) و90 × 60 مم أو الاثنان معاً، صور شخصية 3 × 4 سم، دفاتر ID-3 ومستندات (صور وPDF).
- للنسخ الشخصية والتصاميم الخاصة فقط: لا يحوي التطبيق شعارات أو قوالب حكومية.
- محرر بسحب وتكبير وتراجع، تحسين الصور مع درجة جودة، تنبيهات ما قبل الطباعة.
- معاينة دقيقة، تراكب الوجه والظهر، تصدير PDF/PNG، طباعة بنسبة 100%.
- دفعات CSV مع نص متغير ورمز QR.
- طابعات محفوظة، معايرة يدوية، معايرة آلية من صورة الورقة، تحقق من المطابقة بالمسح.
- قفل التطبيق (بصمة/Face ID أو رمز من 6 أرقام) وإخفاء المحتوى عند المغادرة.
- نسخ احتياطي واستعادة بملف واحد.

## English

Offline-first PWA for printing ID-1 and other cards, portraits, ID-3 booklets and documents at exact physical size with
front/back registration. The first visit shows an install screen with real progress while the whole app is
saved on the device; afterwards everything works without internet. No server, account or analytics; data
never leaves the device.

## Development

```
npm ci              # install
npm run dev         # local dev server
npm run check       # format + lint + typecheck + unit tests + build
npm run e2e         # Playwright, Chromium + WebKit (iPhone)
npm run deploy      # build and upload dist/ to Cloudflare (wrangler.jsonc)
```

Docs: `SPEC.md` (product), `ARCHITECTURE.md` (layers and import rules), `DESIGN.md` (visual system),
`PLAN.md` (decisions D1–D20 and slices), `docs/parity/` (behaviour specs per feature),
`docs/contracts.md` (persisted formats), `CHANGELOG.md`.
