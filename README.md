# SteadyStats

GitHub profile stats cards that never go blank.

Profile stats cards keep breaking because the popular public deployment goes down, and every profile using it shows a broken image.

SteadyStats is a small stats card service built for uptime first. It renders an SVG card for any GitHub username, caches hard at the edge, serves the last good card when GitHub is unreachable, and returns a readable placeholder card instead of a broken image when everything fails.

## Use it

Hosted card, public invite opens after the launch gates in `LAUNCH.md`:

```md
![SteadyStats](https://YOUR-STEADYSTATS-DOMAIN/api?username=YOUR-USERNAME)
```

GitHub Action version, no hosted dependency. Add `.github/workflows/steadystats.yml` to your profile repo:

```yaml
name: SteadyStats
on:
  schedule:
    - cron: "17 3 * * *"
  workflow_dispatch:
permissions:
  contents: write
jobs:
  card:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: tydavid5/steadystats@v1
        with:
          username: ${{ github.repository_owner }}
          output-path: steadystats.svg
      - run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add steadystats.svg
          git diff --cached --quiet || git commit -m "Update SteadyStats card"
          git push
```

Then embed `![SteadyStats](steadystats.svg)` in your profile README.

Generator and audit proof pages live in `public/index.html` and `public/audit.html`. The audit page shows every input, the formula weights, source, and computed time for a username.

## How it works

`GET /api/stats?username=tydavid5` returns an SVG with stars, commits in the last year, PRs, issues, reviews, followers, and a rank grade using the familiar weights: stars 4, PRs 3, commits 2, issues 1, reviews 1, followers 1.

Reliability choices, hardened Dec 28 2026:

- Edge cache 6 hours fresh by default, stale while revalidate 24 hours, stale if error 24 hours. Add `cache_seconds=900` for a 15 minute freshness window on a profile that needs faster updates. The value is bounded from 300 to 21600 seconds and can only shorten freshness, never lengthen it past the deployment default. Inside the revalidate window the stale card is served at once and refreshed in the background, so the next view gets the new card without a broken image. `age` and `x-stale-age` headers say how old a card is, and stale data older than 7 days is never served.
- Bounded last good store: in memory LRU, 500 entries and 2 MB by default, or a persistent adapter in `src/store.js` for Cloudflare Cache API or KV so stale fallback survives restarts.
- Bounded upstream load: same key requests coalesce into one fetch, at most 8 concurrent upstream fetches per instance, excess fails fast to stale or degraded, a circuit breaker opens after 3 consecutive failures for 60 seconds with one half open probe, every upstream request times out at 5 seconds, one bounded retry for transient 502, 503, 504, timeout, or network failure, and rate limits never retry.
- Cache key normalization: unknown parameters are ignored so they cannot bust the cache, username and exclude_repo are case folded, deduplicated, sorted, validated, and capped at 50 repos. Missing users are negative cached for 10 minutes.
- Never silent wrong data: `x-stats-source` and `x-stats-partial` headers, partial and search based cards carry a footnote on the card, and a partial or search based result never replaces a complete GraphQL card in the store.
- Degraded SVG on total failure, including rate limits, with `retry-after` when GitHub provides one. GET always returns status 200 with a valid image, never a broken icon. HEAD and ETag conditional requests are supported, security headers are set, and upstream error text is never reflected, so a token cannot leak through an error.
- Username validation before any upstream call, so junk traffic costs nothing.
- Scale admission control per instance: per IP upstream triggers capped per minute, per username capped per hour across parameter variants, and a global token bucket budget of 3,500 assumed GraphQL points per hour with 500 burst, reserve below the 5,000 point operator limit. Blocked refresh serves stale or degraded, never queues without bound. Coalesced followers do not count against limits.
- Freshness jitter plus or minus 10 percent per card, deterministic, so cards cached together do not expire together.
- Aggregate metrics and `/healthz` health endpoint with counters, stale and degraded share, budget tokens, breaker and cache state. No usernames, IPs, or token state in metrics. The GraphQL query requests `rateLimit { cost }`, real cost is recorded and any excess over the assumed cost is spent from the budget as debt.
- Public mode for thousands of users: `STATS_PUBLIC_MODE=true` sets 24 hour freshness, 7 day stale while revalidate, 1 hour negative cache, and a bounded upstream queue of 64 with 3 second timeout. Capacity maths, tiers, and costs are in `DISTRIBUTION.md`, recompute with `npm run capacity`, load proof with `npm run load-test`.

