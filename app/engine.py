"""WhiffTrace core: find where a smell comes from using yes/no noses and wind.

Idea: if you smell something at place x and time t, the air that reached you was
upwind some minutes ago. We carry a puff BACKWARDS along the measured wind from
every report. A real source must sit where the "smell" puffs overlap AND where the
"no smell" puffs do not. Bayes' rule turns that into a probability map.

Units: km, seconds, metres/second. x = east, y = north, wind (u, v) = blowing TOWARDS.
"""
from dataclasses import dataclass
import math
import numpy as np

STEP = 600                     # puff time step (s)
MAX_AGE = 4 * 3600             # how far back we trace the air (s)
SIGMA0, SPREAD = 0.30, 0.25    # puff width: 0.3 km + 25% of distance travelled
FALSE_YES, MISS = 0.05, 0.15   # noses are imperfect
# Weather readings can point the wrong way, so we average over five wind rotations.
TURNS = np.radians([-24, -12, 0, 12, 24.0])
TURN_P = np.array([.08, .24, .36, .24, .08])
STRENGTHS = np.array([1, 2, 4, 8, 16.0])  # unknown source strength, averaged over
BLOCK = 8                                 # points worked out together; changes speed only


@dataclass
class Report:
    x: float
    y: float
    t: float       # unix seconds
    smell: bool


