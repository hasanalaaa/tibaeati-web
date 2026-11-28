/** Personal photos (slice S6). Wording from docs/parity/S6-photos.md §5 (Swift PersonalPhotosView). */
const ar = {
  'photos.title': 'الصور الشخصية',
  'photos.subtitle': 'صورة واحدة، عشر نسخ متطابقة وجاهزة للطباعة.',
  'photos.spec.size': '٣ × ٤ سم',
  'photos.spec.layout': '١٠ صور · صفّان × ٥ · ورقة A4 · إطار أسود رفيع',
  'photos.spec.note':
    'قياس مستخدم في معاملات عراقية، منها اللجان الطبية وعدم المحكومية. تأكد من قياس الجهة المستلمة؛ المتطلبات تختلف حسب المعاملة.',
  'photos.spec.source': 'مصدر القياس: بوابة أور الحكومية',
  'photos.import.title': 'الصورة الأصلية',
  'photos.import.body':
    'اختر صورة فردية واضحة بخلفية بيضاء وإضاءة متوازنة. تُضبط الصورة تلقائياً مع إبقاء الملامح والألوان الأصلية.',
  'photos.import.add': 'إضافة صورة',
  'photos.import.change': 'تغيير الصورة',
  'photos.import.preparing': 'جارٍ تجهيز الصورة…',
  'photos.import.onDevice': 'المعالجة على جهازك',
  'photos.framing.centered': 'تم توسيط الوجه تلقائياً. راجع التأطير قبل الطباعة.',
  'photos.framing.manual': 'تعذّر تحديد وجه واحد بوضوح. اضبط التأطير يدوياً أو اختر صورة فردية أوضح.',
  'photos.crop.title': 'ضبط التأطير',
  'photos.crop.a11y': 'معاينة قص الصورة، حرّكها أو كبّرها',
  'photos.crop.hint': 'حرّك الصورة أو كبّرها. اترك مساحة فوق الرأس وأظهر الكتفين.',
  'photos.crop.zoomA11y': 'تكبير الصورة',
  'photos.crop.reset': 'إعادة الضبط',
  'photos.crop.guides': 'دليل التأطير',
  'photos.nudge.left': 'تحريك لليسار',
  'photos.nudge.right': 'تحريك لليمين',
  'photos.nudge.up': 'تحريك للأعلى',
  'photos.nudge.down': 'تحريك للأسفل',
  'photos.crop.dpi': 'الدقة الفعلية بعد القص: {dpi} DPI',
  'photos.crop.lowDpi': 'الصورة أقل من 300 DPI؛ اختر أصلاً أوضح أو قلّل التكبير لتحسين الطباعة.',
  'photos.projectName': 'اسم المشروع',
  'photos.save.note': 'الصورة والقصّ يُحفظان تلقائياً في المشاريع، وأيضاً عند الخروج.',
  'photos.save.saved': 'محفوظ في المشاريع',
  'photos.preview.title': 'معاينة ورقة الطباعة',
  'photos.preview.a11y': 'عشر صور بصفين أعلى ورقة A4',
  'photos.guide.title': 'للحفاظ على القياس الحقيقي',
  'photos.guide.body':
    'استخدم ورق صور A4، واطبع بالحجم الفعلي 100% من وجه واحد. أوقف ملاءمة الصفحة والطباعة بلا حواف التي قد تكبّر المحتوى. بعد أول طبعة، قِس صورة واحدة: العرض ٣ سم والارتفاع ٤ سم.',
  'common.print': 'طباعة',
  'common.unableToComplete': 'تعذّر إكمال العملية',
  'photos.export.failed': 'تعذر تصدير الصور: {reason}',
} as const;

const en: Record<keyof typeof ar, string> = {
  'photos.title': 'Personal Photos',
  'photos.subtitle': 'One portrait, ten identical photos ready to print.',
  'photos.spec.size': '30 × 40 mm',
  'photos.spec.layout': '10 photos · 2 rows × 5 · A4 · thin black border',
  'photos.spec.note':
    'Used in Iraqi services including medical committees and no-conviction certificates. Check your receiving authority’s size requirements.',
  'photos.spec.source': 'Size reference: Iraq’s Ur portal',
  'photos.import.title': 'Original portrait',
  'photos.import.body':
    'Choose one clear portrait with a white background and even lighting. Automatic framing preserves the original features and colors.',
  'photos.import.add': 'Add portrait',
  'photos.import.change': 'Change portrait',
  'photos.import.preparing': 'Preparing portrait…',
  'photos.import.onDevice': 'Processed on your device',
  'photos.framing.centered': 'Face centered automatically. Review the crop before printing.',
  'photos.framing.manual':
    'Could not identify one clear face. Adjust manually or choose a clearer individual portrait.',
  'photos.crop.title': 'Adjust framing',
  'photos.crop.a11y': 'Portrait crop preview. Drag or zoom to adjust',
  'photos.crop.hint': 'Drag or zoom. Leave room above the head and keep shoulders visible.',
  'photos.crop.zoomA11y': 'Portrait zoom',
  'photos.crop.reset': 'Reset',
  'photos.crop.guides': 'Framing guide',
  'photos.nudge.left': 'Move left',
  'photos.nudge.right': 'Move right',
  'photos.nudge.up': 'Move up',
  'photos.nudge.down': 'Move down',
  'photos.crop.dpi': 'Resolution after cropping: {dpi} DPI',
  'photos.crop.lowDpi':
    'Below 300 DPI. Use a higher resolution source or reduce zoom for a sharper print.',
  'photos.projectName': 'Project name',
  'photos.save.note':
    'Your photo and framing save automatically in Projects, including when you leave.',
  'photos.save.saved': 'Saved in Projects',
  'photos.preview.title': 'Print sheet preview',
  'photos.preview.a11y': 'Ten portraits in two rows at the top of A4',
  'photos.guide.title': 'Keep the exact print size',
  'photos.guide.body':
    'Use A4 photo paper, Actual Size / 100%, single-sided. Disable fit-to-page and borderless enlargement. Measure the first print: 30 mm wide and 40 mm high.',
  'common.print': 'Print',
  'common.unableToComplete': 'Unable to complete',
  'photos.export.failed': 'Could not export the photos: {reason}',
};

export { ar, en };
