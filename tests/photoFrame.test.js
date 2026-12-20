import { test } from "node:test";
import assert from "node:assert/strict";
import { frameOf, isDefaultFrame, frameFields, frameImgStyle, needsBackdrop, dragFrame, resetFrame } from "../src/photoFrame.js";

test("missing or odd values give the old look: centered, filled, 1x", () => {
  for (const m of [undefined, null, {}, { url: "a" }, { x: "abc", y: NaN, zoom: "", fit: "stretch" }, "text", 7]) {
    assert.deepEqual(frameOf(m), { x: 50, y: 50, zoom: 1, fit: "cover" });
    assert.equal(isDefaultFrame(m), true);
  }
});
test("values are clamped and strings are read as numbers", () => {
  assert.deepEqual(frameOf({ x: -5, y: 140, zoom: 9, fit: "contain" }), { x: 0, y: 100, zoom: 3, fit: "contain" });
  assert.deepEqual(frameOf({ x: "20", y: "80", zoom: "1.5" }), { x: 20, y: 80, zoom: 1.5, fit: "cover" });
  assert.equal(frameOf({ zoom: 0.2 }).zoom, 1);
});
test("an untouched photo saves no extra fields; a changed one saves all four", () => {
  assert.deepEqual(frameFields(resetFrame()), { x: undefined, y: undefined, zoom: undefined, fit: undefined });
  assert.deepEqual(frameFields({ x: 50.04, y: 10, zoom: 2, fit: "cover" }), { x: 50, y: 10, zoom: 2, fit: "cover" });
  assert.equal(isDefaultFrame({ fit: "contain" }), false);
});
test("image style: default is the same fill as before; zoom and position are applied", () => {
  const d = frameImgStyle({});
  assert.equal(d.objectFit, "cover"); assert.equal(d.transform, undefined);
  const z = frameImgStyle({ x: 30, y: 0, zoom: 2 });
  assert.equal(z.objectPosition, "30% 0%"); assert.equal(z.transform, "scale(2)"); assert.equal(z.transformOrigin, "30% 0%");
  assert.equal(frameImgStyle({ fit: "contain" }).objectFit, "contain");
});
test("backdrop only when the whole photo is shown", () => {
  assert.equal(needsBackdrop({}), false);
  assert.equal(needsBackdrop({ fit: "contain" }), true);
});
test("dragging moves the visible part and stays inside 0-100", () => {
  const a = dragFrame({ x: 50, y: 50, zoom: 2 }, 30, -30, 300);
  assert.ok(a.x < 50 && a.y > 50);
  assert.equal(dragFrame({ x: 5, y: 95 }, 500, -500, 100).x, 0);
  assert.equal(dragFrame({ x: 5, y: 95 }, 500, -500, 100).y, 100);
  assert.deepEqual(dragFrame({}, 0, 0, 0), { x: 50, y: 50, zoom: 1, fit: "cover" });
});