## Run locally

```bash
npm test
npm run sample -- tydavid5
npm run capacity
npm run load-test
```

Tests use mocked GitHub responses and never hit the network. The sample script runs the GraphQL path when `GITHUB_TOKEN` is set in the environment, labelled REST search otherwise, and falls back to fixture numbers if rate limited. The token is never printed.

## Deploy options

Personal deployment live on Vercel for the operator profile, public invite not open yet. Two options fit:

- Cloudflare Workers: `src/worker.js` is the entry point, web standard Request and Response, background revalidation kept alive with `waitUntil`. Best fit for a public card service.
- Vercel: `api/stats.js` is a ready adapter. Free tier works for personal use, but a popular public endpoint can hit function and bandwidth limits, which is the failure mode this project exists to avoid.

Either way, set a `GITHUB_TOKEN` platform secret at deploy time. It powers the GraphQL path and raises rate limits. The token belongs to the operator of the deployment, never to card users, never in chat, and never committed.

## Definitions, matched to github-readme-stats

Primary path is one GraphQL query in `src/github.js`, matching the incumbent source at commit d650a91: `src/fetchers/stats.js` for fetching and `src/calculateRank.js` for rank, in https://github.com/anuraghazra/github-readme-stats.

| Stat | Definition |
| --- | --- |
| Stars | Sum of stargazers over `repositories(first: 100, ownerAffiliations: OWNER, orderBy STARGAZERS DESC)`. No fork filter, forks count. First page only by default, same as their public instance. Operator opt in `FETCH_MULTI_PAGE_STARS=true` copies their exact multi page condition: continue only while every repo on the page has stars and another page exists. `exclude_repo` names are filtered from the sum |
| Commits | `contributionsCollection.totalCommitContributions`, default last year period. `restrictedContributionsCount` is not added. `commits_year=YYYY` sets the collection start to Jan 1 that year UTC. `include_all_commits=true` replaces the count with REST commit search `author:login` total, no date window, same as incumbent |
| Reviews | `contributionsCollection.totalPullRequestReviewContributions` |
| PRs | `pullRequests.totalCount`, all states |
| Issues | Open `issues.totalCount` plus closed `issues.totalCount` |
| Followers | `followers.totalCount` |
| Rank | Exact clone of `calculateRank.js`: weights stars 4, PRs 3, commits 2, issues 1, reviews 1, followers 1, total 12. Medians stars 50, commits 250, PRs 50, issues 25, reviews 2, followers 10. `include_all_commits` switches commits median to 1000. Exponential cdf `1 - 2 ** -x` for commits, PRs, issues, reviews. Log normal approximation `x / (1 + x)` for stars and followers. Percentile unrounded internally, display rounds to one decimal. Thresholds S 1, A+ 12.5, A 25, A- 37.5, B+ 50, B 62.5, B- 75, C+ 87.5, C 100, level is first threshold percentile is at or below |

Without an operator token, or if GraphQL fails, a REST search fallback runs and the response carries `x-stats-source: rest-search`. Search definitions read higher: commit search counts every indexed commit in the window, reviewed-by counts every PR reviewed. GraphQL partial data is served with `x-stats-partial: true` instead of failing the card.

## Honest limits

- Stars truncate at the top 100 owned repos by stargazers by default, matching the incumbent public instance. Their multi page operator opt in is copied behind `FETCH_MULTI_PAGE_STARS=true`.
- Coalescing, the concurrency gate, admission limiters, budget, metrics, and the circuit breaker are per instance. A global flood across many edge locations is bounded per location, not globally. The shared store and edge cache are what keep total upstream load low. Global limiting needs a Durable Object or platform rate limiting rule, not built yet.
- Effective edge locations multiply refresh demand. At 24 hour freshness and cost 1 point, 10,000 users peaks about 1,250 points per hour with one shared refresh, about 6,250 at 5 independent locations, over the 5,000 operator limit. Shared store or origin shield is required past roughly 5,600 users. 100,000 users cannot refresh daily on one operator token, that tier is GitHub Action or App installations, see `DISTRIBUTION.md`.
- GraphQL cost estimate is 1 point from query shape, instrumented to record real cost, production value still to be read before public invite. If real cost is 5, every user capacity number divides by 5.
- Cold burst is the weak path. Load test with mocked 20 ms upstream: 1,000 unique cold usernames concurrent admits 264 through gate plus bounded queue, rest degrade fast. Warm cache and viral same user paths are strong, 10,000 warm views zero upstream, 500 concurrent same user one upstream call.
- A first ever request during a GitHub outage has no stale card to serve, so it gets the degraded card until GitHub recovers.
- GraphQL needs the operator token secret at deploy. Until then only the labelled REST fallback can run live, and REST fallback costs about 6 upstream calls per refresh against admission budget.

