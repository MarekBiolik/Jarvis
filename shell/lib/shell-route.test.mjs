import test from "node:test";
import assert from "node:assert/strict";
import { pathForRoute, resolveShellRoute } from "./shell-route.js";

test("resolveShellRoute leaves URL alone before features load", () => {
  assert.equal(resolveShellRoute("/sessions", null), null);
  assert.equal(resolveShellRoute("/orbit/", undefined), null);
  assert.equal(pathForRoute(null), null);
});

test("resolveShellRoute keeps /sessions when sessions is enabled", () => {
  const route = resolveShellRoute("/sessions", {
    board: true,
    chat: true,
    sessions: true,
    orbit: false,
  });
  assert.deepEqual(route, {
    mode: "run",
    runPane: "sessions",
    openSystem: false,
  });
  assert.equal(pathForRoute(route), "/sessions");
});

test("resolveShellRoute does not keep /sessions when sessions is disabled", () => {
  const route = resolveShellRoute("/sessions", {
    board: true,
    chat: true,
    sessions: false,
    orbit: false,
  });
  assert.equal(route.runPane, "pipeline");
  assert.equal(pathForRoute(route), "/");
});

test("resolveShellRoute keeps /workbench when workbench is enabled", () => {
  const route = resolveShellRoute("/workbench", {
    board: true,
    chat: true,
    sessions: true,
    workbench: true,
    orbit: false,
  });
  assert.deepEqual(route, {
    mode: "run",
    runPane: "workbench",
    openSystem: false,
  });
  assert.equal(pathForRoute(route), "/workbench");
});

test("resolveShellRoute does not keep /workbench when workbench is disabled", () => {
  const route = resolveShellRoute("/workbench", {
    board: true,
    chat: true,
    sessions: true,
    workbench: false,
    orbit: false,
  });
  assert.equal(route.runPane, "pipeline");
  assert.equal(pathForRoute(route), "/");
});

test("resolveShellRoute keeps /orbit/ when orbit is enabled", () => {
  const route = resolveShellRoute("/orbit/", {
    board: true,
    chat: true,
    sessions: false,
    orbit: true,
  }, "board");
  assert.equal(route.mode, "orbit");
  assert.equal(route.runPane, "board");
  assert.equal(pathForRoute(route), "/orbit/");
});

test("resolveShellRoute falls back when orbit is disabled", () => {
  const route = resolveShellRoute("/orbit/", {
    board: true,
    chat: true,
    sessions: false,
    orbit: false,
  });
  assert.equal(route.mode, "run");
  assert.equal(pathForRoute(route), "/");
});
