import test from 'node:test'
import assert from 'node:assert/strict'
import {
  zoomTransitionMs, focusBounds, clampFocus, softenFocus, interpolateTelemetry,
  timeCorrectedFollowFactor, adaptiveFollowFactor, advanceFollowFocus,
  springSmooth, computeCrop, projectPoint, easeOutQuint, easeInOutQuint,
} from '../scripts/video-camera.mjs'

test('zoom transition grows with depth', () => {
  assert.equal(zoomTransitionMs(1), 600)
  assert.ok(Math.abs(zoomTransitionMs(1.8) - 923.3) < 1)
  assert.ok(zoomTransitionMs(2.5) > zoomTransitionMs(1.8))
})

test('focus bounds keep the crop inside the frame', () => {
  const bounds = focusBounds(1.8)
  assert.ok(Math.abs(bounds.min - 0.27778) < 1e-4)
  assert.ok(Math.abs(bounds.max - 0.72222) < 1e-4)
  assert.deepEqual(clampFocus({ cx: 0.05, cy: 0.95 }, 1.8), { cx: bounds.min, cy: bounds.max })
  assert.equal(focusBounds(1).min, 0.5)
})

test('softenFocus stays inside bounds', () => {
  for (const focus of [{ cx: 0.01, cy: 0.99 }, { cx: 0.70, cy: 0.30 }, { cx: 0.5, cy: 0.5 }]) {
    const soft = softenFocus(focus, 2)
    assert.ok(soft.cx >= 0.25 && soft.cx <= 0.75, `cx out of bounds: ${soft.cx}`)
    assert.ok(soft.cy >= 0.25 && soft.cy <= 0.75, `cy out of bounds: ${soft.cy}`)
  }
})

test('telemetry interpolation clamps at the ends and lerps in between', () => {
  const samples = [
    { timeMs: 0, cx: 0.2, cy: 0.4 },
    { timeMs: 100, cx: 0.6, cy: 0.8 },
  ]
  assert.deepEqual(interpolateTelemetry(samples, -5), { cx: 0.2, cy: 0.4 })
  assert.deepEqual(interpolateTelemetry(samples, 500), { cx: 0.6, cy: 0.8 })
  const mid = interpolateTelemetry(samples, 50)
  assert.ok(Math.abs(mid.cx - 0.4) < 1e-12 && Math.abs(mid.cy - 0.6) < 1e-12)
  assert.equal(interpolateTelemetry([], 5), null)
})

test('follow factor is time-corrected and distance-adaptive', () => {
  assert.ok(Math.abs(timeCorrectedFollowFactor(0.2, 25, 25) - 0.2) < 1e-12)
  assert.equal(timeCorrectedFollowFactor(0.2, 0, 25), 0)
  assert.ok(Math.abs(timeCorrectedFollowFactor(0.5, 50, 25) - 0.75) < 1e-12)
  const min = adaptiveFollowFactor({ cx: 0.5, cy: 0.5 }, { cx: 0.5, cy: 0.5 })
  const far = adaptiveFollowFactor({ cx: 0.5, cy: 0.5 }, { cx: 0.9, cy: 0.5 })
  assert.equal(min, 0.10)
  assert.equal(far, 0.25)
})

test('advanceFollowFocus holds when paused and converges toward the cursor', () => {
  const prev = { cx: 0.5, cy: 0.5 }
  assert.equal(advanceFollowFocus(prev, { cx: 0.8, cy: 0.2 }, 0), prev)
  let focus = prev
  for (let i = 0; i < 120; i += 1) focus = advanceFollowFocus(focus, { cx: 0.8, cy: 0.2 }, 1000 / 60)
  assert.ok(focus.cx > 0.5 && focus.cx <= 0.8)
  assert.ok(focus.cy < 0.5 && focus.cy >= 0.2)
  assert.ok(Math.hypot(focus.cx - 0.8, focus.cy - 0.2) < 0.01)
})

test('springSmooth follows targets without overshooting', () => {
  assert.deepEqual(springSmooth([]), [])
  assert.deepEqual(springSmooth([0.3, 0.3, 0.3]), [0.3, 0.3, 0.3])
  const targets = Array.from({ length: 241 }, (_, i) => (i === 0 ? 0 : 1))
  const out = springSmooth(targets)
  assert.equal(out.length, targets.length)
  assert.ok(out.every((value) => value <= 1.0001))
  assert.ok(out[out.length - 1] > 0.98, `did not converge: ${out[out.length - 1]}`)
})

test('computeCrop centers the camera and clamps to the source frame', () => {
  const centered = computeCrop({ width: 1920, height: 1080, scale: 2, cx: 0.5, cy: 0.5 })
  assert.deepEqual(centered, { x: 480, y: 270, width: 960, height: 540 })
  assert.equal(computeCrop({ width: 1920, height: 1080, scale: 2, cx: 0.1, cy: 0.5 }).x, 0)
  assert.equal(computeCrop({ width: 1920, height: 1080, scale: 2, cx: 0.9, cy: 0.5 }).x, 960)
  assert.equal(computeCrop({ width: 1920, height: 1080, scale: 1, cx: 0.5, cy: 0.5 }).width, 1920)
})

test('projectPoint maps source pixels through the crop', () => {
  const crop = computeCrop({ width: 1920, height: 1080, scale: 2, cx: 0.5, cy: 0.5 })
  assert.deepEqual(projectPoint({ x: 960, y: 540 }, crop, 1920, 1080), { x: 960, y: 540 })
  assert.deepEqual(projectPoint({ x: 480, y: 270 }, crop, 1920, 1080), { x: 0, y: 0 })
})

test('easings span 0..1 monotonically', () => {
  for (const ease of [easeOutQuint, easeInOutQuint]) {
    assert.equal(ease(0), 0)
    assert.equal(ease(1), 1)
    let previous = 0
    for (let i = 1; i <= 20; i += 1) {
      const value = ease(i / 20)
      assert.ok(value >= previous)
      previous = value
    }
  }
})
