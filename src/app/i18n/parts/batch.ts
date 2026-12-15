/** CSV batch import (slice S8). Wording from docs/parity/S8-batch.md §5 (Swift BatchImportView). */
const ar = {
  'batch.title': 'استيراد دفعات CSV',
  'batch.ownDesigns':
    'للتصاميم التي تملكها: بطاقات عضوية وشارات وبطاقات أعمال. لا تستعمله مع صور وثائق رسمية.',
  'batch.step1': '١ · ملف البيانات',
  'batch.step1.body':
    'اختر ملف CSV بصيغة UTF-8 (فاصل فاصلة أو فاصلة منقوطة). لملفات Excel: استخدم «حفظ باسم ← CSV UTF-8» أولاً — لا يقرأ التطبيق XLSX مباشرة.',
  'batch.chooseFile': 'اختيار ملف CSV',
  'batch.readOk': 'تمت قراءة الملف: الصفوف {rows} × الأعمدة {columns}.',
  'batch.paste.label': 'أو الصق الصفوف من Excel أو Google Sheets أو Numbers (مع سطر العناوين):',
  'batch.paste.use': 'استخدم الصفوف الملصوقة',
  'batch.pasted.name': 'جدول ملصوق',
  'batch.preview.row': 'معاينة الصف رقم',
  'batch.blankRows': 'في {count} من الصفوف حقل مستخدَم فارغ (الصفوف: {rows}). راجعها قبل التوليد.',
  'batch.step2': '٢ · ربط الحقول بالأعمدة',
  'batch.columns': 'الأعمدة المكتشفة',
  'batch.frontText': 'نص الوجه المتغير (اختياري)',
  'batch.frontText.placeholder': 'مثال: {name} — بطاقة رقم {seq:0004}',
  'batch.backText': 'نص الظهر المتغير (اختياري)',
  'batch.backText.placeholder': 'مثال: سجل: {id}',
  'batch.qr': 'رمز QR (اختياري)',
  'batch.qr.placeholder': '{qr:{name}|{id}}',
  'batch.syntax':
    'الصيغة: {اسم_العمود} قيمة متغيرة · {seq:0004} ترقيم تسلسلي بأربعة خانات · {qr:…} رمز QR يمكن أن يحتوي حقولاً بداخله.',
  'batch.frontArt': 'قالب الوجه',
  'batch.backArt': 'قالب الظهر',
  'batch.frontArt.a11y': 'اختيار صورة قالب الوجه المشترك',
  'batch.backArt.a11y': 'اختيار صورة قالب الظهر المشترك',
  'batch.generate': 'توليد مشروع الدفعة ({count} بطاقة)',
  'batch.generate.hint': 'ينشئ بطاقة لكل صف ويجهز PDF كاملاً',
  'batch.importFailed': 'تعذر الاستيراد',
  'batch.defaultName': 'دفعة',
  'batch.err.notCsv':
    'الملف «{name}» ليس CSV. لملفات Excel: افتحه واختر «حفظ باسم ← CSV UTF-8» ثم أعد الاختيار.',
  'batch.err.tooManyRows':
    'الملف يحتوي {count} صفاً والحد الأقصى {max} بطاقة للمشروع الواحد. قسّم الملف إلى ملفات أصغر.',
  'batch.err.tooLarge': 'حجم CSV أكبر من ٢ ميغابايت. قسّم الملف إلى دفعات أصغر.',
  'batch.err.empty': 'الملف فارغ أو بلا صفوف بيانات.',
  'batch.err.notUtf8': 'ترميز الملف ليس UTF-8. أعد تصديره بصيغة CSV UTF-8.',
  'batch.err.columnCount':
    'السطر {line} يحتوي عدداً مختلفاً من الحقول عن رأس الجدول. صحّح الملف أو أعد التصدير.',
  'batch.err.quotes': 'علامات اقتباس غير صحيحة في السطر {line}.',
  'batch.err.duplicateColumn': 'يوجد عمودان بنفس الاسم في رأس الجدول.',
  'batch.err.needFrontArt': 'اختر صورة قالب الوجه أولاً.',
  'batch.err.tooManyRowsShort': '{count} صف يتجاوز حد {max} بطاقة.',
  'batch.err.notCsvShort': '«{name}» ليس CSV.',
  'batch.err.unknownColumn': 'القالب يشير إلى عمود «{column}» غير موجود في الملف.',
  'batch.err.qrTooLong':
    'نص رمز QR في السطر {row} أطول من أن يُطبع بوضوح على البطاقة. اختصر النص أو استخدم رابطاً أقصر.',
  'batch.err.invalidTemplate': 'قالب غير صالح ({reason}).',
  'batch.err.templateImage': 'تعذّر قراءة صورة القالب.',
} as const;

