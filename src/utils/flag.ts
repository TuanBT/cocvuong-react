/**
 * Anh co theo ma quoc gia cua VDV (cot QUOC GIA trong file Excel).
 *
 * Ma do nguoi nhap tay, nen gap du thu ngoai bo co co san trong
 * src/assets/flag: "US", "vn", "Việt Nam", o trong. `require` dong voi mot
 * ten file khong co thi webpack NEM LOI ngay trong render — ca man giam sat
 * sap giua tran chi vi mot o Excel. Moi cho hien co phai di qua day.
 */

function load(file: string): string | null {
  try {
    const mod = require(`../assets/flag/${file}.jpg`);
    return (mod && mod.default) || mod || null;
  } catch {
    return null;
  }
}

/** Ma quoc gia -> anh co. Ma trong / khong co anh -> null (khong hien co). */
export function countryFlagSrc(country: unknown): string | null {
  const code = String(country ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? load(code) : null;
}

/**
 * Co goc doi khang: khong co anh co thi dung nen mau cua goc — giong het khi
 * o quoc gia bo trong, de mot ma la khong lam man khac di.
 */
export function cornerFlagSrc(country: unknown, corner: 'red' | 'blue'): string {
  return countryFlagSrc(country) ?? load(corner) ?? '';
}
