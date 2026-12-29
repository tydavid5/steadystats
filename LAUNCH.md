# SteadyStats launch gates

Date: Dec 29, 2026. Name chosen: SteadyStats. Status: local launch assets ready, nothing posted, no public repo created, no new deploy.

## Positioning

Problem in one sentence: profile stats cards go blank when a shared free host pauses, and every profile using that host shows a broken image.

SteadyStats keeps the familiar calculation, then protects the card with hard caching, last good card fallback, a degraded card instead of a broken image, an audit proof page, and a GitHub Action version with no hosted dependency.

Credit line everywhere: calculation and definitions match anuraghazra/github-readme-stats at commit d650a91. Independent project, not endorsed by that project or GitHub.

## Done locally

- [x] Name applied in README, package metadata, landing page, audit page, Action metadata.
- [x] MIT LICENSE, attribution section in README and audit page.
- [x] Generator page `public/index.html`: username, live preview, copy Markdown, copy HTML, audit link, neutral repo link.
- [x] Audit proof page `public/audit.html` plus `/api/audit` JSON: inputs, weights, medians, rank, source, partial flag, formula version, computed time.
- [x] GitHub Action `action.yml` plus `action/index.mjs`: generates committed SVG, inputs username, token, output-path, include-all-commits.
- [x] Workflow example in README with daily schedule and contents write only.
- [x] Issue templates, CONTRIBUTING, SECURITY.
- [x] Tests pass locally, including audit, Action generation, launch assets.

## Repo readiness checklist, owner approval needed

Repo name: `steadystats`. Description: GitHub profile stats cards that never go blank. Exact familiar calculation, stale fallback, audit proof, and a GitHub Action version.

Topics: `github-profile-readme`, `profile-readme`, `github-readme`, `stats-card`, `svg`, `github-action`, `readme`, `profile`.

Before creating or pushing:
- [ ] 5 approves public repo creation under tydavid5.
- [ ] Confirm `tydavid5/steadystats` name is free at creation time.
- [ ] Enable Discussions, create Announcements and Show and tell categories.
- [ ] Add social preview image, logo steady line on dark green, 1280 by 640.
- [ ] Add CI workflow running `npm test` on push and pull request. Workflow files need browser or owner push route if connector lacks workflow permission.
- [ ] Pin repo on profile only after public launch, swap one pin by 5 choice.
- [ ] Tag `v1.0.0`, move floating `v1` tag each release.
- [ ] Marketplace: accept Developer Agreement, 2FA enabled, draft release, tick Marketplace, primary category Utilities or Code quality as available, verify name SteadyStats is unique in Marketplace at publish time.

## Owner steps that block public invite

1. Cloudflare account: create or confirm account, deploy Worker public mode, set `GITHUB_TOKEN` secret there, verify zone cache behaviour, read real GraphQL cost from metrics.
2. GitHub 2FA: enable before Marketplace release and before Jan 15, 2027 account deadline.
3. Repo creation approval: public repo, Discussions, topics, description, social preview.
4. Domain decision: landing currently uses deployment origin for snippets. Buy or connect domain only with exact cost approval, zero spend default.
5. Soft launch list: 10 named developers 5 knows or has interacted with, no mass DM.

## Star and user funnel

Landing generator is the funnel, not the repo alone.

1. Visitor lands from repo, dev.to, Reddit, X, awesome list, or Marketplace.
2. Enters username, sees own card in seconds, no signup.
3. Copies Markdown or HTML, or copies Action workflow for zero hosted dependency.
4. Audit link answers count disputes before support.
5. Neutral repo link sits beside snippet copy, no star ask, never gate the card behind a star.
6. Repo README repeats generator link, Action snippet, audit proof, limits, attribution.
7. Profile README of 5 uses SteadyStats and links repo in Featured work only after launch gates pass.

Funnel metrics, privacy first:
- Aggregate only: generator views, snippet copy clicks if measured client side with no username stored, card requests, distinct usernames hashed or counted in aggregate, cache hit share, stale share, degraded share, upstream points per hour, error share.
- No usernames, IPs, tokens, or referrer paths in stored metrics. Referrer domain aggregate only.
- Weekly: stars, forks, Marketplace installs if shown, hosted distinct usernames, Action workflow copies if measurable, installs still live after 7 and 30 days from soft launch list, count disputes, support issues.
- Incident gates: stale or degraded over 5 percent in a day, GitHub points over 3,500 per hour sustained, Cloudflare requests over 70 percent free cap for 3 days.

