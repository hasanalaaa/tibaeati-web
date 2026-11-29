import { describe, expect, it } from 'vitest';

interface Helper {
  newCode: (bytes?: Uint8Array) => string;
  formatCode: (code: string) => string;
  parseCapabilities: (xml: string) => {
    version: string;
    model: string;
    width: number;
    height: number;
  };
  scanSettingsXml: (settings: {
    version: string;
    width: number;
    height: number;
    resolution: number;
    color: string;
  }) => string;
}

// The helper is plain Node JavaScript served from public/; a variable path keeps tsc out of it.
const path = '../../../public/helper/tibaeati-scan.mjs';
const helper = (await import(/* @vite-ignore */ path)) as Helper;

describe('scanner helper (public/helper/tibaeati-scan.mjs)', () => {
  it('makes 16-character Crockford codes the relay and app accept', () => {
    expect(helper.newCode(new Uint8Array(10))).toBe('0000000000000000');
    expect(helper.newCode(new Uint8Array(10).fill(255))).toBe('ZZZZZZZZZZZZZZZZ');
    expect(helper.newCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);
    expect(helper.formatCode('ABCDEFGHJKMNPQRS')).toBe('ABCD-EFGH-JKMN-PQRS');
  });

  it('reads version, model and platen size from the capabilities', () => {
    const caps = helper.parseCapabilities(
      '<pwg:Version>2.63</pwg:Version><pwg:MakeAndModel>Brother DCP-T720DW</pwg:MakeAndModel>' +
        '<scan:Adf><scan:MaxWidth>9</scan:MaxWidth></scan:Adf>' +
        '<scan:Platen><scan:MaxWidth>2550</scan:MaxWidth><scan:MaxHeight>3507</scan:MaxHeight></scan:Platen>',
    );
    expect(caps).toEqual({
      version: '2.63',
      model: 'Brother DCP-T720DW',
      width: 2550,
      height: 3507,
    });
  });

  it('writes the scan settings on one line without DocumentFormatExt (Brother quirk)', () => {
    const xml = helper.scanSettingsXml({
      version: '2.63',
      width: 2550,
      height: 3507,
      resolution: 300,
      color: 'RGB24',
    });
    expect(xml).not.toContain('\n');
    expect(xml).not.toContain('DocumentFormatExt');
    expect(xml).toContain('<scan:XResolution>300</scan:XResolution>');
    expect(xml).toContain('<pwg:Width>2550</pwg:Width><pwg:XOffset>0</pwg:XOffset>');
  });
});
