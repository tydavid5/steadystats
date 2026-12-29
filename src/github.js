// GitHub data fetching with an injectable fetch so tests never hit the
// network.
//
// Primary path: one GraphQL query matching github-readme-stats
// definitions exactly (src/fetchers/stats.js in that repo):
// - stars: sum of stargazers over repositories(first: 100,
//   ownerAffiliations: OWNER, orderBy STARGAZERS DESC). No fork filter.
//   First page only on the public instance because multi page fetching
//   is disabled there for rate limits; the operator opt in
//   FETCH_MULTI_PAGE_STARS mode is copied exactly below.
// - exclude_repo names are filtered from the stars sum, same as the
//   incumbent exclude_repo parameter plus operator exclude list.
// - include_all_commits replaces the commits count with REST commit
//   search author:login total_count and switches the rank commits
//   median to 1000, same as the incumbent variant.
// - commits_year sets contributionsCollection from Jan 1 that year.
// - commits: contributionsCollection.totalCommitContributions, default
//   period (last year). restrictedContributionsCount is NOT added.
// - reviews: contributionsCollection.totalPullRequestReviewContributions.
// - PRs: pullRequests.totalCount. Issues: open plus closed totalCount.
// - followers: followers.totalCount.
// GraphQL needs an operator token, read only from the explicit option
// the adapter passes from its platform secret environment variable.
// Without a token, or if GraphQL fails, the REST search fallback runs
// and the result is labelled source: "rest-search" because its commit
// and review definitions read higher.

const API = "https://api.github.com";

// Bounded upstream policy defaults. Every request has a timeout, one
// bounded retry for transient failures, and rate limits never retry.
export const UPSTREAM_DEFAULTS = {
  timeoutMs: 5000,
  retries: 1,
  retryBaseMs: 250,
  maxGraphQLPages: 10,
};

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function headerValue(res, name) {
  try { return res.headers?.get?.(name) ?? null; } catch { return null; }
}

function retryAfterSeconds(res) {
  const raw = headerValue(res, "retry-after");
  if (raw && /^\d+$/.test(raw.trim())) return Math.min(3600, Number(raw.trim()));
  const reset = Number(headerValue(res, "x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) {
    return Math.max(0, Math.min(3600, Math.ceil(reset - Date.now() / 1000)));
  }
  return undefined;
}

function upstreamError(status, res) {
  const err = new Error(`GitHub upstream ${status}`);
  err.status = status;
  err.rateLimited = status === 403 || status === 429;
  err.notFound = status === 404;
  if (err.rateLimited) err.retryAfterSeconds = retryAfterSeconds(res);
  return err;
}

function isTransient(err) {
  if (err?.code === "TIMEOUT") return true;
  if (err?.rateLimited || err?.notFound) return false;
  if (typeof err?.status === "number") return [502, 503, 504].includes(err.status);
  return true; // network failure before any response
}

// One bounded fetch: AbortController plus a race, because a fetch
// implementation may ignore the signal. Error messages never carry
// the URL, headers, or token.
export async function fetchWithPolicy(fetchFn, url, init = {}, policy = {}) {
  const timeoutMs = policy.timeoutMs ?? UPSTREAM_DEFAULTS.timeoutMs;
  const retries = Math.max(0, Math.min(2, policy.retries ?? UPSTREAM_DEFAULTS.retries));
  const sleep = policy.sleep ?? defaultSleep;
  const random = policy.random ?? Math.random;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) {
      const backoff = (policy.retryBaseMs ?? UPSTREAM_DEFAULTS.retryBaseMs) * 2 ** (attempt - 1);
      await sleep(backoff + Math.floor(random() * 100));
    }
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          const err = new Error("GitHub upstream timed out");
          err.code = "TIMEOUT";
          reject(err);
        }, timeoutMs);
      });
      const res = await Promise.race([
        Promise.resolve().then(() => fetchFn(url, { ...init, signal: controller.signal })),
        timeout,
      ]);
      if (!res || typeof res.ok !== "boolean") throw new Error("GitHub upstream bad response");
      if (!res.ok) throw upstreamError(res.status, res);
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !isTransient(err)) throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    const err = new Error("GitHub upstream invalid JSON");
    err.code = "BAD_JSON";
    throw err;
  }
}