## Channel rules verified Dec 29, 2026

### Own repo Discussions, first

Legitimate home for announcement, feedback, show and tell. No external rule risk. Draft below.

### GitHub Community Discussions, careful

Self promotion and star requests are not allowed in Community Discussions. A maintainer reply in discussion 179063 says showcase on profile or repo README instead. The profile showcase thread 121833 asked people to keep showcasing contained to comments in that thread. Route: only comment inside a live showcase thread if it is still open and on topic, screenshot of 5 profile, one line naming SteadyStats as the card used, no star ask, no repeated posting. Safer to skip until soft launch proof exists.
Links: https://github.com/orgs/community/discussions/179063 and https://github.com/orgs/community/discussions/121833

### Awesome lists, one PR at a time

- abhisheknaiidu/awesome-github-profile-readme: Tools section, individual PR per suggestion, capital name, spelling, trailing whitespace trimmed, objective one line. Link: https://github.com/abhisheknaiidu/awesome-github-profile-readme
- sdras/awesome-actions: end of relevant category, short description ideally one line, search duplicates first, no bold or italics, individual PR, Title Case, useful PR title, commit body contains repo link. Link: https://github.com/sdras/awesome-actions
- haidang666/awesome-tool-for-readme-profile: read CONTRIBUTING first, live demo required, entry tagged Hosted API or GitHub Action. Earlier plan gate 50 stars and 3 months or maintainer exception, recheck CONTRIBUTING at submission time before opening. Link: https://github.com/haidang666/awesome-tool-for-readme-profile
- rzashakeri/beautify-github-profile: candidate only after reading its contributing rules live at submission time.

Draft entry line: SteadyStats - GitHub profile stats card with exact familiar calculation, stale fallback, audit proof, and a GitHub Action version.

Awesome PR body draft:
I built SteadyStats after my own profile card broke when the shared host paused. It keeps the familiar calculation and definitions, with attribution, and adds last good card fallback, a degraded card instead of a broken image, an audit page showing every input, and a GitHub Action version that commits the SVG to the user repo. Live demo and generator are in the repo README. Happy to adjust placement or wording.

### dev.to, showdev

Rules: showdev is for showing projects and launching products, community driven, not overly corporate or salesy. Terms require substantial content, not primarily promotion or backlinks. AI assisted articles must disclose AI help and must not promote own business or product, so 5 writes the launch post himself in his own words. Draft below is an outline for his rewrite, not copy paste if AI help would trigger disclosure and promotion conflict.
Links: https://dev.to/t/showdev and https://dev.to/guidelines-for-ai-assisted-articles-on-dev

### Reddit

- r/coolgithubprojects: GitHub hosted projects only, link repo not landing page, repost only with new features after 6 months.
- r/SideProject: built for sharing projects, title format Project name, dash, short description.
- r/opensource: open source only, promotional flair, keep own promotion roughly one tenth of activity, link repo.
- r/webdev: Showoff Saturday only, correct flair, no commercial promotion.
Recheck sidebar and pinned posts on posting day, one subreddit per day, different text each, disclose I built this in first lines, no AI written post where subreddit bans it, 5 writes final text.
Links: https://www.reddit.com/r/coolgithubprojects/ https://www.reddit.com/r/SideProject/ https://www.reddit.com/r/opensource/ https://www.reddit.com/r/webdev/

### X

Own account post is legitimate. Short demo, broken profile to fixed profile, link repo or generator, ask feedback on count definitions. No tagging large accounts, no replies under competitor posts, no star begging. Draft below.

### Product Hunt, later

Only after generator major version and audience ready. Personal account, maker comment, ask for feedback and comments, never ask or incentivize upvotes, no mass messages, no fake accounts. Draft maker comment below for later.
Link: https://www.producthunt.com/

### Never

- No pitch in incumbent complaint threads anuraghazra/github-readme-stats issues 4737, 4798, 3851.
- No PR replacing incumbent implementation.
- No token pooling, no extra accounts for quota, no asking stars in GitHub Community, no upvote asks anywhere.

## Drafts for 5 approval, plain voice

### Own repo Discussions announcement