const en: Record<keyof typeof ar, string> = {
  'batch.title': 'CSV Batch Import',
  'batch.ownDesigns':
    'For designs you own: membership cards, badges, business cards. Do not use it with images of official documents.',
  'batch.step1': '1 · Data file',
  'batch.step1.body':
    'Pick a UTF-8 CSV file (comma or semicolon separated). For Excel workbooks use “Save As → CSV UTF-8” first — XLSX is not read directly.',
  'batch.chooseFile': 'Choose CSV file',
  'batch.readOk': 'Read {rows} rows × {columns} columns.',
  'batch.paste.label': 'Or paste rows from Excel, Google Sheets or Numbers (with the header row):',
  'batch.paste.use': 'Use pasted rows',
  'batch.pasted.name': 'Pasted table',
  'batch.preview.row': 'Preview row number',
  'batch.blankRows':
    '{count} row(s) have a used field that is blank (rows {rows}). Check them before generating.',
  'batch.step2': '2 · Bind fields to columns',
  'batch.columns': 'Detected columns',
  'batch.frontText': 'Variable front text (optional)',
  'batch.frontText.placeholder': 'e.g. Card {seq:0004} · {name}',
  'batch.backText': 'Variable back text (optional)',
  'batch.backText.placeholder': 'e.g. Record: {id}',
  'batch.qr': 'QR code (optional)',
  'batch.qr.placeholder': '{qr:{name}|{id}}',
  'batch.syntax':
    'Syntax: {column} variable value · {seq:0004} zero-padded sequence · {qr:…} QR code which may embed fields.',
  'batch.frontArt': 'Front art',
  'batch.backArt': 'Back art',
  'batch.frontArt.a11y': 'Choose shared front artwork',
  'batch.backArt.a11y': 'Choose shared back artwork',
  'batch.generate': 'Generate batch project ({count} cards)',
  'batch.generate.hint': 'Creates one card per row and prepares the full PDF',
  'batch.importFailed': 'Import failed',
  'batch.defaultName': 'Batch',
  'batch.err.notCsv':
    '“{name}” is not a CSV. For Excel workbooks open it and choose “Save As → CSV UTF-8”, then re-pick.',
  'batch.err.tooManyRows':
    'The file has {count} rows; the maximum per project is {max}. Split it into smaller files.',
  'batch.err.tooLarge': 'CSV exceeds 2 MB. Split it into smaller batches.',
  'batch.err.empty': 'The file is empty or has no data rows.',
  'batch.err.notUtf8': 'The file is not UTF-8. Re-export it as CSV UTF-8.',
  'batch.err.columnCount':
    'Line {line} has a different field count than the header. Fix the file or re-export.',
  'batch.err.quotes': 'Malformed CSV quotes at line {line}.',
  'batch.err.duplicateColumn': 'Two columns share the same name in the header.',
  'batch.err.needFrontArt': 'Pick the shared front artwork first.',
  'batch.err.tooManyRowsShort': '{count} rows exceed the {max}-card limit.',
  'batch.err.notCsvShort': '“{name}” is not CSV.',
  'batch.err.unknownColumn': "A template references “{column}” which doesn't exist in the file.",
  'batch.err.qrTooLong':
    'The QR text in row {row} is too long to print clearly on the card. Shorten it or use a shorter link.',
  'batch.err.invalidTemplate': 'Invalid template ({reason}).',
  'batch.err.templateImage': "Couldn't read the template image.",
};

export { ar, en };
