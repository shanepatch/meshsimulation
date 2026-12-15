"""Reference values for the SPEC §11 USV test cases (Maritime Mesh Planner, milestone 2).

Independent Python implementation, extending the UAS Range Planner reference (its spec, Appendix A):
  - two_ray_gain_db: Appendix A verbatim, plus an optional loss on the direct ray (wave blockage);
  - sea state: Hs = Douglas band midpoint, Tp = Pierson-Moskowitz, sigma_h = Hs/4, heave sigma = 0.25*Hs,
    crest height Hs/2 at g*Tp^2/(2*pi) from the USV (SPEC §4.2-4.4, assumed table agreed 15 Dec 2026);
  - heave: N equal-probability normal heights, clamped at 0.3 m (SPEC §4.3 as agreed 15 Dec 2026);
  - UAV altitude-hold error sigma = 5 m (SPEC §4.3), on the same grid when the UAV is the far end.
No elevation patterns (isotropic), vertical polarisation, single antenna per end.

Run:  python3 -I scripts/reference/usv_reference.py   (needs numpy)
The printed table is pasted into src/model/checks/usv.test.ts.
"""
import json
from statistics import NormalDist

import numpy as np

R_E = 6371e3
C = 299792458.0
EPS0 = 8.854e-12
G = 9.80665


# ---- Appendix A (UAS Range Planner spec), unchanged except direct_loss_db ----
def sea_eps(f):
    eps_inf, eps_s, tau, sigma = 4.9, 69.0, 8.6e-12, 5.0
    w = 2 * np.pi * f
    return eps_inf + (eps_s - eps_inf) / (1 + 1j * w * tau) - 1j * sigma / (w * EPS0)


def two_ray_gain_db(d, h1, h2, f, k=4 / 3, sigma_h=0.5, direct_loss_db=0.0):
    a = k * R_E
    lam = C / f
    if d < 1:
        return 0.0, True
    if d >= np.sqrt(2 * a * h1) + np.sqrt(2 * a * h2):
        return -200.0, False
    lo, hi = 1e-3, d - 1e-3

    def g(d1):
        d2 = d - d1
        return (h1 - d1**2 / (2 * a)) / d1 - (h2 - d2**2 / (2 * a)) / d2

    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if g(lo) * g(mid) <= 0:
            hi = mid
        else:
            lo = mid
    d1 = 0.5 * (lo + hi)
    d2 = d - d1
    h1e = h1 - d1**2 / (2 * a)
    h2e = h2 - d2**2 / (2 * a)
    if h1e <= 0 or h2e <= 0:
        return -200.0, False
    psi = np.arctan(h1e / d1)
    delta = 2 * h1e * h2e / d
    eps = sea_eps(f)
    s, c = np.sin(psi), np.cos(psi)
    root = np.sqrt(eps - c**2)
    gam_v = (eps * s - root) / (eps * s + root)
    D = (1 + 2 * d1 * d2 / (a * d * np.tan(psi))) ** -0.5
    rho = np.exp(-2 * (2 * np.pi * sigma_h * s / lam) ** 2)
    E = 10 ** (-direct_loss_db / 20) + gam_v * D * rho * np.exp(-1j * 2 * np.pi * delta / lam)
    return max(20 * np.log10(max(abs(E), 1e-6)), -60.0), True  # -60 dB floor as the TS core


# ---- SPEC §4.2-4.4 ----
def sea(hs):
    tp = (2 * np.pi / 0.877) * np.sqrt(hs / (0.21 * G)) if hs > 0 else 0.0
    return dict(hs=hs, tp=tp, sigma_h=hs / 4, heave=0.25 * hs, crest_h=hs / 2, crest_x=G * tp**2 / (2 * np.pi))


def knife_edge_j(v):  # ITU-R P.526
    if v <= -0.78:
        return 0.0
    return 6.9 + 20 * np.log10(np.sqrt((v - 0.1) ** 2 + 1) + v - 0.1)


def blockage_db(h_low, h_far, d, f, s, k=4 / 3):
    x = s["crest_x"]
    if s["crest_h"] <= 0 or not (0 < x < d):
        return 0.0
    a = k * R_E
    lam = C / f
    z = h_low + (h_far - h_low) * x / d - x * (d - x) / (2 * a)
    f1 = np.sqrt(lam * x * (d - x) / d)
    return knife_edge_j(np.sqrt(2) * (s["crest_h"] - z) / f1)


def samples(h0, sigma, n, hmin):
    if sigma <= 0:
        return [(max(h0, hmin), 1.0)]
    nd = NormalDist()
    return [(max(h0 + sigma * nd.inv_cdf((i + 0.5) / n), hmin), 1.0 / n) for i in range(n)]


def usv_link(d, h_usv, h_far, sigma_far, sea_state_hs, f, n=64):
    s = sea(sea_state_hs)
    out = []
    for hu, wu in samples(h_usv, s["heave"], n, 0.3):
        for hf, wf in samples(h_far, sigma_far, n, -np.inf):
            j = blockage_db(hu, hf, d, f, s)
            gdb, los = two_ray_gain_db(d, hu, hf, f, sigma_h=s["sigma_h"], direct_loss_db=j)
            out.append((gdb if los else -np.inf, wu * wf, j))
    out.sort(key=lambda t: t[0])
    pw = sum(w * 10 ** (g / 10) for g, w, _ in out if np.isfinite(g))
    mean = 10 * np.log10(pw)
    # p-quantile, linear between probability midpoints (same rule as pathGainPercentileDb)
    cum, prev_mid, prev_g, p5 = 0.0, None, None, None
    for g, w, _ in out:
        mid = cum + w / 2
        if 0.05 <= mid:
            p5 = g if prev_mid is None else prev_g + (g - prev_g) * (0.05 - prev_mid) / (mid - prev_mid)
            break
        cum += w
        prev_mid, prev_g = mid, g
    mean_block = sum(w * j for _, w, j in out)
    return dict(mean=mean, p5=p5, block=mean_block)


if __name__ == "__main__":
    F = 2.4e9
    FT = 0.3048
    rows = []
    for ss, hs in ((2, 0.3), (4, 1.875)):
        for name, h_far, sig in (("mast25", 25.0, 0.0), ("uav400ft", 400 * FT, 5.0)):
            for d in (2_000, 5_000, 10_000, 20_000):
                r = usv_link(d, 1.2, h_far, sig, hs, F)
                rows.append(dict(ss=ss, far=name, d=d, **{k: round(v, 3) for k, v in r.items()}))
    for r in rows:
        print(json.dumps(r))
