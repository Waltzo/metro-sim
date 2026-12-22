import assert from "node:assert/strict";
import { test } from "node:test";
import { createRng, rngFromState } from "../src/rng.js";

test("같은 시드는 같은 수열을 낸다", () => {
  const a = createRng(42);
  const b = createRng(42);
  for (let i = 0; i < 1000; i++) assert.equal(a.next(), b.next());
});

test("다른 시드는 다른 수열을 낸다", () => {
  assert.notEqual(createRng(1).next(), createRng(2).next());
});

test("시드 1에서 mulberry32 수열과 확률 판정이 일치한다", () => {
  const r = createRng(1);
  assert.equal(r.next(), 0.6270739405881613);
  assert.equal(r.next(), 0.002735721180215478);

  const other = createRng(1);
  assert.equal(other.chance(0.5), false);
  assert.equal(other.chance(0.5), true);
  assert.equal(other.state(), r.state());
});

test("next 는 0 이상 1 미만이다", () => {
  const r = createRng(7);
  for (let i = 0; i < 10000; i++) {
    const x = r.next();
    assert.ok(x >= 0 && x < 1);
  }
});

test("int 는 0..n-1 을 고르게 낸다", () => {
  const r = createRng(3);
  const hits = new Array<number>(5).fill(0);
  for (let i = 0; i < 50000; i++) {
    const n = r.int(5);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 5);
    hits[n]++;
  }
  for (const h of hits) assert.ok(h > 9000 && h < 11000);
  assert.throws(() => r.int(0), RangeError);
  assert.throws(() => r.int(-1), RangeError);
});

test("상태를 저장했다가 되살리면 이어지는 수열이 같다", () => {
  const a = createRng(9);
  for (let i = 0; i < 17; i++) a.next();
  assert.equal(a.state(), a.state() >>> 0);
  const b = rngFromState(a.state());
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
});

test("chance(0) 과 chance(1) 은 난수를 소모하지 않는다", () => {
  const a = createRng(5);
  const s = a.state();
  assert.equal(a.chance(0), false);
  assert.equal(a.chance(1), true);
  assert.equal(a.chance(-1), false);
  assert.equal(a.chance(2), true);
  assert.equal(a.state(), s);
});
