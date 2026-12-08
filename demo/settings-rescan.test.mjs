import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createDemoServer, createState } from "./server.mjs";

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve(port);
    });
  });
}

async function putSettings(port, body) {
  const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      "x-board-intent": "1",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test("settings PUT returns error and keeps prior map when orbit scan fails", async () => {
  const state = createState();
  state.shellConfig.readOnly = true;
  state.shellConfig.allowSettingsWrite = true;
  const priorOrbit = structuredClone(state.orbit);
  const priorSettings = structuredClone(state.settings);

  const { server } = createDemoServer(state, {
    orbitScan() {
      throw new Error("scan boom");
    },
  });
  const port = await listen(server);
  try {
    const result = await putSettings(port, {
      skills: [{ id: "brain", label: "brain", path: "/tmp/example-skills/brain", color: "#59CEF8" }],
      projects: [
        {
          id: "proj-a",
          label: "Project A",
          path: "/tmp/example-projects/proj-a",
          color: "#34d048",
        },
      ],
    });
    assert.equal(result.status, 500);
    assert.equal(result.json.error?.code, "orbit_scan_failed");
    assert.deepEqual(state.settings, priorSettings);
    assert.deepEqual(state.orbit, priorOrbit);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
