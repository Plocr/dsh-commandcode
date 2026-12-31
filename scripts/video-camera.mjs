/**
 * Camera math for product demo videos (see docs/video-production.md §2).
 * Formulas follow the OpenScreen zoomMath implementation (MIT) so preview and
 * export share one deterministic camera model.
 *
 * Coordinates are normalized to the recorded viewport (0..1).
 */

export const DEFAULT_FOLLOW = Object.freeze({ min: 0.10, max: 0.25, ramp: 0.15, refMs: 25 })
export const DEFAULT_SPRING = Object.freeze({ stiffness: 340, damping: 58, mass: 1.0, stepMs: 1000 / 240 })

/** Time (ms) a zoom of `scale`× takes to land/leave. 1.8× ≈ 923 ms, 1.25× ≈ 723 ms. */
export function zoomTransitionMs(scale) {
  return 600 + 550 * Math.log(Math.max(1, scale))
}

/** Focus range that keeps the zoomed crop inside the recorded frame. */
export function focusBounds(scale) {
  const margin = Math.min(0.5, 0.5 / Math.max(1, scale))
  return { min: margin, max: 1 - margin }
}

export function clampFocus(focus, scale) {
  const bounds = focusBounds(scale)
  return {
    cx: Math.min(bounds.max, Math.max(bounds.min, focus.cx)),
    cy: Math.min(bounds.max, Math.max(bounds.min, focus.cy)),
  }
}

function easeIntoBoundary(t) {
  const clamped = Math.min(1, Math.max(0, t))
  return -clamped * clamped * clamped + 2 * clamped * clamped
}

function softClamp(value, min, max, softness) {
  const clamped = Math.min(max, Math.max(min, value))
  if (!(softness > 0) || max <= min) return clamped
  if (clamped < min + softness) return min + softness * easeIntoBoundary((clamped - min) / softness)
  if (clamped > max - softness) return max - softness * easeIntoBoundary((max - clamped) / softness)
  return clamped
}

/** Like clampFocus but decelerates smoothly near the edges instead of hitting a wall. */
export function softenFocus(focus, scale) {
  const bounds = focusBounds(scale)
  const range = bounds.max - bounds.min
  const softness = Math.min(0.12, range * 0.35)
  return {
    cx: softClamp(focus.cx, bounds.min, bounds.max, softness),
    cy: softClamp(focus.cy, bounds.min, bounds.max, softness),
  }
}

/** Linear interpolation of visible cursor samples `{ timeMs, cx, cy }` (sorted). */
export function interpolateTelemetry(samples, timeMs) {
  if (!samples || samples.length === 0) return null
  if (timeMs <= samples[0].timeMs) return { cx: samples[0].cx, cy: samples[0].cy }
  const last = samples[samples.length - 1]
  if (timeMs >= last.timeMs) return { cx: last.cx, cy: last.cy }
  let low = 0
  let high = samples.length - 1
  while (low < high - 1) {
    const mid = (low + high) >> 1
    if (samples[mid].timeMs <= timeMs) low = mid
    else high = mid
  }
  const before = samples[low]
  const after = samples[high]
  const span = after.timeMs - before.timeMs
  const t = span > 0 ? (timeMs - before.timeMs) / span : 0
  return { cx: before.cx + (after.cx - before.cx) * t, cy: before.cy + (after.cy - before.cy) * t }
}

/** Frame-rate independent exponential factor: converges as (1 - base)^(dt / refMs). */
export function timeCorrectedFollowFactor(baseFactor, dtMs, referenceMs) {
  if (!(dtMs > 0) || !(referenceMs > 0)) return 0
  return 1 - Math.pow(1 - baseFactor, dtMs / referenceMs)
}

/** Adaptive smoothing: far from target follows faster, close to target slower. */
export function adaptiveFollowFactor(prev, raw, params = DEFAULT_FOLLOW) {
  const { min, max, ramp } = { ...DEFAULT_FOLLOW, ...params }
  const distance = Math.hypot(raw.cx - prev.cx, raw.cy - prev.cy)
  const t = ramp > 0 ? Math.min(1, distance / ramp) : 1
  return min + (max - min) * t
}

/** Advance the camera focus toward the cursor over `dtMs` of content time. */
export function advanceFollowFocus(prev, raw, dtMs, params = DEFAULT_FOLLOW) {
  if (!(dtMs > 0)) return prev
  const { refMs } = { ...DEFAULT_FOLLOW, ...params }
  const factor = timeCorrectedFollowFactor(adaptiveFollowFactor(prev, raw, params), dtMs, refMs)
  return {
    cx: prev.cx + (raw.cx - prev.cx) * factor,
    cy: prev.cy + (raw.cy - prev.cy) * factor,
  }
}

/**
 * Spring-damper smoothing for uniformly sampled cursor targets
 * (semi-implicit Euler). Over-damped at the defaults, so no overshoot.
 */
export function springSmooth(targets, config = DEFAULT_SPRING) {
  const { stiffness, damping, mass, stepMs } = { ...DEFAULT_SPRING, ...config }
  const count = targets.length
  const out = new Float64Array(count)
  if (count === 0) return []
  const step = stepMs / 1000
  let x = targets[0]
  let velocity = 0
  out[0] = x
  for (let i = 1; i < count; i += 1) {
    const acceleration = (-stiffness * (x - targets[i]) - damping * velocity) / mass
    velocity += acceleration * step
    x += velocity * step
    out[i] = x
  }
  return Array.from(out)
}

/** Zoomed crop rectangle (source pixels) centered on camera focus `(cx, cy)`. */
export function computeCrop({ width, height, scale, cx, cy }) {
  const z = Math.max(1, scale)
  const cropW = width / z
  const cropH = height / z
  const x = Math.min(width - cropW, Math.max(0, cx * width - cropW / 2))
  const y = Math.min(height - cropH, Math.max(0, cy * height - cropH / 2))
  return { x, y, width: cropW, height: cropH }
}

/** Map a source-pixel point (cursor) into output pixels through the same crop. */
export function projectPoint(point, crop, outWidth, outHeight) {
  return {
    x: (point.x - crop.x) * (outWidth / crop.width),
    y: (point.y - crop.y) * (outHeight / crop.height),
  }
}

/** Standard easings for camera moves (t in 0..1). */
export function easeOutQuint(t) {
  const p = Math.min(1, Math.max(0, t))
  return 1 - Math.pow(1 - p, 5)
}

export function easeInOutQuint(t) {
  const p = Math.min(1, Math.max(0, t))
  return p < 0.5 ? 16 * p ** 5 : 1 - Math.pow(-2 * p + 2, 5) / 2
}
