# WhiffTrace

**Something stinks. Neighbours answer yes or no. WhiffTrace traces the wind back and shows where to look.**

GenHacks 2026, Healthcare & Environmental track.

## How it works
1. **Report.** Someone says what they smell and where. Neighbours answer yes or no.
2. **Follow the wind back.** Each answer is traced back along the recent wind. The source should sit where the "yes" trails overlap and no "no" disagrees (Bayesian inference over place, source strength and wind error).
3. **Ask the right person.** Volunteers opt in. The app asks the reachable volunteer whose answer should teach it most, on their open page or by email.
4. **Ask blind.** The forecast is sealed before the question goes out. The volunteer never sees the map, the forecast or other answers. New reports cannot change the seal.
5. **Silence is not "no".** No reply, "not sure" and "I've left" are never evidence. If nobody replies in ten minutes, the next best person is asked.
6. **Say so when unsure.** No area is shown until the evidence beats "people are saying yes at random". After six quiet hours a case becomes history.

For residents: a three-hour forecast for their own street, how much their answer changed the search, six languages (English, Spanish, French, Portuguese, Arabic, Simplified Chinese), three looks (Light, Dark and Survey Print), a 3D map where higher means more likely, a colour-blind safe palette, km or miles, reduced motion and larger text.
For judges: two possible futures for one question, six questions against the app, a replay of any case, a known failure, and **your phone as a neighbour** (Run a whole case, Ask a real person, scan the code).

## Run it
```bash
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn app.main:app --reload                          # http://localhost:8000
pytest -q
```
The pages are already built into `app/dist`, so running or deploying the app needs no Node. To change them, edit `web/` and rebuild:
```bash
cd web && npm ci && npm run build                      # writes app/dist; commit it too
npm run dev                                            # live preview, with the app running on port 8000
```
Tip: the first button always opens the same case, and "See it get one wrong" opens a known failure. `http://localhost:8000/?seed=11` replays the same simulated case, which is handy while filming. Location access needs `localhost` or HTTPS.

## Deploy
The Dockerfile listens on `$PORT` (default 8000). Settings:

| Variable | Why |
|---|---|
| `DATABASE_URL` | Managed PostgreSQL. Without it, data sits in a local SQLite file and may vanish on redeploy. |
| `AGENTBOXD_API_KEY` | Optional. Turns on email questions. Needs permission to create an inbox, send, read and update messages. |
| `WEB_ORIGINS` | Optional. Only if the pages are hosted elsewhere: their addresses, comma-separated. |
| `DEVICE_SALT` | Any long random text. Keeps the "one answer per 3 minutes" rule working across restarts. |

Run one instance: caches and the email worker live in one process.

**Pages on a static host (optional).** `app/dist` also works on Cloudflare Pages or Vercel. Build with `VITE_API_BASE=https://your-app-address`, and set `WEB_ORIGINS` on the app to the pages' address. The app itself (wind, maths, database) still needs its server.

**Map data.** The Pittsburgh area ships with the site as one PMTiles file (`web/public/pittsburgh.pmtiles`, 4.6 MB). Elsewhere the page loads the vector style at `VITE_FALLBACK_STYLE` (default: OpenFreeMap) and reprints it in the same two inks. If that fails too, answers and areas are drawn on plain paper. The public OpenStreetMap tile server is never used.

**Email (Agentboxd).** Volunteers email `JOIN <their code>` first, so the app only writes to people who contacted it. Sends carry an idempotency key; replies are claimed, saved, then acknowledged. Only a first line that is exactly YES, NO, UNSURE, PASS or STOP counts. Addresses are deleted a day after someone's availability ends. Tested against a fake server that follows Agentboxd's published SDK (0.4.0), **not yet against the real service**.

## Results

**Real data (blind).** 52,322 reports from Smell Pittsburgh, 2021-2026, plus public wind sensors. The best match landed 2.4 km from the Clairton Coke Works. Across four other settings the error was 1.4 to 2.4 km. With wind directions scrambled, no location beat the "no source" baseline. The map grid is 1 km.

