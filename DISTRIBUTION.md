# Distribution plan, GitHub stats card

Date: Dec 29, 2026. Status: personal deployment live on Vercel, exact incumbent calculation, stale and degraded fallback. No public launch yet.

## Verdict

Do not launch as another stats card. Launch as the card that never goes blank, with verifiable exact calculation. The opening is reliability, not themes.

Crowding warning: incumbent outage created a replacement rush. GitHub Stats Extended already has about 1,916 stars and 12,624 code hits for its domain. GitShine and other drop in replacements are live. A generic card blends in.

Positioning, one named fear and one protection:

- Fear: profile shows a broken image when a shared free host pauses.
- Protection: last good card served stale, degraded card instead of broken image, calculation inputs auditable.
- Tagline: GitHub stats cards that never go blank.

Name chosen Dec 29 2026: SteadyStats. Blankproof was the earlier recommendation, 5 chose SteadyStats for clarity. Singular health neighbour steadystat.app exists, check trademark before paid or domain commitment. Reject ProfilePulse and UptimeCard, direct collisions. Domain and trademark still need registrar and legal checks before purchase or public brand commitment. Search absence is not availability proof.

## Competitor facts that shape the plan

| Competitor | Scale Dec 29 2026 | Lesson |
|---|---|---|
| anuraghazra/github-readme-stats | 79,843 stars, 38,333 forks, about 340,992 code hits, deprecation notice Jun 30 2026 | One line embed won. Shared free host and token pool broke it |
| stats-organization/github-stats-extended | 1,916 stars, 884 forks, about 12,624 code hits, active Dec 25 2026 | Successor to beat. Drop in domain swap, same parameters, card wizard, sibling Action 342 stars |
| lowlighter/metrics | 17,574 stars, 2,324 forks | Action generating committed SVG is durable model. Hosted instance explicitly not guaranteed |
| ryo-ma/github-profile-trophy | 6,703 stars, hosted endpoint disabled | Second proof shared free hosting dies |
| DenverCoder1/github-readme-streak-stats | 7,230 stars, active, hosted best effort, Action option | Hosted plus Action is expected shape |
| GitShine | No public repo found, about 102 code hits, SEO comparison content | Outage search and share pages drive discovery |

All listed competitors MIT. Exact calculation alone is not unique. Extended already caches and precomputes. Differentiation must be proof: public audit page per username showing inputs, formula version, source, computed time, stale age.

Claim discipline: do not claim incumbent is down today without live check that minute. Safe claim: unmaintained, public instance best effort, repeated pauses broke profiles. Sources conflict in December 2026, paused early December, one comparison says answering again Dec 17.

## Phase 0, launch readiness, days 1 to 2

Repo:
- Pick name, Blankproof recommended.
- Add MIT LICENSE, attribution section crediting anuraghazra/github-readme-stats for calculation definitions and rank formula, link source commit. Attribution failure was most upvoted complaint in incumbent thread 4737. Never imply original authors endorse this.
- Remove private true from package.json if publishing package metadata, update README deployed status, live demo, one line snippet, self host instructions, limits, honest stale behaviour.
- Topics: github-profile-readme, profile-readme, github-readme, stats-card, svg, github-action.
- CI badge, tests, security note token handling, issue templates, contributing note.
- Screenshot and short demo GIF, broken profile to fixed profile, phone checked.

Product:
- Demo generator landing page: enter username, live card, copy markdown, copy HTML, audit link. No signup.
- Audit page: stars, commits, PRs, issues, reviews, followers, percentile, formula weights, source GraphQL or fallback, computed at, stale age. This is proof page and share page.
- Drop in compatibility: accept incumbent parameter names where feasible, username, show_icons, theme basics, hide, include_all_commits, commits_year, exclude_repo. Domain swap migration is table stakes against Extended.
- Languages card or clear roadmap note, profile currently has broken incumbent languages card beside ours.
- Status endpoint and public uptime note, error rate, stale share, last incident. Do not promise 100 percent uptime.

Trust gates before public invite:
- 2FA on tydavid5 before Marketplace release, required for publishing, deadline Jan 15 2027 in memory.
- Measure GraphQL points cost per query with rateLimit cost field. Instrumented in code Dec 29, read production value before public invite.
- Benchmark p95 CPU on Cloudflare Worker hit and miss paths.
- Load test cache bust attempts, enumeration, variant keys.

## Phase 1, capacity and abuse, before soft launch

