// #146: withConfig(overrides, fn) -- manim's tempconfig.
import { test } from "node:test";
import assert from "node:assert/strict";
import { config, resetConfig, resolveConfig, withConfig } from "../src/_config.ts";

test("withConfig applies overrides inside fn and restores afterwards", () => {
  resetConfig();
  const before = { ...config };
  const seen = withConfig({ background: "#123456", fps: 12 }, () => ({ ...config, resolved: resolveConfig() }));
  assert.equal(seen.background, "#123456");
  assert.equal(seen.fps, 12);
  assert.equal(seen.resolved.background, "#123456", "resolveConfig() sees the override");
  assert.deepEqual({ ...config }, before);
});

test("withConfig returns fn's value and accepts alias spellings and quality presets", () => {
  resetConfig();
  assert.equal(withConfig({}, () => 42), 42);
  withConfig({ frame_rate: 24, outputDir: "out", bg: "#fff" }, () => {
    assert.equal(config.fps, 24);
    assert.equal(config.output_dir, "out");
    assert.equal(config.background, "#fff");
  });
  withConfig({ quality: "low" }, () => {
    assert.deepEqual([config.pixelWidth, config.pixelHeight, config.fps], [854, 480, 15]);
  });
  withConfig({ quality: "low", fps: 60 }, () => assert.equal(config.fps, 60));
  assert.deepEqual([config.quality, config.pixelWidth, config.fps, config.output_dir], ["medium", 1280, 30, "media"]);
});

test("withConfig restores when fn throws, and undoes fn's own edits and added keys", () => {
  resetConfig();
  config.custom_key = "keep";
  const before = { ...config };
  assert.throws(() => withConfig({ fps: 5, brand_new: 1 }, () => {
    config.transparent = true;
    config.added_inside = "x";
    throw new Error("boom");
  }), /boom/);
  assert.deepEqual({ ...config }, before);
  assert.equal("brand_new" in config, false);
  assert.equal("added_inside" in config, false);
  resetConfig();
});

test("withConfig with an async fn restores after the promise settles", async () => {
  resetConfig();
  const before = { ...config };
  const p = withConfig({ fps: 7 }, async () => {
    await new Promise((r) => setTimeout(r, 5));
    return config.fps;
  });
  assert.equal(config.fps, 7, "still overridden while the promise is pending");
  assert.equal(await p, 7);
  assert.deepEqual({ ...config }, before);
  await assert.rejects(withConfig({ fps: 9 }, async () => { throw new Error("later"); }), /later/);
  assert.deepEqual({ ...config }, before);
});

test("nested withConfig calls restore in order", () => {
  resetConfig();
  withConfig({ fps: 10 }, () => {
    withConfig({ fps: 20 }, () => assert.equal(config.fps, 20));
    assert.equal(config.fps, 10);
  });
  assert.equal(config.fps, 30);
});
