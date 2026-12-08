import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDemoServer, createState } from "./server.mjs";
import { buildOrbitPayload } from "../tools/orbit/orbit-scan.mjs";
import { orbitRefreshSrc } from "../shell/lib/settings-chrome.js";

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve(port);
    });
  });
}

test("PUT settings rescans a changed skill source into GET /api/orbit", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-settings-"));
  const home = path.join(root, "skills-home");
  const alt = path.join(root, "skills-alt");
  fs.mkdirSync(path.join(home, "example"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "example", "SKILL.md"),
    "---\ndescription: Home skill\n---\n# example\n",
  );
  fs.mkdirSync(path.join(alt, "fresh"), { recursive: true });
  fs.writeFileSync(
    path.join(alt, "fresh", "SKILL.md"),
    "---\ndescription: Fresh skill\n---\n# fresh\n\nAfter save.\n",
  );

  const state = createState();
  state.shellConfig.readOnly = true;
  state.shellConfig.allowSettingsWrite = true;
  state.settings = {
    skills: [{ id: "home", label: "Home", path: home, color: "#59CEF8" }],
    projects: [],
    projectsReadOnly: true,
  };
  state.orbit = buildOrbitPayload({
    skills: state.settings.skills,
    projects: [],
  });

  const { server } = createDemoServer(state, {
    orbitScan(next) {
      return buildOrbitPayload({
        skills: next.skills ?? [],
        projects: next.projects ?? [],
      });
    },
  });
  const port = await listen(server);
  try {
    const before = await fetch(`http://127.0.0.1:${port}/api/orbit`).then((r) =>
      r.json(),
    );
    assert.ok(before.nodes.some((n) => n.label === "example"));
    assert.equal(
      before.nodes.some((n) => n.label === "fresh"),
      false,
    );

    const put = await fetch(`http://127.0.0.1:${port}/api/settings`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-board-intent": "1",
      },
      body: JSON.stringify({
        skills: [{ id: "alt", label: "Alt", path: alt, color: "#59CEF8" }],
        projects: [],
      }),
    });
    assert.equal(put.status, 200);

    const after = await fetch(`http://127.0.0.1:${port}/api/orbit`).then((r) =>
      r.json(),
    );
    assert.ok(after.nodes.some((n) => n.label === "fresh"));
    assert.ok(after.nodes.some((n) => /After save/.test(n.body || "")));
    assert.equal(
      after.nodes.some((n) => n.label === "example"),
      false,
    );

    // Soft iframe refresh URL stays embedded (no shell cold-start).
    const src = orbitRefreshSrc("/orbit/?embed=1");
    assert.match(src, /embed=1/);
    assert.match(src, /t=\d+/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