Current Vercel Hobby is personal scale only. Limits: 1M CDN requests per month, 1M function invocations, no paid overage, cap can pause deployment. That repeats incumbent failure.

Cloudflare Workers Free: 100,000 requests per day, 10 ms CPU per invocation. Paid: $5 per month minimum, 10M requests included. Cache hits still count as requests on both platforms in relevant paths, cache mainly protects CPU and GitHub quota.

GitHub token: 5,000 GraphQL points per hour per user token. Points are not calls, measure cost. Multiple own tokens share same budget. Pooling other people tokens to exceed limits is against GitHub terms. Do not create accounts for quota.

Capacity rules:
- Public freshness 12 to 24 hours, not 6. Stats do not need 6 hour freshness. This multiplies token capacity 2 to 4 times.
- Allowlist first, hard cap distinct usernames per day.
- Per IP and per username edge rate limits.
- Global upstream token bucket, reserve stop refresh at 70 percent hourly points, serve stale past reserve.
- Cap variant keys exclude_repo, commits_year, include_all_commits on public tier, or longer freshness for variants.
- Enumeration signals: many distinct usernames from few IPs, high negative cache share, high degraded share. Response longer negative cache and stale, never more upstream calls.
- Alerts: views per day, invocations per day, GitHub points per hour, stale or degraded share.

Migration triggers, act at 70 percent for 3 days in rolling week:
- Vercel over 700,000 CDN requests per month or 23,000 views per day run rate: move Cloudflare.
- Cloudflare Free over 70,000 requests per day: Workers Paid $5 or true CDN cache verified.
- p95 CPU over 7 ms: optimize hit path or paid.
- GitHub over 3,500 points per hour sustained: lengthen freshness, allowlist cap, then GitHub App installations or Action route.
- Stale or degraded over 5 percent responses in a day: incident.
- Any commercial use: leave Vercel Hobby regardless.

## Capacity model, thousands of users

Recompute every number here with `npm run capacity`. Model code is
`src/scale.js`, assumptions are inputs, not constants buried in prose.

Base assumptions, deliberately harsh:

- 20 card views per user per day, every user active every day, one
  parameter variant per user, SVG about 2 KB.
- GraphQL cost 1 point per refresh. Query shape estimate: three
  connections resolved once each, repositories first 100,
  repositoriesContributedTo first 1, pullRequests first 1, aggregate
  3 requests, divided by 100, rounded, minimum 1 point by GitHub
  formula. The query now requests `rateLimit { cost }` and the
  handler records real cost in metrics and spends any excess over
  the assumed cost from the budget as debt, so a wrong estimate
  self corrects in production. Sensitivity below covers cost 2 and 5.
- Peak hour refresh demand is 3 times average hour. Freshness jitter
  plus or minus 10 percent per card spreads expiry, queue refresh
  spreads it further at scale.
- Effective edge locations is the multiplier that decides survival.
  1 means one shared store or origin shield refreshes each card once
  per freshness window. 5 means per data center cache with a global
  audience. 20 is the sensitivity case. Views do not drive upstream
  cost, distinct usernames times locations divided by freshness does.

Refresh demand, cost 1 point:

| Users | Freshness | Locations | Views/day | Refresh/day | Points/hr avg | Points/hr peak |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 6h | 1 | 20,000 | 4,000 | 167 | 500 |
| 1,000 | 24h | 1 | 20,000 | 1,000 | 42 | 125 |
| 1,000 | 24h | 5 | 20,000 | 5,000 | 208 | 625 |
| 1,000 | 24h | 20 | 20,000 | 20,000 | 833 | 2,500 |
| 10,000 | 6h | 1 | 200,000 | 40,000 | 1,667 | 5,000 |
| 10,000 | 24h | 1 | 200,000 | 10,000 | 417 | 1,250 |
| 10,000 | 24h | 5 | 200,000 | 50,000 | 2,083 | 6,250 |
| 10,000 | 24h | 20 | 200,000 | 200,000 | 8,333 | 25,000 |
| 100,000 | 24h | 1 | 2,000,000 | 100,000 | 4,167 | 12,500 |
| 100,000 | 72h | 1 | 2,000,000 | 33,333 | 1,389 | 4,167 |

Operator budget is 5,000 GraphQL points per hour per user, all own
tokens share it. Reserve stop is 3,500 points per hour sustained.
Read the table against that: 1,000 users fits every shape. 10,000
users fits at 24 hour freshness with a shared store, fails peak at
5 locations, fails at 6 hour freshness even with one location.
100,000 users does not fit one operator token at any daily
freshness, 72 hour freshness still peaks 4,167.

