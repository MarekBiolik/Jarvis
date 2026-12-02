import { readJson, writeJson } from "../../fsutil.mjs";
import { getPaths } from "../../paths.mjs";

function defaultFixture() {
  return getPaths().BITBUCKET_FIXTURE;
}

function load(fixturePath) {
  return readJson(fixturePath, { prs: {} });
}

function save(data, fixturePath) {
  writeJson(fixturePath, data);
}

function nextId(prs) {
  const nums = Object.keys(prs).map((k) => Number(k)).filter(Number.isFinite);
  return String((nums.length ? Math.max(...nums) : 0) + 1);
}

/** In-memory / JSON fixture code host (simulation helpers included). */
export function createFixtureCodeHost({ fixturePath } = {}) {
  fixturePath = fixturePath ?? defaultFixture();
  return {
    kind: "fixture",
    openDraft({ key, repoId, branch, title }) {
      const data = load(fixturePath);
      const existing = Object.values(data.prs).find(
        (pr) => pr.key === key && pr.repoId === repoId && !pr.merged,
      );
      if (existing) return existing;

      const id = nextId(data.prs);
      const pr = {
        id,
        key,
        repoId,
        branch,
        title: title ?? `${key}: ${repoId}`,
        draft: true,
        ci: "pending",
        behind: false,
        comments: [],
        approved: false,
        merged: false,
        reviewers: [],
        createdAt: new Date().toISOString(),
      };
      data.prs[id] = pr;
      save(data, fixturePath);
      return pr;
    },

    markReady(prId) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      pr.draft = false;
      save(data, fixturePath);
      return pr;
    },

    reply(prId, body, { inReplyTo = null } = {}) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      const entry = {
        id: `r-${Date.now()}`,
        body,
        author: "jarvis",
        inReplyTo,
        createdAt: new Date().toISOString(),
      };
      pr.comments.push(entry);
      save(data, fixturePath);
      return entry;
    },

    status(prId) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) return null;
      return { ...pr };
    },

    listForKey(key, { includeMerged = true } = {}) {
      const data = load(fixturePath);
      return Object.values(data.prs).filter(
        (pr) => pr.key === key && (includeMerged || !pr.merged),
      );
    },

    rebase(prId) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      pr.behind = false;
      pr.ci = "pending";
      save(data, fixturePath);
      return pr;
    },

    merge(prId) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      if (pr.draft) throw new Error(`Cannot merge draft PR: ${prId}`);
      if (pr.ci !== "green") throw new Error(`Cannot merge: CI is ${pr.ci}`);
      pr.merged = true;
      save(data, fixturePath);
      return pr;
    },

    /** Test helpers / Simulation UI */
    setCi(prId, ci) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      pr.ci = ci;
      save(data, fixturePath);
      return pr;
    },

    setBehind(prId, behind) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      pr.behind = behind;
      save(data, fixturePath);
      return pr;
    },

    addComment(prId, body, { author = "reviewer" } = {}) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      const entry = {
        id: `r-${Date.now()}`,
        body,
        author,
        createdAt: new Date().toISOString(),
      };
      pr.comments.push(entry);
      save(data, fixturePath);
      return entry;
    },

    setApproved(prId, approved = true) {
      const data = load(fixturePath);
      const pr = data.prs[prId];
      if (!pr) throw new Error(`PR not found: ${prId}`);
      pr.approved = approved;
      save(data, fixturePath);
      return pr;
    },
  };
}