Title: SteadyStats is live, profile cards that never go blank

My GitHub profile card broke when the shared host behind the popular stats card paused. The calculation was fine. The hosting shape was the problem.

So I built SteadyStats. It uses the familiar calculation and definitions, with credit to anuraghazra/github-readme-stats, and adds the parts I wanted as a user. Hard caching. Last good card served when GitHub is unreachable. A readable degraded card instead of a broken image. An audit page showing every input behind your rank. And a GitHub Action version that commits the SVG to your own profile repo, so no shared host can pause it.

Try the generator, copy the snippet, then check the audit page for your username. If a count looks wrong, tell me which one and what you expected. That feedback is the useful part right now.

### GitHub Community showcase comment, only if thread live and on topic

This is my profile right now. I rebuilt the stats card part after the shared host pause broke it, so the card on my profile is SteadyStats, with stale fallback and an audit page behind it. Happy to answer how the caching works if useful.

No link unless thread rules clearly allow it, no star ask.

### dev.to outline for 5 to write himself

Title shape: My GitHub profile card kept breaking, so I built one that serves the last good card

Sections: the broken profile moment, why shared free hosts pause, exact calculation audit, stale fallback design, audit proof page, GitHub Action escape hatch, honest limits, try it and tell me which count looks wrong. Tags showdev, github, opensource only if tag rules allow project post, webdev. Full post on dev.to, one repo link, no sales tone.

### Reddit r/coolgithubprojects draft

Title: SteadyStats - GitHub profile stats card that serves the last good card instead of going blank

I built this after my profile card broke when the shared host paused. SteadyStats keeps the familiar stats calculation and definitions, with attribution, and adds hard caching, stale fallback, a degraded card instead of a broken image, and an audit page showing every input behind the rank.

There is also a GitHub Action version that generates the SVG inside your own profile repo on a schedule, so there is no hosted dependency at all.

Repo link only, per subreddit shape. I want feedback on one thing: do the count definitions match what you expect, especially reviews and commits? The audit page shows the inputs if yours looks off.

### Reddit r/SideProject draft

Title: SteadyStats - profile stats cards that never go blank

I built this because my own GitHub profile showed a broken image when the popular stats host paused. The maths was not the problem. One shared free deployment carrying thousands of profiles was.

SteadyStats keeps the familiar calculation, caches hard, serves the last good card when GitHub fails, and shows a readable degraded card instead of a broken icon. There is an audit page for every username and a GitHub Action version if you want zero hosted dependency.

Feedback wanted on count definitions and whether the generator copy flow is clear.

### X post draft

My GitHub profile card broke when the shared host paused.

So I built SteadyStats. Same familiar calculation, hard caching, last good card fallback, audit page for every count, and a GitHub Action version with no hosted dependency.

Try your username and tell me which count looks wrong.

Attach demo GIF or screenshot, link generator or repo in reply if link reach is a concern, max 3 hashtags.

### Product Hunt maker comment, later

Hi, I am 5. I built SteadyStats after my GitHub profile card went blank when the shared host behind the popular stats card paused.

SteadyStats keeps the familiar calculation, then protects it. Hard caching, last good card fallback, degraded card instead of a broken image, audit proof for every input, and a GitHub Action version that commits the SVG to your own repo.

It is for developers who want a profile card they do not have to babysit. Feedback I want: does the audit page explain your rank clearly, and would you pick hosted card or Action version?

No upvote ask anywhere.

## Launch sequence

1. Owner gates: repo approval, Cloudflare deploy, token secret, 2FA, social preview, CI.
2. Soft launch 10 users, hosted or Action, track retention and count disputes 7 days.
3. Own repo Discussions announcement, Marketplace release if gates pass.
4. One awesome list PR, wait for maintainer signal before next.
5. dev.to post written by 5, X demo same week, Reddit one subreddit per day with different text.
6. Product Hunt later only with generator audience and feedback base.
7. Weekly metrics review, capacity triggers in DISTRIBUTION.md decide scale moves.

## Remaining gates summary

Done: name, license, attribution, generator, audit, Action, workflow example, templates, drafts, channel rules, funnel, metrics plan.
Remaining owner: public repo approval and creation, Cloudflare account and deploy, token secret on Cloudflare, 2FA, Marketplace agreement, domain spend decision, soft launch invites, final wording approval for every post.