const GRAPHQL_REPOS_FIELD = `
  repositories(first: 100, ownerAffiliations: OWNER, orderBy: {direction: DESC, field: STARGAZERS}, after: $after) {
    totalCount
    nodes {
      name
      stargazers {
        totalCount
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
`;

export const GRAPHQL_REPOS_QUERY = `
  query userInfo($login: String!, $after: String) {
    user(login: $login) {
      ${GRAPHQL_REPOS_FIELD}
    }
  }
`;

export const GRAPHQL_QUERY = `
  query userInfo($login: String!, $after: String, $startTime: DateTime = null) {
    rateLimit {
      cost
      remaining
      resetAt
    }
    user(login: $login) {
      name
      login
      commits: contributionsCollection (from: $startTime) {
        totalCommitContributions
      }
      reviews: contributionsCollection {
        totalPullRequestReviewContributions
      }
      repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) {
        totalCount
      }
      pullRequests(first: 1) {
        totalCount
      }
      openIssues: issues(states: OPEN) {
        totalCount
      }
      closedIssues: issues(states: CLOSED) {
        totalCount
      }
      followers {
        totalCount
      }
      ${GRAPHQL_REPOS_FIELD}
    }
  }
`;

export function mapGraphQLStats(user, { excludeRepos = [] } = {}) {
  if (!user) throw new Error("GraphQL response missing user");
  const repoToHide = new Set(excludeRepos.map((name) => name.toLowerCase()));
  const nodes = (user.repositories?.nodes ?? []).filter(
    (node) => !repoToHide.has(node?.name?.toLowerCase()),
  );
  return {
    username: user.login,
    name: user.name || user.login,
    stars: nodes.reduce((sum, repo) => sum + (repo?.stargazers?.totalCount ?? 0), 0),
    commits: user.commits?.totalCommitContributions ?? 0,
    prs: user.pullRequests?.totalCount ?? 0,
    issues: (user.openIssues?.totalCount ?? 0) + (user.closedIssues?.totalCount ?? 0),
    reviews: user.reviews?.totalPullRequestReviewContributions ?? 0,
    followers: user.followers?.totalCount ?? 0,
    contributedTo: user.repositoriesContributedTo?.totalCount ?? 0,
    source: "graphql",
  };
}

async function graphqlRequest(fetchFn, token, query, variables, policy) {
  const res = await fetchWithPolicy(fetchFn, `${API}/graphql`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "steadystats",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  }, policy);
  return readJson(res);
}

// Incumbent include_all_commits total: REST commit search author:login,
// no date window. Zero or missing total is an error there, copied here.
async function fetchTotalCommits(fetchFn, username, token, policy) {
  const data = await getJson(
    fetchFn,
    `${API}/search/commits?q=${encodeURIComponent(`author:${username}`)}&per_page=1`,
    token,
    policy,
  );
  const totalCount = data.total_count;
  if (!totalCount || isNaN(totalCount)) {
    throw new Error("Could not fetch total commits.");
  }
  return totalCount;
}

// Exact stars supplement when a fine-grained operator token refuses
// the GraphQL repositories field. REST owner repos including forks,
// every page up to a bound, sorted by stargazers, top 100 summed.
// That is the same set the GraphQL first page returns by default.
async function fetchStarsRest(fetchFn, username, token, excludeRepos, policy) {
  const repos = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await getJson(
      fetchFn,
      `${API}/users/${encodeURIComponent(username)}/repos?per_page=100&page=${page}&type=owner`,
      token,
      policy,
    );
    if (!Array.isArray(batch)) throw new Error("GitHub repos response invalid");
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const repoToHide = new Set(excludeRepos.map((name) => name.toLowerCase()));
  return repos
    .filter((repo) => !repoToHide.has(repo.name?.toLowerCase()))
    .sort((a, b) => (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0))
    .slice(0, 100)
    .reduce((sum, repo) => sum + (repo.stargazers_count ?? 0), 0);
}

