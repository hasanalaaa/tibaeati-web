export const DEFAULT_MARGIN_MM = 10;
export const DEFAULT_GAP_MM = 6;
export const DEFAULT_BLEED_MM = 0;
export const DEFAULT_SAFE_AREA_MM = 2.5;

export const PREVIEW_BASE_DPI = 120;
export const PREVIEW_MAX_DPI = 220;
export const MINIMUM_EXPORTED_IMAGE_DPI = 150;
export const EXPORTED_IMAGE_DPI = 300;
export const HIGH_EXPORTED_IMAGE_DPI = 450;
export const ULTRA_EXPORTED_IMAGE_DPI = 600;
/** Highest dpi a card project's PDF may ask for; artwork never goes finer than its own pixels. */
export const MAXIMUM_EXPORTED_IMAGE_DPI = 1200;
/**
 * PDFs with no dpi choice (documents, personal photos, calibration sheets), page images, and the
 * floor below which card artwork is rendered exactly as asked (1.9.3 behaviour).
 */
export const FIXED_PDF_IMAGE_DPI = 600;
/** Above this, a PDF that collects more image bytes stops with `exportTooLarge` instead of crashing a phone tab. */
export const PDF_IMAGE_BYTE_BUDGET = 384 * 1024 * 1024;

export const AVAILABLE_EXPORT_DPIS = [150, 300, 450, 600, 1200] as const;
export const MAXIMUM_CARDS_PER_PROJECT = 200;
export const MAXIMUM_STORED_IMAGE_DIMENSION = 8_000;
export const MAXIMUM_RASTER_PIXEL_COUNT = 48_000_000;
export const EXPORT_RETENTION_MS = 24 * 60 * 60 * 1_000;

/** Calibration sheet reference frame (CalibrationSheetService.horizontalReferenceMM / verticalReferenceMM). */
export const HORIZONTAL_REFERENCE_MM = 150;
export const VERTICAL_REFERENCE_MM = 150;