On 2016-2020 the same single-source method was 2.5 km away. A two-source version found both Clairton (0.4-1.4 km) and the Edgar Thomson mill (1.0 km) in three of four settings. It did **not** find the second mill in 2021-2026.

This test pools years of reports. It validates the wind-tracing idea, not the live one-evening engine.

**Simulated live cases (150).** The simulator uses different physics from the engine, wrong wind readings and unreliable noses. All cases start with the same 8 answers; the table shows the median error.

| Total answers | Ask random people | Ask the suggested people |
|---|---|---|
| 8 | 5.6 km | 5.6 km |
| 16 | 3.8 km | 2.2 km |
| 24 | 3.2 km | **1.2 km** |

**When it names a possible area, is it right?** Measured the first time it does so, on 300 simulated cases never used for tuning (up to 32 answers):

| | |
|---|---|
| Cases where it named an area | 59 of 300 (20%) |
| Within 2 km of the true source | 48 of 59 (81%) |
| Within 3 km | 54 of 59 (92%) |
| Worst miss | 3.7 km |
| False alarms in 300 cases with no source | 1 |

It stays silent in most cases, and can still be wrong.

**Can you beat the app?** Against random questions in 80 cases, the app's six questions won 59%, tied 21% and lost 20%.

Reproduce: `python -m scripts.benchmark 150`, `python -m scripts.first_call 200` and `python -m scripts.backtest_pittsburgh data/pgh` (needs pandas; download command is in the script).

**Does deliberately challenging the lead help?** We tested it, and no. In 150 tuning cases, switching to challenge questions once a lead appeared gave 78% of first declarations within 2 km, against 79% for ordinary questions. Challenge questions are used only in the one-more-question demo, to explain the evidence. What did help was a stricter rule: the lead must move 1 km or less and lose no support when three new answers arrive.

**Does asking reachable people help?** Six invitations each, 200 simulated cases. Reply chances are invented, not measured. The start is 5.3 km off.

| | Replies out of 6 | Median error |
|---|---|---|
| Random people | 3.1 | 4.9 km |
| Most useful, ignoring whether they can reply | 2.9 | 3.7 km |
| **Reachable first, then most useful** | **5.4** | **3.2 km** |
| Same, when 30% of availability is wrong | 4.7 | 3.4 km |

**Can the street forecast be trusted?** In simulation, places given under 10% smelled it about 5% of the time, and places given over 60% about 63%. Its error is about 20% lower than always giving the average. The simulated wind forecast is kinder than a real one, so expect worse in practice.

**Tests.** 32 tests pass on SQLite. The first 25 also passed on PostgreSQL 16. With PostgreSQL, a server killed while a question was open came back with the same question and counted one answer.

## Limits
- Volunteers may see the case page through someone else, so "blind" is best effort.
- Every language except English was drafted with AI and needs a fluent reader's check. The evidence report and emails are in English only.
- One wind for the whole area. Hills, tall stacks, near-still air and several sources at once can mislead it.
- It has not been tested on a live event with real neighbours.
- It shows where to inspect. It never proves a facility is responsible.

## Prior work and what is different
Smell Pittsburgh and OdourCollect collect reports. The EU D-NOSES project and Italy's NOSE system trace odours back with professional dispersion models. WhiffTrace adds: choosing the next person to ask, using "no smell" answers, refusing weak cases, and predictions sealed in advance, all in a link with no install.

## Credits
Data: CMU CREATE Lab Smell Pittsburgh dataset (BSD-3-Clause), Open-Meteo (CC BY 4.0), OpenStreetMap contributors and Overture Maps Foundation (ODbL). Libraries: FastAPI, NumPy, SQLAlchemy, httpx, MapLibre GL JS, deck.gl, PMTiles, Vite. Fonts: Bricolage Grotesque, Schibsted Grotesk, Azeret Mono, Instrument Serif, IBM Plex Mono, IBM Plex Sans and IBM Plex Sans Arabic (OFL). QR codes: qrcode-generator (MIT). **AI tools: Claude and Claude Code helped with the idea, code, design, translations and tests. ChatGPT reviewed the project and wrote the first versions of the challenge-question, sealed-receipt and availability experiments.** (GenHacks requires listing AI tools. Add any others you use.)