Max users inside the 3,500 reserve, peak factor 3, cost 1:
6h freshness 7,000 at 1 location, 1,400 at 5, 350 at 20.
24h freshness 28,000 at 1, 5,600 at 5, 1,400 at 20.
72h freshness 84,000 at 1, 16,800 at 5, 4,200 at 20.
If real cost is 2 points, halve every number. At 5 points, divide
by 5, and 10,000 users at 24h and 5 locations peaks 31,250 points
per hour. Measuring real cost is therefore a launch gate, now
instrumented in code, still to be read from production metrics.

Secondary GitHub limits also bind: 100 concurrent requests shared
REST plus GraphQL, 2,000 GraphQL points per minute, 60 seconds
GraphQL CPU per minute. Concurrency gate 8 per instance plus
bounded queue keeps us far under the concurrent cap per instance,
global concurrency is locations times gate, watch it past 12
active locations.

### Platform limits against the model

Cloudflare Workers Free: 100,000 requests per day, 10 ms CPU per
invocation, KV 100,000 reads and 1,000 writes per day. At 20 views
per user, 1,000 users is 20,000 views per day and fits requests,
but KV writes equal refreshes, 1,000 per day at 24h and 1 location
already spends the whole free write budget, 5 locations needs
5,000. Free tier is therefore Cache API store, not KV, and only to
about 1,000 users, or 5,000 users if a zone cache rule keeps hits
from invoking the Worker. Verify hit invocation behaviour on the
actual zone before claiming it.

Cloudflare Workers Paid: $5 per month minimum, 10M requests and
30M CPU ms included, then $0.30 per million requests, $0.02 per
million CPU ms, KV reads $0.50 per million past 10M, KV writes $5
per million past 1M. Model cost at 2 ms CPU per request: 1,000 and
10,000 users $5 per month either way. 100,000 users $31.80 per
month if the Worker runs on every view, $15 if it runs on origin
requests only, KV writes are most of the remainder. Dropping KV for
Cache API or R2 at that tier cuts most of the $15.

Vercel Hobby: 1M CDN requests, 1M function invocations, 100 GB
transfer, 4 CPU hours per month, no paid overage, cap can pause the
deployment about 30 days, non commercial only. 1,000 users at 20
views is 600,000 CDN requests and about 1.2 GB per month, fits.
10,000 users is 6M CDN requests, does not fit. 100,000 users is
60M requests and about 123 GB, does not fit Hobby or cheap Pro
shape. Vercel stays personal deployment only.

Bandwidth is not the bottleneck on Cloudflare, no egress charge.
On Vercel it binds near 80,000 users at base assumptions.

### Architecture by tier

1,000 users, hosted: Cloudflare Worker, public mode 24h freshness,
7 day stale while revalidate, 1h negative cache, Cache API store,
admission control on, health endpoint watched. Zero to $5 per
month. GitHub points peak 125 to 625 depending locations. This
tier is ready in code now, needs deploy and allowlist removal gate.

10,000 users, hosted with shared store: the shared store is the
product. One logical refresh per card per day across all locations,
through KV, D1, R2, or tiered cache with origin shield, plus
background queue refresh spread across the day at budget rate
instead of view triggered expiry. Peak then approaches average,
417 points per hour, not 1,250. Workers Paid $5. Action version
offered to everyone, hosted is convenience. Without shared store
this tier fails peak at 5 locations, do not invite past about
5,600 users on per location cache.

100,000 users, offload or installations: one operator token cannot
refresh 100,000 cards daily inside reserve, full cycle at 3,500
points per hour takes about 29 hours at cost 1. Three honest
routes, pick by user friction. Static GitHub Action is default,
each user repo token, 1,000 GraphQL points per hour per repository
in Actions, daily commit, zero operator upstream, GitHub serves
the SVG. GitHub App installations give 5,000 points per hour per
installation, user installs once, hosted card stays fresh, more
trust and permission surface to earn. Hosted long freshness 72h
plus queue precompute fits points average but peaks 4,167 and
stats read 3 days old, acceptable only if labelled. Mixing is
fine: Action for scale, hosted for trial, App for power users.

Precompute queue design at 10k plus: scheduler enqueues cards
expiring in next window, jittered, priority by recent views,
worker drains at token bucket rate 3,500 points per hour, stale
served while queued, degraded only for never seen users. View path
never waits on GitHub except first ever view. Queue depth, oldest
queued age, and budget tokens are the three operator gauges.

