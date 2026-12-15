import { describe, expect, it } from 'vitest';
import phyPreset from '../../../public/data/presets/phy.json';
import radios from '../../../public/data/presets/radios.json';
import { linkRate } from './linkRate';
import { calibrateOverhead, phyRateBps, selectMode, type Numerology, type PhyMode } from './modes';
import { deriveNoiseFigureDb, noiseFloorDbm } from './noise';

const N: Numerology = {
  dataSubcarriers: phyPreset.numerology.dataSubcarriers.value,
  symbolTimeAtReferenceS: phyPreset.numerology.symbolTimeAtReferenceS.value,
  referenceBandwidthHz: phyPreset.numerology.referenceBandwidthHz.value,
  overheadFraction: phyPreset.numerology.overheadFraction.value,
};
const MODES: PhyMode[] = phyPreset.modes.map((m) => ({ ...m, streams: m.streams as 1 | 2, requiredSnrDb: m.requiredSnrDb.value }));
const mode = (id: string) => MODES.find((m) => m.id === id)!;
const MARGIN = phyPreset.hysteresisMarginDb.value;

describe('noise and SNR (§5.1)', () => {
  it('NF derived from the datasheet: −98 dBm at 2.5 MHz, QPSK 1/2 at 5 dB ⇒ 7.02 dB', () => {
    // −98 + 174 − 10·log10(2.5e6) − 5 = −98 + 174 − 63.979 − 5 = 7.021
    expect(deriveNoiseFigureDb(-98, 2.5e6, 5)).toBeCloseTo(7.0206, 4);
  });

  it('every radio preset NF matches the derivation from its sensitivity', () => {
    for (const r of radios.radios)
      expect(r.noiseFigureDb.value).toBeCloseTo(deriveNoiseFigureDb(r.sensitivityDbm.value, 2.5e6, mode('qpsk12').requiredSnrDb), 2);
  });

  it('noise floor: the sensitivity point sits exactly at the QPSK 1/2 threshold; rise adds directly', () => {
    const nf = deriveNoiseFigureDb(-98, 2.5e6, 5);
    expect(-98 - noiseFloorDbm(2.5e6, nf)).toBeCloseTo(5, 12);
    expect(noiseFloorDbm(2.5e6, nf, 6) - noiseFloorDbm(2.5e6, nf)).toBeCloseTo(6, 12);
  });
});

describe('PHY rate (§5.2, assumed numerology)', () => {
  it('QPSK 1/2 at 2.5 MHz: 52 / 32 µs × (1 − 0.16346) = 1.359375 Mbit/s', () => {
    // T_sym = 4 µs × 20/2.5 = 32 µs; 52/32e-6 = 1.625e6 symbols/s; × 87/104.
    expect(phyRateBps(mode('qpsk12'), 2.5e6, N)).toBeCloseTo(1_359_375, 3);
  });

  it('calibration: 64QAM 2/3 with two streams gives DTC’s 87 Mbit/s at 20 MHz', () => {
    expect(phyRateBps(mode('64qam23x2'), 20e6, N)).toBeCloseTo(87e6, 3);
    const { overheadFraction: _o, ...rest } = N;
    expect(calibrateOverhead(mode('64qam23x2'), 20e6, 87e6, rest)).toBeCloseTo(N.overheadFraction, 12);
    expect(N.overheadFraction).toBeCloseTo(1 - 87 / 104, 12);
  });

  it('rates scale linearly with bandwidth', () => {
    for (const m of MODES) for (const b of [1.25e6, 2.5e6, 5e6, 20e6]) expect(phyRateBps(m, b, N) / b).toBeCloseTo(phyRateBps(m, 20e6, N) / 20e6, 9);
  });

  it('mode selection uses required SNR + 2 dB margin, highest rate wins', () => {
    const at = (snr: number) => selectMode(snr, MODES, MARGIN, 2.5e6, N)?.id ?? null;
    expect(at(4.99)).toBeNull();
    expect(at(5)).toBe('bpsk12');
    expect(at(6.99)).toBe('bpsk12');
    expect(at(7)).toBe('qpsk12');
    expect(at(13)).toBe('16qam12');
    expect(at(16)).toBe('16qam23');
    // Two-stream 16QAM 2/3 (5.33 bit) at 17 + 2 dB beats single-stream 64QAM 2/3 (4 bit) at 19 + 2 dB.
    expect(at(19)).toBe('16qam23x2');
    expect(at(21)).toBe('16qam23x2');
    expect(at(24)).toBe('64qam23x2');
  });
});

describe('rate over motion and the 95 % planning rate (§5.2)', () => {
  const rateOf = (id: string) => phyRateBps(mode(id), 2.5e6, N);

  it('5 % below QPSK 1/2: the planning rate is QPSK 1/2, outage 5 %', () => {
    const r = linkRate(
      [
        { snrDb: 0, weight: 0.03 },
        { snrDb: 6, weight: 0.02 },
        { snrDb: 8, weight: 0.95 },
      ],
      MODES,
      MARGIN,
      2.5e6,
      N,
    );
    expect(r.mode95?.id).toBe('qpsk12');
    expect(r.rate95Bps).toBeCloseTo(rateOf('qpsk12'), 6);
    expect(r.outage95).toBeCloseTo(0.05, 12);
    expect(r.noModeFraction).toBeCloseTo(0.03, 12);
    expect(r.modeFractions).toMatchObject({ none: 0.03, bpsk12: 0.02 });
    expect(r.meanRateBps).toBeCloseTo(0.02 * rateOf('bpsk12') + 0.95 * rateOf('qpsk12'), 6);
  });

  it('6 % below QPSK 1/2: the planning rate drops to BPSK 1/2', () => {
    const r = linkRate(
      [
        { snrDb: 0, weight: 0.03 },
        { snrDb: 6, weight: 0.03 },
        { snrDb: 8, weight: 0.94 },
      ],
      MODES,
      MARGIN,
      2.5e6,
      N,
    );
    expect(r.mode95?.id).toBe('bpsk12');
    expect(r.outage95).toBeCloseTo(0.03, 12);
  });

  it('more than 5 % with no mode: planning rate 0, not usable for C2', () => {
    const r = linkRate([{ snrDb: 0, weight: 0.1 }, { snrDb: 30, weight: 0.9 }], MODES, MARGIN, 2.5e6, N);
    expect(r.rate95Bps).toBe(0);
    expect(r.mode95).toBeNull();
  });
});
