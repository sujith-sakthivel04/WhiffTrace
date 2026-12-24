"""Simulated cases with a hidden source. Deliberately uses DIFFERENT physics from the
engine (random particles in a wobbling wind, wrong wind readings), so the engine is not
marking its own homework."""
import numpy as np
from .engine import Report, Wind


class World:
    def __init__(self, rng, hours=10, t0=0.0, radius=6.0, wind=None):
        self.rng, self.t0 = rng, t0
        r, a = radius * np.sqrt(rng.random()), rng.random() * 2 * np.pi
        self.source = np.array([r * np.cos(a), r * np.sin(a)])
        self.strength = rng.uniform(0.5, 1.5)
        n = hours * 6 + 1
        self.t = t0 + np.arange(n) * 600.0
        if wind is None:
            ang = rng.random() * 2 * np.pi + np.cumsum(rng.normal(0, 0.12, n))
            spd = np.clip(rng.uniform(1, 3.5) + np.cumsum(rng.normal(0, 0.08, n)), 0.5, 6)
            u, v = spd * np.cos(ang), spd * np.sin(ang)
        else:
            u, v = wind
        self.u, self.v = np.asarray(u, float), np.asarray(v, float)
        # What the weather API tells us: hourly, rotated and mis-scaled.
        th, sc = np.radians(rng.normal(0, 12)), rng.uniform(0.8, 1.2)
        self.measured = Wind(self.t[::6], sc * (self.u * np.cos(th) - self.v * np.sin(th))[::6],
                             sc * (self.u * np.sin(th) + self.v * np.cos(th))[::6])
        self._cache = {}

    def particles(self, i):
        if i not in self._cache:
            n, pts = 60, []
            for back in range(0, min(i, 24) + 1):
                p = np.tile(self.source, (n, 1)) + self.rng.normal(0, 0.12, (n, 2))
                m = self.rng.normal(0, 0.45, (n, 2))     # each particle's own eddy (m/s)
                for j in range(i - back, i):
                    p += 0.6 * (np.array([self.u[j], self.v[j]]) + m)
                    m = 0.8 * m + self.rng.normal(0, 0.27, (n, 2))
                pts.append(p)
            self._cache[i] = np.vstack(pts)
        return self._cache[i]

    def smell(self, x, y, t):
        i = int(np.clip(round((t - self.t0) / 600), 0, len(self.t) - 1))
        near = (np.hypot(*(self.particles(i) - [x, y]).T) < 0.5).sum()
        p = 0.04 + 0.82 * (1 - np.exp(-self.strength * near / 6))
        return bool(self.rng.random() < p)

    def report(self, x, y, t):
        return Report(float(x), float(y), float(t), self.smell(x, y, t))