class Wind:
    """Piecewise-linear wind history/forecast, uniform over the city."""
    def __init__(self, t, u, v):
        o = np.argsort(t)
        self.t, self.u, self.v = (np.asarray(a, float)[o] for a in (t, u, v))
        if len(self.t) == 0:
            raise ValueError("wind history is empty")

    def turned(self, a):
        return Wind(self.t, self.u * math.cos(a) - self.v * math.sin(a), self.u * math.sin(a) + self.v * math.cos(a))

    def back_path(self, t):
        """Displacement (km) and path length (km) of air over each age before t."""
        mid = t - (np.arange(MAX_AGE // STEP) + 0.5) * STEP
        u, v = np.interp(mid, self.t, self.u), np.interp(mid, self.t, self.v)
        k = STEP / 1000
        z = np.zeros(1)
        return (np.r_[z, np.cumsum(u) * k], np.r_[z, np.cumsum(v) * k],
                np.r_[z, np.cumsum(np.hypot(u, v)) * k])


def make_grid(cx, cy, half=12.0, step=0.5):
    a = np.arange(-half, half + step / 2, step)
    gx, gy = np.meshgrid(cx + a, cy + a)
    return np.c_[gx.ravel(), gy.ravel()]


def exposure(sources, px, py, t, wind):
    """0..1 exposure at each point (px[i], py[i]) at time t from every source. -> (points, sources)"""
    dx, dy, dist = wind.back_path(t)
    sig = SIGMA0 + SPREAD * dist
    px, py = np.atleast_1d(px).astype(float), np.atleast_1d(py).astype(float)
    best = np.zeros((len(px), len(sources)))
    x, y = px[:, None], py[:, None]
    sx, sy = sources[None, :, 0].copy(), sources[None, :, 1].copy()
    r, q = np.empty_like(best), np.empty_like(best)   # reused for every step: new arrays each time cost more than the maths
    for a in range(len(dx)):
        np.subtract(x - dx[a], sx, out=r)
        np.subtract(y - dy[a], sy, out=q)
        r *= r
        q *= q
        r += q                                        # squared distance
        np.negative(r, out=r)
        r /= 2 * sig[a] ** 2
        np.exp(r, out=r)
        r *= SIGMA0 / sig[a]
        np.maximum(best, r, out=best)
    return best


def p_smell(k):
    """Chance of a 'yes', for every source strength. Adds a trailing axis."""
    p = -STRENGTHS * k[..., None]
    np.exp(p, out=p)
    np.subtract(1, p, out=p)
    p *= 1 - FALSE_YES - MISS
    p += FALSE_YES
    return p


def entropy(p):
    p = np.clip(p, 1e-9, 1 - 1e-9)
    a = np.log(p)
    a *= p
    q = 1 - p
    b = np.log(q)
    b *= q
    a += b
    a *= -1
    return a


class Case:
    def __init__(self, reports, wind, grid):
        self.reports, self.wind, self.grid = list(reports), wind, grid
        self.winds = [wind.turned(a) for a in TURNS]
        ll = np.zeros((len(TURNS), len(grid), len(STRENGTHS))) + np.log(TURN_P)[:, None, None]
        for i, w in enumerate(self.winds):
            for t in {r.t for r in self.reports}:            # people answering together share one wind path
                rs = [r for r in self.reports if r.t == t]
                p = p_smell(exposure(grid, [r.x for r in rs], [r.y for r in rs], t, w))
                yes = np.array([r.smell for r in rs])[:, None, None]
                ll[i] += np.log(np.where(yes, p, 1 - p)).sum(0)
        m = ll.max()
        w = np.exp(ll - m)
        self.joint = w / w.sum()                 # P(wind error, place, strength | reports)
        self.post = self.joint.sum((0, 2))       # P(place | reports)
        n, k = len(self.reports), sum(r.smell for r in self.reports)
        # Rival explanation: no single source, everyone says yes with one unknown rate.
        log_null = math.lgamma(k + 1) + math.lgamma(n - k + 1) - math.lgamma(n + 2)
        self.log_bf = float(m + np.log(w.sum() / (len(grid) * len(STRENGTHS))) - log_null)
        self._asked = None                       # the last answer of next_checks, which pages ask for again

    def region(self, mass=0.8):
        """Smallest set of cells holding `mass` of the probability."""
        o = np.argsort(-self.post)
        n = int(np.searchsorted(np.cumsum(self.post[o]), mass)) + 1
        return o[:n]

    def best(self):
        """Centre of the most likely area (less jumpy than the single top cell)."""
        top = self.grid[self.post.argmax()]
        near = np.hypot(*(self.grid - top).T) < 1.5
        return (self.grid[near] * self.post[near, None]).sum(0) / self.post[near].sum()

    def status(self):
        """Declare a possible area only if the lead SURVIVED the three newest answers: it was already
        strong before them, moved 1 km or less, and lost no support inside its original 2 km circle."""
        now, area = self._status()
        if now == "located":
            older = sorted(self.reports, key=lambda r: r.t)[:-3]
            before = Case(older, self.wind, self.grid)
            lead = before.best()
            circle = np.hypot(*(self.grid - lead).T) <= 2
            if (before._status()[0] != "located" or np.hypot(*(self.best() - lead)) > 1
                    or self.post[circle].sum() < before.post[circle].sum()):
                now = "narrowing"
        return now, area

    def _status(self):
        cell = abs(self.grid[1, 0] - self.grid[0, 0]) ** 2
        area = len(self.region()) * cell
        yes = sum(r.smell for r in self.reports)
        if yes < 3 or len(self.reports) < 6 or self.log_bf < math.log(3):
            return "not_enough_evidence", area
        places = len({(r.x, r.y) for r in self.reports if r.smell})   # one keen nose is one witness
        return ("located" if area <= 25 and self.log_bf >= math.log(10) and places >= 5 else "narrowing"), area

    def _chances(self, pts, t):
        """Predicted chance of 'smell' at each point, and the average uncertainty that is just noise."""
        keep = self.region(0.995)                # skip places already ruled out (much faster)
        mean, noise = np.zeros(len(pts)), np.zeros(len(pts))
        places = self.grid[keep]
        for w, j in zip(self.winds, self.joint):
            j = j[keep]
            for i in range(0, len(pts), BLOCK):   # a few points at a time stays in the processor's cache
                p = p_smell(exposure(places, pts[i:i + BLOCK, 0], pts[i:i + BLOCK, 1], t, w))
                mean[i:i + BLOCK] += np.einsum("csq,sq->c", p, j)
                noise[i:i + BLOCK] += np.einsum("csq,sq->c", entropy(p), j)
        z = self.joint[:, keep].sum()
        return mean / z, noise / z

    def next_checks(self, cand, t, n=3, apart=1.0):
        """Where would one more yes/no answer teach us the most? (expected information gain, nats)"""
        cand = np.asarray(cand, float)
        key = (t, n, apart, cand.tobytes())
        last = self._asked   # read once: another request may replace it
        if last and last[0] == key:
            return list(last[1])
        mean, noise = self._chances(cand, t)
        gain = entropy(mean) - noise
        for r in self.reports:      # same spot within the hour adds little new evidence, so do not re-ask
            if t - r.t < 3600:
                gain[np.hypot(cand[:, 0] - r.x, cand[:, 1] - r.y) < 0.15] = -np.inf
        out = []
        for i in np.argsort(-gain):
            if not np.isfinite(gain[i]):
                break
            if all(np.hypot(*(cand[i] - cand[j])) >= apart for j, *_ in out):
                out.append((int(i), float(gain[i]), float(mean[i])))
            if len(out) == n:
                break
        self._asked = key, out
        return list(out)

    def forecast(self, pts, t):
        """Chance that a person at each point smells it at time t (uses the forecast wind)."""
        return self._chances(np.asarray(pts, float), t)[0]

    def suspects(self, places, radius=1.0):
        """Probability mass near each known facility. NOT proof of guilt."""
        out = []
        for p in places:
            d = np.hypot(self.grid[:, 0] - p["x"], self.grid[:, 1] - p["y"])
            out.append({**p, "share": float(self.post[d <= radius].sum())})
        return sorted(out, key=lambda p: -p["share"])