Token rules, no exceptions: multiple tokens on one operator account
share the same 5,000 points, creating accounts or pooling other
people tokens to exceed limits breaks GitHub terms and risks the
integration. Legitimate scale is installations, Actions, longer
freshness, or fewer refreshes, never more identities.

### Implemented locally Dec 29 2026

- Public mode config: `STATS_PUBLIC_MODE=true` sets 24h freshness,
  7 day stale while revalidate, 1h negative cache, bounded queue
  64 with 3 second timeout. Env overrides clamped.
- Admission control per instance: per IP 30 upstream triggers per
  minute, per username 12 per hour across variants, global token
  bucket 3,500 points per hour refill, 500 burst. Blocked refresh
  serves stale or degraded SVG 200 with retry-after, never queues
  without bound, never calls upstream. Coalesced followers do not
  count against limits.
- Freshness jitter plus or minus 10 percent deterministic per card.
- Metrics counters and `/healthz` aggregate snapshot, no usernames,
  IPs, or token state. GraphQL real cost captured per refresh.
- Last good store bound raised to 5,000 entries, 16 MB per instance.
- Load test `npm run load-test`, mocked upstream: warm 1,000 users
  10,000 views all fresh, zero upstream calls. Viral 500 concurrent
  same username coalesces to 1 upstream call. Enumeration 200
  missing usernames second pass all negative cached, zero upstream.
  Cold 1,000 unique concurrent at 20 ms upstream latency admits 264
  through gate 8 plus queue 256, rest degrade fast, p95 about
  580 ms for admitted queue. That cold burst shape is why queue
  precompute and stale exist, first view stampede is the weak path.
- Tests 71 pass including capacity maths, limiters, budget, queue,
  metrics privacy, public config clamping.

Still not done, launch gates: deploy Worker, verify zone cache hit
invocation, read real GraphQL cost from production metrics, global
limiter via Durable Object or platform rules if abuse crosses
locations, shared store choice at 10k, Action version, alerts on
degraded share and budget tokens.


## Phase 2, Action version, days 2 to 4

Build thin GitHub Action generating SVG into user profile repo on schedule. This is main distribution asset and reliability story.

Marketplace requirements:
- Public repo, single action.yml at root, unique name, branding Feather icon and allowed color.
- Owner accepts Marketplace Developer Agreement, 2FA enabled.
- Publish by drafting release, tick Marketplace, choose category.
- Actions free to list, immediate, no GitHub review if requirements met. No pricing for Actions.
- README copy paste workflow, minimal permissions contents write, token explanation, floating major tag v1 moved each release.

Action defaults: daily schedule, commit only when SVG changes, audit JSON beside SVG optional, no hosted dependency. Hosted card remains convenience tier.

## Phase 3, soft launch, 10 users, days 4 to 7

Goal proof, not stars. Invite 10 developers personally, mix profile heavy users, open source contributors, one or two maintainers. No mass DM.

Each user gets:
- One line hosted snippet or Action workflow.
- Audit link for their username.
- Ask: does count match your expectation, where does it differ, would you keep it for 30 days.
- Record install time, friction, count disputes, broken render, cache delay.

Success gates before public launch:
- 10 installs, at least 7 still live after 7 days.
- Zero broken image reports.
- Count dispute rate explained by definitions, audit page resolves without support.
- Stale or degraded share under 1 percent normal traffic.
- GitHub points per query measured, capacity table updated with real cost and locations.
- One testimonial quote with permission, one screenshot profile not ours.

If gates fail, fix product, do not launch louder.

## Phase 4, public launch sequence, week 2

Order matters. Durable intent channels first, social last.

1. Marketplace Action release. Verify listing, fresh test repo copy paste workflow.
2. Awesome list PR, one at a time:
   - abhisheknaiidu/awesome-github-profile-readme, 32,040 stars, Tools section, individual PR, objective one line. Merge may be slow, 826 open issues at check.
   - sdras/awesome-actions if Action exists, exact format, useful PR title, end of category, no bold or italics.
   - rzashakeri/beautify-github-profile, 12,657 stars, read contributing first.
   - haidang666/awesome-tool-for-readme-profile only after 50 stars and 3 months or maintainer exception, live demo required, tag Hosted API or GitHub Action.
