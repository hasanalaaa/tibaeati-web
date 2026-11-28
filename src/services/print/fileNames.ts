import { safeFileNameComponent } from '@/domain/fileName';

/** TemporaryExportStore.makeURL: sanitised base name, then the extension. */
export const pdfFileName = (projectName: string): string =>
  `${safeFileNameComponent(projectName)}.pdf`;

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * Page `index` of the PNG export, which lists front then back for every sheet:
 * `Name-sheet01-front.png`, `Name-sheet01-back.png`, `Name-sheet02-front.png`, ...
 */
export function pageImageFileName(projectName: string, index: number): string {
  const side = index % 2 === 0 ? 'front' : 'back';
  return `${safeFileNameComponent(projectName)}-sheet${two(Math.floor(index / 2) + 1)}-${side}.png`;
}

export const pagesZipFileName = (projectName: string): string =>
  `${safeFileNameComponent(projectName)}-pages.zip`;
