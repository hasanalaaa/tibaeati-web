/** Printer scanner (helper + relay). */
const ar = {
  'scanner.section': 'ماسح الطابعة',
  'scanner.intro':
    'امسح الورقة بماسح طابعتك مباشرة من التطبيق. يحتاج برنامجاً مساعداً صغيراً يعمل على كمبيوتر في نفس شبكة الطابعة.',
  'scanner.step1': 'نزّل البرنامج المساعد على الماك:',
  'scanner.download': 'تنزيل البرنامج المساعد',
  'scanner.step2': 'افتح تطبيق Terminal وشغّله (يحتاج Node.js 22 أو أحدث):',
  'scanner.step3': 'سيظهر رمز اقتران من 16 حرفاً. اكتبه هنا:',
  'scanner.code': 'رمز الاقتران',
  'scanner.link': 'ربط الماسح',
  'scanner.invalid': 'الرمز غير صحيح. يتكون من 16 حرفاً ورقماً كما يظهر في البرنامج المساعد.',
  'scanner.online': 'متصل: {name}',
  'scanner.checking': 'جارٍ التحقق…',
  'scanner.recheck': 'تحقق مجدداً',
  'scanner.unlink': 'إلغاء الربط',
  'scanner.privacy':
    'الصورة الممسوحة تمر عبر خادم الترحيل في الذاكرة فقط ولا تُحفظ. هذه الميزة وحدها تحتاج إنترنت.',
  'scanner.scan': 'مسح من الطابعة',
  'scanner.scanning': 'جارٍ المسح…',
  'scanner.error.offline': 'البرنامج المساعد غير متصل. شغّله على الكمبيوتر واترك نافذته مفتوحة.',
  'scanner.error.busy': 'الماسح مشغول بمسح آخر. حاول بعد لحظات.',
  'scanner.error.timeout': 'انتهت مهلة المسح. تأكد من الطابعة وحاول مجدداً.',
  'scanner.error.network': 'تعذر الوصول إلى خدمة المسح. تحقق من اتصال الإنترنت.',
  'scanner.error.scanner': 'تعذر المسح من الطابعة. تأكد أنها تعمل وعلى نفس شبكة الكمبيوتر.',
  'scanner.error.invalidCode': 'رمز الاقتران غير صالح. اربط الماسح من الإعدادات.',
};

const en: Record<keyof typeof ar, string> = {
  'scanner.section': 'Printer scanner',
  'scanner.intro':
    "Scan a sheet with your printer's scanner straight from the app. It needs a small helper running on a computer on the printer's network.",
  'scanner.step1': 'Download the helper on your Mac:',
  'scanner.download': 'Download the helper',
  'scanner.step2': 'Open Terminal and run it (needs Node.js 22 or later):',
  'scanner.step3': 'It shows a 16-character pairing code. Enter it here:',
  'scanner.code': 'Pairing code',
  'scanner.link': 'Link scanner',
  'scanner.invalid': 'That code is not valid. It has 16 letters and digits, as the helper shows.',
  'scanner.online': 'Connected: {name}',
  'scanner.checking': 'Checking…',
  'scanner.recheck': 'Check again',
  'scanner.unlink': 'Unlink',
  'scanner.privacy':
    'Scans pass through the relay in memory only and are never stored. Only this feature needs internet.',
  'scanner.scan': 'Scan from printer',
  'scanner.scanning': 'Scanning…',
  'scanner.error.offline':
    'The helper is not connected. Run it on the computer and keep its window open.',
  'scanner.error.busy': 'The scanner is busy with another scan. Try again in a moment.',
  'scanner.error.timeout': 'The scan timed out. Check the printer and try again.',
  'scanner.error.network': 'Could not reach the scan service. Check your internet connection.',
  'scanner.error.scanner':
    "Could not scan from the printer. Make sure it is on and on the computer's network.",
  'scanner.error.invalidCode': 'The pairing code is not valid. Link the scanner in Settings.',
};

export { ar, en };
