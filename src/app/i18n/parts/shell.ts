/** Onboarding, home dashboard, privacy lock (slice S10). Wording from docs/parity/S10-shell.md §5. */
const ar = {
  'home.dashboard.subtitle':
    'بطاقات وصور شخصية وجوازات ومستندات بقياساتها الفعلية. مشاريعك تُحفظ تلقائياً لتكملها بأي وقت.',
  'home.printerStatus': 'حالة الطابعة',
  'home.printer.none': 'لم تُضف طابعة بعد',
  'home.cal.none': 'لم تُسجَّل معايرة مقيسة بعد',
  'home.cal.stale': 'المعايرة أقدم من 30 يوماً — يُنصح بإعادتها',
  'home.cal.last': 'آخر معايرة {relative}',
  'home.resume': 'متابعة',
  'home.resume.updated': 'آخر تحديث {relative}',
  'home.resume.empty.title': 'لا مشاريع بعد',
  'home.resume.empty.body':
    'ابدأ مشروعك الأول باختيار نمط بطاقة من الأسفل، وستجد آخر مشروع هنا دائماً.',
  'onb.stepCounter': 'خطوة {n} من {total}',
  'onb.welcome.title': 'مرحباً بك في طباعتي',
  'onb.welcome.subtitle':
    'منصة طباعة البطاقات الرسمية بدقة مختبرية: قياسات مقفلة، ووجه وظهر متطابقان رقمياً ضمن 0.001 مم.',
  'onb.printer.title': 'اختر طابعتك',
  'onb.printer.subtitle':
    'اختر ماركة وطابعتك لتُضبط الهوامش والمحاذاة مسبقاً. يمكنك تغييرها لاحقاً من الإعدادات.',
  'onb.calibrate.title': 'اطبع ورقة اختبار',
  'onb.calibrate.subtitle':
    'ورقة الاختبار تقيس سحب الورق لدوبلكس طابعتك فعلياً، فتصلح أي انزياح بين الوجه والظهر من أول طباعة.',
  'onb.benefit1': 'القياسات الرسمية مقفلة بالميكرومتر ولا تُصغّر أبداً',
  'onb.benefit2': 'كل ظهر مشتق من وجهه بانحراف رقمي أقل من 0.001 مم',
  'onb.benefit3': 'معايرة فعلية لطابعتك تصحح انزياح الدوبلكس',
  'onb.nickname': 'اسم مألوف للطابعة (اختياري)',
  'onb.printSheet': 'طباعة ورقة الاختبار',
  'onb.printSheet.hint': 'يفتح ورقة معايرة دوبلكس جاهزة للطباعة',
  'onb.back': 'رجوع',
  'onb.next': 'التالي',
  'onb.done': 'تم — ابدأ الاستخدام',
  'onb.err.sheet': 'تعذر إنشاء ورقة المعايرة. يمكنك المتابعة ومعايرة الطابعة لاحقاً من الإعدادات.',
  'onb.err.save': 'تعذّر حفظ اختيارك. أعد المحاولة.',
  'settings.appDescription': 'تطبيق مخصص لترتيب وطباعة البطاقات بشكل دقيق',
  'privacy.title': 'الخصوصية',
  'privacy.lockToggle': 'قفل التطبيق برمز الجهاز أو البصمة',
  'privacy.hideToggle': 'إخفاء المحتوى عند تبديل التطبيقات',
  'privacy.note':
    'الصور والمشاريع محفوظة محلياً. الإخفاء يحجب واجهة التطبيق عند مغادرته، ولا يمنع التقاط الشاشة أو مشاركة ملفات التصدير.',
  'privacy.scope': 'القفل يحجب واجهة التطبيق فقط؛ البيانات المحفوظة في المتصفح غير مشفّرة.',
  'privacy.unlock': 'فتح برمز الجهاز أو البصمة',
  'privacy.authFailed': 'لم يكتمل التحقق. لم يتغير شيء.',
  'privacy.pin.use': 'استخدم رمزاً من 6 أرقام',
  'privacy.pin.setTitle': 'اختر رمز قفل من 6 أرقام',
  'privacy.pin.label': 'رمز القفل (6 أرقام)',
  'privacy.pin.confirm': 'أعد إدخال الرمز',
  'privacy.pin.mismatch': 'الرمزان غير متطابقين أو ليسا 6 أرقام.',
  'privacy.pin.save': 'حفظ الرمز وتفعيل القفل',
  'privacy.pin.enterTitle': 'أدخل رمز القفل',
  'privacy.pin.wrong': 'رمز غير صحيح.',
  'privacy.pin.unlock': 'فتح',
  'privacy.pin.confirmOff': 'تأكيد',
};