export async function fetchStatsGraphQL(
  username,
  {
    fetchFn = fetch,
    token,
    includeAllCommits = false,
    commitsYear,
    excludeRepos = [],
    multiPageStars = false,
    policy,
  } = {},
) {
  if (!token) {
    const err = new Error("GraphQL path needs an operator token from the platform secret");
    err.code = "NO_TOKEN";
    throw err;
  }

  // Start the REST total commits request in parallel, same as incumbent.
  const totalCommitsPromise = includeAllCommits
    ? fetchTotalCommits(fetchFn, username, token, policy)
    : null;
  totalCommitsPromise?.catch(() => {});

  const startTime = commitsYear ? `${commitsYear}-01-01T00:00:00Z` : undefined;
  let user = null;
  let partial = false;
  let rateLimitCost;
  const errorFields = new Set();
  let hasNextPage = true;
  let endCursor = null;
  let pages = 0;
  const maxPages = Math.max(1, policy?.maxGraphQLPages ?? UPSTREAM_DEFAULTS.maxGraphQLPages);

  while (hasNextPage) {
    pages += 1;
    const body = await graphqlRequest(
      fetchFn,
      token,
      endCursor ? GRAPHQL_REPOS_QUERY : GRAPHQL_QUERY,
      { login: username, after: endCursor, startTime },
      policy,
    );
    if (Number.isFinite(body?.data?.rateLimit?.cost)) {
      rateLimitCost = (rateLimitCost ?? 0) + body.data.rateLimit.cost;
    }
    const pageUser = body?.data?.user;
    const errors = body?.errors ?? [];
    if (!pageUser) {
      const first = errors[0];
      const err = new Error(first?.message || "GraphQL response missing user");
      err.code = first?.type || "GRAPHQL_ERROR";
      err.rateLimited = first?.type === "RATE_LIMITED";
      err.notFound = first?.type === "NOT_FOUND";
      throw err;
    }
    // Reliability difference, documented: incumbent throws on any
    // GraphQL error, we serve arrived fields flagged partial instead.
    // Errors on fields the card never displays do not make the card
    // partial. Fine-grained tokens can refuse repositories while
    // serving every other field, handled below.
    for (const error of errors) {
      if (!Array.isArray(error?.path)) continue;
      for (const part of error.path) {
        if (typeof part === "string") errorFields.add(part);
      }
    }
    const displayedFields = [
      "commits", "reviews", "pullRequests", "openIssues",
      "closedIssues", "followers", "repositories",
    ];
    if (errors.length > 0 && displayedFields.some((field) => errorFields.has(field))) {
      partial = true;
    } else if (errors.length > 0 && errorFields.size === 0) {
      partial = true;
    }

    const repoNodes = pageUser.repositories?.nodes ?? [];
    if (user) {
      user.repositories.nodes.push(...repoNodes);
    } else {
      user = pageUser;
      user.repositories = user.repositories ?? { nodes: [] };
      user.repositories.nodes = [...repoNodes];
    }

    // Exact incumbent multi page condition: operator opt in, every
    // node on the page has stars, and another page exists. Public
    // instance leaves the opt in off, so default is first page only.
    const repoNodesWithStars = repoNodes.filter(
      (node) => node?.stargazers?.totalCount !== 0,
    );
    hasNextPage =
      multiPageStars &&
      repoNodes.length === repoNodesWithStars.length &&
      Boolean(pageUser.repositories?.pageInfo?.hasNextPage);
    if (hasNextPage && pages >= maxPages) {
      // Reliability cap, documented: exact pagination condition is
      // kept, but an endless page chain cannot run without bound.
      hasNextPage = false;
      partial = true;
    }
    endCursor = pageUser.repositories?.pageInfo?.endCursor ?? null;
  }

  const stats = mapGraphQLStats(user, { excludeRepos });
  const repoNodes = user.repositories?.nodes ?? [];
  const starsMissing =
    errorFields.has("repositories") ||
    (repoNodes.length === 0 && (user.repositories?.totalCount ?? 0) > 0) ||
    repoNodes.some((node) => typeof node?.stargazers?.totalCount !== "number");
  if (starsMissing && !multiPageStars) {
    try {
      stats.stars = await fetchStarsRest(fetchFn, username, token, excludeRepos, policy);
      stats.starsSource = "rest-repos";
      errorFields.delete("repositories");
      const displayedFields = [
        "commits", "reviews", "pullRequests", "openIssues",
        "closedIssues", "followers", "repositories",
      ];
      partial = displayedFields.some((field) => errorFields.has(field));
    } catch {
      partial = true;
    }
  }
  if (includeAllCommits) {
    stats.commits = await totalCommitsPromise;
    stats.allCommits = true;
  }
  if (partial) stats.partial = true;
  if (Number.isFinite(rateLimitCost)) stats.rateLimitCost = rateLimitCost;
  return stats;
}