## Why the popular card keeps going down

Checked Dec 28 2026: the public github-readme-stats deployment returns HTTP 503 DEPLOYMENT_PAUSED. The project is no longer maintained, and its README now points people to a successor or a GitHub Action. Maintainers have said the public instance lost its sponsored Vercel plan, fell back to basic limits, and gets paused when traffic exceeds them. Thousands of profiles share one operator's hosting bill and GitHub token quota, so the failure is economic as much as technical.

Alternatives people use today: GitHub Stats Extended, the maintained successor with the same parameters; static SVG generation by GitHub Action committed to the profile repo, the most reliable model with daily freshness; self-hosting with your own token; lowlighter/metrics and similar generators.

This MVP takes the self-host route, fetches with one GraphQL query matching incumbent definitions, and adds stale fallback plus a degraded card, so even a bad day upstream never shows a broken image.

## Calculation audit, Dec 28 2026

Audited line by line against incumbent commit d650a91, `src/calculateRank.js` and `src/fetchers/stats.js`. Default calculation is an exact clone: same cdf functions, medians, weights, operation order, thresholds, unrounded percentile, star pagination and fork handling, restricted commits excluded, reviews, PRs, issues, followers definitions. Golden tests in `test/rank-golden.test.js` carry the incumbent fixtures with exact percentiles and hand computed cases at every rank threshold boundary.

Intentional differences are reliability only, never calculation: edge and in memory cache with stale fallback, degraded SVG instead of an error image, GraphQL partial data served flagged `x-stats-partial` where incumbent throws, and a labelled REST search fallback when no operator token exists or GraphQL fails. The fallback cannot match GraphQL definitions exactly, commit and review search counts read higher and REST cannot order repos by stargazers, so it is labelled `x-stats-source: rest-search` and never silent. With a token set, the GraphQL path is the exact one.

## Production persistence design

The store interface in `src/store.js` is `get`, `set` with a TTL, and `delete`. The handler writes only on a fresh successful fetch, never per request, and a store failure never breaks the card.

Recommended production shape on Cloudflare Workers free tier:

1. HTTP edge cache in front, from the `cache-control` headers. Most profile views never reach the Worker.
2. Cache API store, `createCloudflareCacheStore(caches.default)`, the default in `src/worker.js`. No write quota to manage and it survives isolate restarts, but it is per data center and entries can be evicted under pressure, so a cold location can still miss.
3. Optional KV store, `createKvStore(env.STATS_KV)`, when cross region last good cards matter. KV is eventually consistent, a write can take up to about 60 seconds to be visible everywhere, which is fine for stats. Free tier limits checked Dec 28 2026 against Cloudflare docs: 100,000 reads per day, 1,000 writes per day, 1 GB storage, one write per second per key. Writes are the scarce resource, which is why the handler writes once per fresh fetch per key, at most about 4 writes per username per day at the 6 hour freshness setting. A thousand active usernames would use the whole free write budget, so KV is for a personal or small public deployment, Cache API is the default at larger scale.

Either store keeps entries for the 7 day max stale age. After that the card is treated as absent rather than served silently old.

At thousands of users KV writes bind first on the free tier: writes equal refreshes, so 1,000 users at 24 hour freshness and one location already spends the 1,000 writes per day free budget. Cache API store is the free tier default, KV or another shared store is the 10,000 user tier decision, with write cost modelled in `DISTRIBUTION.md`.

## Attribution and license

SteadyStats is MIT licensed, see `LICENSE`. The rank calculation and stat definitions intentionally match [anuraghazra/github-readme-stats](https://github.com/anuraghazra/github-readme-stats) at commit `d650a91`, so a card here reads the same as the card people already know. Credit for that calculation belongs to its authors. SteadyStats is an independent reliability focused implementation and is not endorsed by that project or by GitHub.