const en: Record<keyof typeof ar, string> = {
  'home.dashboard.subtitle':
    'Cards, portraits, passports and documents at their actual print size. Projects save automatically so you can continue anytime.',
  'home.printerStatus': 'Printer status',
  'home.printer.none': 'No printer added yet',
  'home.cal.none': 'No measured calibration yet',
  'home.cal.stale': 'Calibration older than 30 days — recalibrate',
  'home.cal.last': 'Last calibrated {relative}',
  'home.resume': 'Resume',
  'home.resume.updated': 'Updated {relative}',
  'home.resume.empty.title': 'No projects yet',
  'home.resume.empty.body':
    'Start your first project with a card style below; your latest project will always appear here.',
  'onb.stepCounter': 'Step {n} of {total}',
  'onb.welcome.title': 'Welcome to Tibaeati',
  'onb.welcome.subtitle':
    'Official card printing with laboratory-grade precision: locked dimensions and digitally aligned front/back within 0.001 mm.',
  'onb.printer.title': 'Choose your printer',
  'onb.printer.subtitle':
    'Pick your brand and model so margins and alignment are pre-tuned. You can change it later in Settings.',
  'onb.calibrate.title': 'Print a test sheet',
  'onb.calibrate.subtitle':
    "The test sheet measures your printer's actual duplex feed drift, correcting any front/back offset from the very first print.",
  'onb.benefit1': 'Official dimensions stay micrometre-locked and are never scaled',
  'onb.benefit2': 'Every back is derived from its front within 0.001 mm digital drift',
  'onb.benefit3': 'Real printer calibration corrects duplex feed drift',
  'onb.nickname': 'A familiar printer name (optional)',
  'onb.printSheet': 'Print the test sheet',
  'onb.printSheet.hint': 'Opens a ready-to-print duplex calibration sheet',
  'onb.back': 'Back',
  'onb.next': 'Next',
  'onb.done': 'Done — Start',
  'onb.err.sheet':
    'Could not build the calibration sheet. You can continue and calibrate later from Settings.',
  'onb.err.save': "Couldn't save your choice. Try again.",
  'settings.appDescription': 'An app designed for accurate card arrangement and printing.',
  'privacy.title': 'Privacy',
  'privacy.lockToggle': 'Lock with device passcode or biometrics',
  'privacy.hideToggle': 'Hide content when switching apps',
  'privacy.note':
    'Images and projects are stored locally. The switcher cover hides the interface when leaving; it does not block screenshots or sharing exported files.',
  'privacy.scope':
    'The lock hides the app interface only; data stored in the browser is not encrypted.',
  'privacy.unlock': 'Unlock with device authentication',
  'privacy.authFailed': "Verification didn't complete. Nothing changed.",
  'privacy.pin.use': 'Use a 6-digit PIN',
  'privacy.pin.setTitle': 'Choose a 6-digit lock PIN',
  'privacy.pin.label': 'Lock PIN (6 digits)',
  'privacy.pin.confirm': 'Re-enter the PIN',
  'privacy.pin.mismatch': "The PINs don't match or aren't 6 digits.",
  'privacy.pin.save': 'Save PIN and lock',
  'privacy.pin.enterTitle': 'Enter the lock PIN',
  'privacy.pin.wrong': 'Wrong PIN.',
  'privacy.pin.unlock': 'Unlock',
  'privacy.pin.confirmOff': 'Confirm',
};

export { ar, en };