async function getJson(fetchFn, url, token, policy) {
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "steadystats",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetchWithPolicy(fetchFn, url, { headers }, policy);
  return readJson(res);
}

async function searchCount(fetchFn, query, token, policy) {
  const data = await getJson(
    fetchFn,
    `${API}/search/issues?q=${encodeURIComponent(query)}&per_page=1`,
    token,
    policy,
  );
  return data.total_count ?? 0;
}

// REST search fallback. Definitions differ from GraphQL: commit search
// counts every indexed commit in the window and reviewed-by counts
// every PR reviewed, so both read higher. Labelled, never silent.
export async function fetchStatsRest(username, { fetchFn = fetch, token, now = new Date(), includeAllCommits = false, excludeRepos = [], policy } = {}) {
  const user = await getJson(fetchFn, `${API}/users/${encodeURIComponent(username)}`, token, policy);

  // Stars shape matched to incumbent as closely as REST allows: owner
  // repos including forks, no fork filter, first 100 only. REST cannot
  // order by stargazers, so which 100 can differ for prolific owners.
  const repos = await getJson(
    fetchFn,
    `${API}/users/${encodeURIComponent(username)}/repos?per_page=100&page=1&type=owner`,
    token,
    policy,
  );
  const repoToHide = new Set(excludeRepos.map((name) => name.toLowerCase()));
  let stars = 0;
  if (Array.isArray(repos)) {
    for (const repo of repos) {
      if (!repoToHide.has(repo.name?.toLowerCase())) stars += repo.stargazers_count ?? 0;
    }
  }

  const since = new Date(now);
  since.setFullYear(since.getFullYear() - 1);
  const sinceDate = since.toISOString().slice(0, 10);
  const commitQuery = includeAllCommits
    ? `author:${username}`
    : `author:${username} committer-date:>=${sinceDate}`;

  const [prs, issues, reviews, commitsData] = await Promise.all([
    searchCount(fetchFn, `author:${username} type:pr`, token, policy),
    searchCount(fetchFn, `author:${username} type:issue`, token, policy),
    searchCount(fetchFn, `reviewed-by:${username} type:pr`, token, policy),
    getJson(
      fetchFn,
      `${API}/search/commits?q=${encodeURIComponent(commitQuery)}&per_page=1`,
      token,
      policy,
    ).catch((err) => {
      // Commit search failing alone used to read as zero silently.
      // Flag partial so the card and headers say so.
      if (err?.rateLimited || err?.notFound) throw err;
      return { total_count: 0, partial: true };
    }),
  ]);

  return {
    username: user.login,
    name: user.name || user.login,
    followers: user.followers ?? 0,
    stars,
    prs,
    issues,
    reviews,
    commits: commitsData.total_count ?? 0,
    allCommits: includeAllCommits,
    source: "rest-search",
    ...(commitsData.partial ? { partial: true } : {}),
  };
}

export async function fetchStats(username, options = {}) {
  if (options.token) {
    try {
      return await fetchStatsGraphQL(username, options);
    } catch (err) {
      // Bounded load and honest data: a missing user or a rate limit
      // will not be fixed by four more REST calls, so do not fan out.
      if (err.notFound || err.rateLimited) throw err;
      const stats = await fetchStatsRest(username, options);
      stats.graphqlError = err.code || String(err.status || "error");
      return stats;
    }
  }
  return fetchStatsRest(username, options);
}
