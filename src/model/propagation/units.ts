/** SI ↔ display conversions (UI boundary only). */
export const FT = 0.3048;
export const NM = 1852;
export const KT = NM / 3600;
export const ftToM = (ft: number) => ft * FT;
export const mToFt = (m: number) => m / FT;
export const mToNm = (m: number) => m / NM;
export const ktToMps = (kt: number) => kt * KT;
