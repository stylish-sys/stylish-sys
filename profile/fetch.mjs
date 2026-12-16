// Reads GitHub numbers through the GraphQL API and saves them to profile/data/github.json.
// With no GITHUB_TOKEN it prints a message and exits cleanly, so the render step falls back to sample data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await fs.readFile(path.join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set: skipping fetch. Cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(`GitHub API: ${json.errors.map((e) => e.message).join('; ')}`);
  return json.data;
}

const login = config.username;

const base = await gql(
  `query($login: String!) {
    user(login: $login) {
      login
      name
      createdAt
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount weekday } }
        }
      }
    }
  }`,
  { login },
);
const user = base.user;
if (!user) throw new Error(`User ${login} not found`);

// Repositories: stars and language sizes, paged.
let repoCount = 0;
let stars = 0;
const langSizes = new Map();
let otherSize = 0; // code in languages past the first 20 of a repo
let cursor = null;
for (;;) {
  const data = await gql(
    `query($login: String!, $cursor: String) {
      user(login: $login) {
        repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $cursor) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
              totalSize
              edges { size node { name } }
            }
          }
        }
      }
    }`,
    { login, cursor },
  );
  const repos = data.user.repositories;
  repoCount = repos.totalCount;
  for (const repo of repos.nodes) {
    stars += repo.stargazerCount;
    let listed = 0;
    for (const edge of repo.languages.edges) {
      listed += edge.size;
      langSizes.set(edge.node.name, (langSizes.get(edge.node.name) ?? 0) + edge.size);
    }
    otherSize += Math.max(0, repo.languages.totalSize - listed);
  }
  if (!repos.pageInfo.hasNextPage) break;
  cursor = repos.pageInfo.endCursor;
}

// Commits: the API only answers one year at a time, so add up every year since the account was made.
let commits = 0;
const firstYear = new Date(user.createdAt).getUTCFullYear();
const thisYear = new Date().getUTCFullYear();
for (let year = firstYear; year <= thisYear; year++) {
  const data = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) { totalCommitContributions }
      }
    }`,
    { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  commits += data.user.contributionsCollection.totalCommitContributions;
}

const calendar = user.contributionsCollection.contributionCalendar;
const out = {
  login: user.login,
  fetchedAt: new Date().toISOString().slice(0, 10),
  totals: {
    commits,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: repoCount,
    followers: user.followers.totalCount,
  },
  languages: [...langSizes.entries()]
    .map(([name, size]) => ({ name, size }))
    .sort((a, b) => b.size - a.size),
  otherLanguagesSize: otherSize,
  calendar: {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, weekday: d.weekday })),
    ),
  },
};

await fs.mkdir(path.join(here, 'data'), { recursive: true });
await fs.writeFile(path.join(here, 'data', 'github.json'), JSON.stringify(out, null, 2) + '\n');
console.log(
  `Saved profile/data/github.json: ${commits} commits, ${out.totals.repos} repos, ${out.calendar.total} contributions this year.`,
);