3. dev.to showdev post written by 5 himself. Problem, outage timeline dated, architecture, snippet, limits, one link. Tags showdev, opensource, github, webdev. AI assisted promotion rules mean his own words.
4. X demo post, short recording broken to fixed, thread how it works, link repo or dev.to, max 3 hashtags, no tagging large accounts, no replies under competitor posts.
5. Reddit only with prior participation, one sub per day, different text: r/coolgithubprojects first, r/SideProject next, disclose I built this first lines, ask specific feedback. r/opensource promotional flair, r/webdev Showoff Saturday only.
6. Product Hunt later for generator UI major version, only with audience ready to visit and comment, never ask upvotes. Weak fit for README card alone.
7. Hacker News Show HN last, only non trivial tryable under minute, 5 writes all text himself, account history first, technical angle Action plus caching plus rate limits. High flag and scrutiny risk.

Post outlines, not drafts to copy blindly:
- dev.to title shape: My GitHub profile card kept breaking, so I built one that serves the last good card. Sections pain, why shared hosts pause, exact calculation audit, stale fallback design, Action version, limits, try it.
- X shape: profile screenshot, one sentence fear, one sentence protection, demo GIF, audit link, ask what count looks wrong on yours.
- Reddit shape: I built this, problem, how it works, what is different from Extended, limits, feedback ask on count definitions.
- Awesome PR shape: one objective line, difference from listed tools in PR body, live demo own profile.

## Upstream etiquette

Do not pitch in incumbent complaint threads:
- anuraghazra/github-readme-stats issue 4737, 4798, 3851. Prior alternative pitch in 4737 drew heavy downvotes, attribution complaint drew 61 thumbs up.
- Zero pitch comments. If direct question ever answered, disclose maker, link once, credit original, never repeat across threads. Safer skip all.
- No PR replacing incumbent implementation. Unmaintained project, takeover perception, will not land.
- Later upstream move: small reliability issue or PR offering stale fallback idea, or successor Extended issue with audit page proposal, only after our proof exists. Respect maintainer direction.
- Credit calculation origin everywhere README, landing, launch posts.

## Metrics

Weekly dashboard, one table:
- Stars, forks, watchers, Marketplace installs if available.
- Hosted distinct usernames, views per day, cache hit rate, invocations.
- GitHub points per hour, cost per query, refresh count, locations multiplier estimate.
- Error rate, stale share, degraded share, p95 latency, p95 CPU.
- Installs still live after 7 and 30 days, count disputes, support issues.
- Referrers: awesome lists, Marketplace, dev.to, X, Reddit, search.
- Cost per 1,000 views, cost per active username.

Targets first 30 days, honest:
- 10 soft users, 7 retained.
- 50 stars gate for haidang list, not vanity target alone.
- 100 hosted usernames max until capacity measured.
- Zero broken image, stale or degraded under 1 percent normal.
- One awesome list merged or pending with maintainer engagement.
- Action installs from strangers, at least 5.

## Risks

- Clone perception: exact calculation and similar card can read copy. Mitigate attribution, distinct name SteadyStats, audit proof, reliability architecture, Action model, no copied branding themes text.
- Trademark: do not use GitHub in product name as brand, descriptive use only. Check name trademark before merch, paid tier, domain purchase.
- Token abuse and enumeration can burn quota and pause service. Allowlist, caps, stale reserve.
- Vercel Hobby commercial restriction and pause cap. Move Cloudflare before public scale or revenue.
- Count disputes: reviews and commits definitions narrow. Audit page must explain before user complains.
- Maintainer backlash if launch looks opportunistic during outage. No complaint thread pitch, credit original, dated claims only.
- Support burden: every profile owner expects instant freshness. Set freshness expectation in snippet docs.
- Security: token secret only platform, never user token collection on hosted tier. Action uses user repo token with minimal permissions.

## First 7 days checklist

Day 1: SteadyStats chosen, license attribution, README live status, generator and audit page spec, measure GraphQL cost.
Day 2: Cloudflare Worker deploy behind allowlist, public freshness 12 to 24 hours, alerts, load and abuse test.
Day 3: Action version, fresh repo test, Marketplace listing prep, 2FA.
Day 4: invite 10 soft users, hosted or Action, track installs and disputes.
Day 5: fix friction, screenshot and GIF, dev.to draft in 5 words, awesome PR draft.
Day 6: Marketplace release if gates pass, awesome PR one list.
Day 7: review metrics, decide public launch or another soft week. No Product Hunt or Hacker News yet.
