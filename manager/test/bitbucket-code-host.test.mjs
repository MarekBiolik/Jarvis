import assert from "node:assert/strict";
import http from "node:http";
import { describe, it, before, after } from "node:test";
import {
  createBitbucketCodeHost,
  mapBitbucketStatuses,
} from "../src/ports/code-host/bitbucket.mjs";
import { createCodeHostPort } from "../src/ports/code-host.mjs";

describe("Bitbucket CI mapping", () => {
  it("maps commit statuses", () => {
    assert.equal(mapBitbucketStatuses([{ state: "SUCCESSFUL" }]), "green");
    assert.equal(mapBitbucketStatuses([{ state: "FAILED" }]), "red");
    assert.equal(mapBitbucketStatuses([{ state: "INPROGRESS" }]), "pending");
    assert.equal(mapBitbucketStatuses([]), "pending");
  });
});

describe("Bitbucket code host against fake HTTP", () => {
  let server;
  let baseUrl;
  let state;

  before(async () => {
    state = { prs: [], comments: {}, statuses: {}, behind: false };
    server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = url.pathname;
      const send = (code, body) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };

      if (req.method === "POST" && path === "/2.0/repositories/acme/app/pullrequests") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          if (body.source?.branch?.name === "missing-branch") {
            send(400, { error: { message: "branch not found" } });
            return;
          }
          const pr = {
            id: state.prs.length + 1,
            title: body.title,
            draft: body.draft !== false,
            state: "OPEN",
            source: {
              branch: { name: body.source.branch.name },
              commit: { hash: "deadbeef" },
            },
            destination: { branch: { name: body.destination.branch.name } },
            participants: [],
          };
          state.prs.push(pr);
          state.comments[pr.id] = [];
          state.statuses.deadbeef = { values: [] };
          send(201, pr);
        });
        return;
      }

      const prMatch = path.match(/^\/2\.0\/repositories\/acme\/app\/pullrequests\/(\d+)$/);
      if (prMatch && req.method === "GET") {
        const pr = state.prs.find((p) => String(p.id) === prMatch[1]);
        return send(pr ? 200 : 404, pr ?? { error: { message: "Not Found" } });
      }
      if (prMatch && req.method === "PUT") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          const pr = state.prs.find((p) => String(p.id) === prMatch[1]);
          if (!pr) return send(404, { error: { message: "Not Found" } });
          if (body.draft === false) pr.draft = false;
          send(200, pr);
        });
        return;
      }

      const mergeMatch = path.match(
        /^\/2\.0\/repositories\/acme\/app\/pullrequests\/(\d+)\/merge$/,
      );
      if (mergeMatch && req.method === "POST") {
        const pr = state.prs.find((p) => String(p.id) === mergeMatch[1]);
        if (!pr) return send(404, { error: { message: "Not Found" } });
        pr.state = "MERGED";
        return send(200, pr);
      }

      if (path === "/2.0/repositories/acme/app/pullrequests" && req.method === "GET") {
        return send(200, {
          values: state.prs.filter((p) => p.state === "OPEN"),
        });
      }

      const commentsMatch = path.match(
        /^\/2\.0\/repositories\/acme\/app\/pullrequests\/(\d+)\/comments$/,
      );
      if (commentsMatch && req.method === "GET") {
        return send(200, { values: state.comments[commentsMatch[1]] ?? [] });
      }
      if (commentsMatch && req.method === "POST") {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          const entry = {
            id: Date.now(),
            content: { raw: body.content?.raw },
            user: { nickname: "jarvis" },
            created_on: new Date().toISOString(),
          };
          state.comments[commentsMatch[1]] = state.comments[commentsMatch[1]] ?? [];
          state.comments[commentsMatch[1]].push(entry);
          send(201, entry);
        });
        return;
      }

      const statusMatch = path.match(
        /^\/2\.0\/repositories\/acme\/app\/commit\/([^/]+)\/statuses$/,
      );
      if (statusMatch && req.method === "GET") {
        return send(200, state.statuses[statusMatch[1]] ?? { values: [] });
      }

      if (path === "/2.0/repositories/acme/app/commits" && req.method === "GET") {
        return send(200, { values: state.behind ? [{ hash: "x" }] : [] });
      }

      send(404, { error: { message: `no mock for ${req.method} ${path}` } });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/2.0`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("opens draft, marks ready, replies, merges", async () => {
    const host = createBitbucketCodeHost({
      workspace: "acme",
      repo: "app",
      token: "bb-token",
      apiBase: baseUrl,
    });

    const draft = await host.openDraft({
      key: "PROJ-1",
      repoId: "app",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: app",
    });
    assert.equal(draft.id, "1");
    assert.equal(draft.draft, true);

    const ready = await host.markReady("1");
    assert.equal(ready.draft, false);

    const comment = await host.reply("1", "lgtm");
    assert.equal(comment.author, "jarvis");

    state.statuses.deadbeef = { values: [{ state: "SUCCESSFUL" }] };
    const merged = await host.merge("1");
    assert.equal(merged.merged, true);
  });

  it("surfaces missing-branch error", async () => {
    const host = createBitbucketCodeHost({
      workspace: "acme",
      repo: "app",
      token: "bb-token",
      apiBase: baseUrl,
    });
    await assert.rejects(
      () =>
        host.openDraft({
          key: "PROJ-1",
          repoId: "app",
          branch: "missing-branch",
          title: "PROJ-1: x",
        }),
      /branch must exist/,
    );
  });

  it("requires BITBUCKET_TOKEN when bitbucket enabled", async () => {
    const port = createCodeHostPort({
      reposConfig: {
        defaults: { codeHosts: ["bitbucket"] },
        repos: [{ id: "app", host: "bitbucket", workspace: "acme", repo: "app" }],
      },
      env: {},
    });
    await assert.rejects(
      () =>
        port.openDraft({
          key: "PROJ-1",
          repoId: "app",
          branch: "jarvis/PROJ-1/main",
          title: "PROJ-1",
        }),
      /BITBUCKET_TOKEN/,
    );
  });

  it("router prefixes bitbucket PR ids", async () => {
    const port = createCodeHostPort({
      reposConfig: {
        defaults: { codeHosts: ["bitbucket"], branchPrefix: "jarvis" },
        repos: [
          {
            id: "app",
            host: "bitbucket",
            workspace: "acme",
            repo: "app",
            baseBranch: "main",
          },
        ],
      },
      env: { BITBUCKET_TOKEN: "t" },
      bitbucketApiBase: baseUrl,
    });
    const pr = await port.openDraft({
      key: "PROJ-1",
      repoId: "app",
      branch: "jarvis/PROJ-1/main",
      title: "PROJ-1: app",
    });
    assert.equal(pr.id, "bitbucket:app:2");
  });
});
