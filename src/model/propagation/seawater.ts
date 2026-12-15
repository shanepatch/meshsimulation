import { EPS0 } from './constants';
import { add, cx, div, sub, type Cx } from './complex';

/** Complex relative permittivity of sea water: single Debye, ~22 °C, 35 psu. */
export function seaPermittivity(fHz: number): Cx {
  const epsInf = 4.9;
  const epsS = 69.0;
  const tau = 8.6e-12;
  const sigma = 5.0;
  const w = 2 * Math.PI * fHz;
  const debye = div(cx(epsS - epsInf), cx(1, w * tau));
  return sub(add(cx(epsInf), debye), cx(0, sigma / (w * EPS0)));
}
