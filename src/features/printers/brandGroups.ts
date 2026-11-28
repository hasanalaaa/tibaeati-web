import {
  PRINTER_BRANDS,
  PRINTER_PROFILES,
  PRINTER_PROFILE_IDS,
  type PrinterBrand,
  type PrinterProfileId,
} from '@/domain/printers/profiles';

export interface BrandGroup {
  readonly brand: PrinterBrand;
  readonly profiles: readonly PrinterProfileId[];
}

/**
 * The built-in profiles grouped by brand (Swift `groupedProfiles`), keeping only those whose
 * searchable text contains the query. Brands with no match are dropped.
 */
export function brandGroups(
  query: string,
  searchText: (id: PrinterProfileId, brand: PrinterBrand) => string,
  locale: string,
): readonly BrandGroup[] {
  const needle = query.trim().toLocaleLowerCase(locale);
  return PRINTER_BRANDS.flatMap((brand) => {
    const profiles = PRINTER_PROFILE_IDS.filter(
      (id) =>
        PRINTER_PROFILES[id].brand === brand &&
        searchText(id, brand).toLocaleLowerCase(locale).includes(needle),
    );
    return profiles.length === 0 ? [] : [{ brand, profiles }];
  });
}
