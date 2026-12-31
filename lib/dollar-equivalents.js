/**
 * The vendor's per-model dollar value of a plan's monthly credits.
 *
 * Every figure here is quoted from the official plan pages, not derived: the
 * Go and GOAT pages publish a "Monthly credits" column that says what the
 * plan's credits are worth on each model (`$10` on DeepSeek V4.1 Flash for
 * Go, `$100` for GOAT, `$70` on GLM-5.2), and the Max page publishes one
 * column per size. Models not listed on the Go page use the vendor's stated
 * `$6` standard fallback. Those dollar
 * figures move whenever the vendor reprices a model, so the block below is a
 * capture with a date rather than a live reading — `capturedAt` is when this
 * build scraped the pages, and the card prints it beside every converted
 * figure so a reader can judge how fresh the number is.
 *
 * Refresh with `node scripts/build-dollar-tables.mjs`.
 */

/** When the tables below were captured (UTC date). */
export const CAPTURED_AT = "2026-12-30"

/** The plan pages the tables were read from. */
export const SOURCE_BASE = "https://commandcode.ai/docs/plans/"

export const GO_STANDARD_MONTHLY_VALUE = 6

const TABLES = {
  "go": {
    "page": "go",
    "pool": 10,
    "values": {
      "DeepSeek V4 Flash (latest)": 6,
      "DeepSeek V4 Flash Fast": 8,
      "DeepSeek V4 Flash Vision (exp)": 6,
      "DeepSeek V4 Pro (latest)": 6,
      "DeepSeek V4.1 Flash 1214 (latest)": 10,
      "DeepSeek V4.1 Flash Fast 1214 (latest)": 6,
      "Ergo 1.0": 6,
      "GLM-5.2": 10,
      "GLM-5.2 Fast": 9,
      "GLM-5.3": 10,
      "GLM-5.3 Flash": 10,
      "GLM-5.3 FlashX": 6,
      "GPT-5.6 Luna": 6,
      "GPT-6 Luna": 6,
      "Grok 4.5": 6,
      "Inkling": 6,
      "Inkling 2 Mini": 6,
      "Inkling 2 Small": 6,
      "Inkling Small": 6,
      "Kimi K2.7 Code": 9,
      "Kimi K2.7 Code HighSpeed": 6,
      "Kimi K3": 8,
      "Kimi K3.1 Pro": 6,
      "Kimi K3.2 Flash": 6,
      "Ling 3.1 Flash": 6,
      "Ling 3.1 Flash 1019": 6,
      "LongCat 2.0": 10,
      "MiMo V2.6 Flash": 6,
      "MiMo V2.6 Pro": 6,
      "MiniMax M3": 8,
      "MiniMax M3.1 Flash": 6,
      "MiniMax M4": 6,
      "Mistral 5 Flash": 6,
      "Mistral 5 Nano": 6,
      "Mistral Large 4": 6,
      "Muse Ember": 6,
      "Muse Ember 1.1": 6,
      "Muse Spark Open": 6,
      "Nemotron 3 Ultra": 6,
      "Nemotron 3.5 Super VL": 6,
      "Ornith 1.5 122B": 6,
      "Qwen 3.6 Plus": 10,
      "Qwen 3.7 Max": 10,
      "Qwen 3.7 Plus": 10,
      "Qwen 3.8 27B": 6,
      "Qwen 3.8 Flash": 6,
      "Qwen 3.8 Max": 7,
      "Qwen 3.8 Max 0902": 7,
      "Qwen 3.8 Omni Flash": 6,
      "Qwen 4 Max": 6,
      "Step 3.5 Flash": 6,
      "Step 3.7 Flash": 6,
      "SubQ Savant 1.4": 6,
      "SubQ Savant 1.5": 6,
      "Tencent Hy3": 10,
      "Tencent Hy4": 6,
      "Tencent Hy4 Flash": 6,
      "Tencent Hy4 Preview": 6,
      "Tencent Hy4.1 Flash": 6
    }
  },
  "goat": {
    "page": "goat",
    "pool": 70,
    "values": {
      "Claude Haiku 5.5": 20,
      "Claude Sonnet 5.5": 10,
      "Claude Sonnet 5.6": 10,
      "DeepSeek V4 Flash (latest)": 60,
      "DeepSeek V4 Flash Fast": 20,
      "DeepSeek V4 Flash Vision (exp)": 20,
      "DeepSeek V4 Pro (latest)": 20,
      "DeepSeek V4.1 Flash 1214 (latest)": 100,
      "DeepSeek V4.1 Flash Fast 1214 (latest)": 45,
      "DeepSeek V4.1 Flash Ultrafast": 10,
      "Ergo 1.0": 20,
      "GLM-5.2": 70,
      "GLM-5.2 Fast": 20,
      "GLM-5.3": 60,
      "GLM-5.3 Flash": 100,
      "GLM-5.3 FlashX": 20,
      "GLM-5.4": 15,
      "GPT-5.6 Luna": 20,
      "GPT-5.6 Sol": 20,
      "GPT-6 Luna": 20,
      "Gemini 3.7 Flash": 20,
      "Gemini 3.8 Flash": 20,
      "Gemini Helium": 15,
      "Grok 4.5": 20,
      "Grok 4.6": 20,
      "Grok 4.7": 20,
      "Inkling": 20,
      "Inkling 2 Mini": 15,
      "Inkling 2 Small": 20,
      "Inkling Small": 20,
      "Jev": 20,
      "Jev 1.14.0": 20,
      "Kimi K2.7 Code": 60,
      "Kimi K2.7 Code HighSpeed": 20,
      "Kimi K3": 20,
      "Kimi K3.1 Pro": 60,
      "Kimi K3.2 Flash": 15,
      "Ling 3.1 Flash": 100,
      "Ling 3.1 Flash 1019": 100,
      "LongCat 2.0": 50,
      "MiMo V2.6 Flash": 20,
      "MiMo V2.6 Pro": 20,
      "MiMo V2.6 Pro UltraSpeed": 10,
      "MiniMax M3": 47,
      "MiniMax M3.1 Flash": 20,
      "MiniMax M4": 20,
      "Mistral 5 Flash": 15,
      "Mistral 5 Nano": 15,
      "Mistral Large 4": 20,
      "Muse Ember": 20,
      "Muse Ember 1.1": 20,
      "Muse Spark 1.2": 20,
      "Muse Spark 1.3": 20,
      "Muse Spark Open": 20,
      "Nemotron 3 Ultra": 20,
      "Nemotron 3.5 Super VL": 20,
      "Ornith 1.5 122B": 20,
      "Qwen 3.6 Plus": 33,
      "Qwen 3.7 Max": 33,
      "Qwen 3.7 Plus": 33,
      "Qwen 3.8 27B": 15,
      "Qwen 3.8 Flash": 20,
      "Qwen 3.8 Max": 20,
      "Qwen 3.8 Max 0902": 20,
      "Qwen 3.8 Max Prime": 20,
      "Qwen 3.8 Omni Flash": 20,
      "Qwen 4 Max": 15,
      "Step 3.5 Flash": 20,
      "Step 3.7 Flash": 20,
      "Step 5": 20,
      "SubQ Savant 1.4": 15,
      "SubQ Savant 1.5": 30,
      "SubQ Snap 1.3": 10,
      "Tencent Hy3": 70,
      "Tencent Hy4": 20,
      "Tencent Hy4 Flash": 15,
      "Tencent Hy4 Preview": 20,
      "Tencent Hy4.1 Flash": 15
    }
  },
  "max-10x": {
    "page": "max",
    "pool": 150,
    "values": {
      "Beam 1.0 Contributor": 0,
      "Claude Fable 5": 100,
      "Claude Fable 5.1": 100,
      "Claude Fable 5.2": 100,
      "Claude Haiku 4.5": 100,
      "Claude Haiku 5.5": 150,
      "Claude Opus 4.7": 100,
      "Claude Opus 4.8": 100,
      "Claude Opus 5": 100,
      "Claude Opus 5.5": 100,
      "Claude Opus 5.6": 100,
      "Claude Sonnet 4.6": 100,
      "Claude Sonnet 5": 100,
      "Claude Sonnet 5.5": 150,
      "Claude Sonnet 5.6": 150,
      "Crux Alpha": 0,
      "DeepSeek V4 Flash (latest)": 150,
      "DeepSeek V4 Flash Fast": 150,
      "DeepSeek V4 Flash Vision (exp)": 150,
      "DeepSeek V4 Pro (latest)": 150,
      "DeepSeek V4.1 Flash 1214 (latest)": 150,
      "DeepSeek V4.1 Flash Fast 1214 (latest)": 150,
      "DeepSeek V4.1 Flash Ultrafast": 150,
      "Ergo 1.0": 150,
      "Flint 1.1": 0,
      "Fugu Ultra": 100,
      "GLM-5": 150,
      "GLM-5.1": 150,
      "GLM-5.2": 150,
      "GLM-5.2 Fast": 150,
      "GLM-5.3": 150,
      "GLM-5.3 Flash": 150,
      "GLM-5.3 FlashX": 150,
      "GLM-5.4": 150,
      "GPT-5.3 Codex": 100,
      "GPT-5.4": 100,
      "GPT-5.4 Mini": 100,
      "GPT-5.5": 100,
      "GPT-5.6 Luna": 150,
      "GPT-5.6 Sol": 150,
      "GPT-5.6 Terra": 100,
      "GPT-6 Astra": 100,
      "GPT-6 Luna": 150,
      "GPT-6 Sol": 100,
      "GPT-6.1 Sol": 100,
      "GPT-6.1 Terra": 100,
      "GPT-6.2 Astra": 100,
      "GPT-6.2 Sol": 100,
      "GPT-6.3 Astra": 100,
      "Gemini 3.1 Flash Lite": 100,
      "Gemini 3.5 Flash": 100,
      "Gemini 3.5 Flash Lite": 100,
      "Gemini 3.6 Flash": 100,
      "Gemini 3.7 Flash": 150,
      "Gemini 3.8 Flash": 150,
      "Gemini 4 Argon": 100,
      "Gemini 4 Carbon": 150,
      "Gemini 4 Neon": 100,
      "Gemini Helium": 150,
      "Glyph Cluster": 0,
      "Grok 4.5": 150,
      "Grok 4.6": 150,
      "Grok 4.7": 150,
      "Inkling": 150,
      "Inkling 2 Mini": 150,
      "Inkling 2 Small": 150,
      "Inkling Small": 150,
      "Jev": 150,
      "Jev 1.14.0": 150,
      "Kimi K2.5": 150,
      "Kimi K2.7 Code": 150,
      "Kimi K2.7 Code HighSpeed": 150,
      "Kimi K3": 150,
      "Kimi K3.1 Pro": 150,
      "Kimi K3.2 Flash": 150,
      "Ling 3.1 Flash": 150,
      "Ling 3.1 Flash 1019": 150,
      "LongCat 2.0": 150,
      "MiMo V2.6 Flash": 150,
      "MiMo V2.6 Pro": 150,
      "MiMo V2.6 Pro UltraSpeed": 150,
      "MiniMax M2.5": 150,
      "MiniMax M2.7": 150,
      "MiniMax M3": 150,
      "MiniMax M3.1 Flash": 150,
      "MiniMax M4": 150,
      "Mistral 5 Flash": 150,
      "Mistral 5 Nano": 150,
      "Mistral Large 4": 150,
      "Muse Ember": 150,
      "Muse Ember 1.1": 150,
      "Muse Spark 1.1": 100,
      "Muse Spark 1.2": 150,
      "Muse Spark 1.3": 150,
      "Muse Spark Open": 150,
      "Muse Wonder": 100,
      "Nemotron 3 Ultra": 150,
      "Nemotron 3.5 Super VL": 150,
      "Ornith 1.5 122B": 150,
      "Qwen 3.6 Max Preview": 150,
      "Qwen 3.6 Plus": 150,
      "Qwen 3.7 Flash": 150,
      "Qwen 3.7 Max": 150,
      "Qwen 3.7 Plus": 150,
      "Qwen 3.8 27B": 150,
      "Qwen 3.8 Flash": 150,
      "Qwen 3.8 Max": 150,
      "Qwen 3.8 Max 0902": 150,
      "Qwen 3.8 Max Prime": 150,
      "Qwen 3.8 Omni Flash": 150,
      "Qwen 4 Max": 150,
      "Step 3.5 Flash": 150,
      "Step 3.7 Flash": 150,
      "Step 5": 150,
      "SubQ Savant 1.4": 150,
      "SubQ Savant 1.5": 150,
      "SubQ Snap 1.3": 150,
      "Tencent Hy3": 150,
      "Tencent Hy4": 150,
      "Tencent Hy4 Flash": 150,
      "Tencent Hy4 Preview": 150,
      "Tencent Hy4.1 Flash": 150
    }
  },
  "max-20x": {
    "page": "max",
    "pool": 300,
    "values": {
      "Beam 1.0 Contributor": 0,
      "Claude Fable 5": 200,
      "Claude Fable 5.1": 200,
      "Claude Fable 5.2": 200,
      "Claude Haiku 4.5": 200,
      "Claude Haiku 5.5": 300,
      "Claude Opus 4.7": 200,
      "Claude Opus 4.8": 200,
      "Claude Opus 5": 200,
      "Claude Opus 5.5": 200,
      "Claude Opus 5.6": 200,
      "Claude Sonnet 4.6": 200,
      "Claude Sonnet 5": 200,
      "Claude Sonnet 5.5": 300,
      "Claude Sonnet 5.6": 300,
      "Crux Alpha": 0,
      "DeepSeek V4 Flash (latest)": 300,
      "DeepSeek V4 Flash Fast": 300,
      "DeepSeek V4 Flash Vision (exp)": 300,
      "DeepSeek V4 Pro (latest)": 300,
      "DeepSeek V4.1 Flash 1214 (latest)": 300,
      "DeepSeek V4.1 Flash Fast 1214 (latest)": 300,
      "DeepSeek V4.1 Flash Ultrafast": 300,
      "Ergo 1.0": 300,
      "Flint 1.1": 0,
      "Fugu Ultra": 200,
      "GLM-5": 300,
      "GLM-5.1": 300,
      "GLM-5.2": 300,
      "GLM-5.2 Fast": 300,
      "GLM-5.3": 300,
      "GLM-5.3 Flash": 300,
      "GLM-5.3 FlashX": 300,
      "GLM-5.4": 300,
      "GPT-5.3 Codex": 200,
      "GPT-5.4": 200,
      "GPT-5.4 Mini": 200,
      "GPT-5.5": 200,
      "GPT-5.6 Luna": 300,
      "GPT-5.6 Sol": 300,
      "GPT-5.6 Terra": 200,
      "GPT-6 Astra": 200,
      "GPT-6 Luna": 300,
      "GPT-6 Sol": 200,
      "GPT-6.1 Sol": 200,
      "GPT-6.1 Terra": 200,
      "GPT-6.2 Astra": 200,
      "GPT-6.2 Sol": 200,
      "GPT-6.3 Astra": 200,
      "Gemini 3.1 Flash Lite": 200,
      "Gemini 3.5 Flash": 200,
      "Gemini 3.5 Flash Lite": 200,
      "Gemini 3.6 Flash": 200,
      "Gemini 3.7 Flash": 300,
      "Gemini 3.8 Flash": 300,
      "Gemini 4 Argon": 200,
      "Gemini 4 Carbon": 300,
      "Gemini 4 Neon": 200,
      "Gemini Helium": 300,
      "Glyph Cluster": 0,
      "Grok 4.5": 300,
      "Grok 4.6": 300,
      "Grok 4.7": 300,
      "Inkling": 300,
      "Inkling 2 Mini": 300,
      "Inkling 2 Small": 300,
      "Inkling Small": 300,
      "Jev": 300,
      "Jev 1.14.0": 300,
      "Kimi K2.5": 300,
      "Kimi K2.7 Code": 300,
      "Kimi K2.7 Code HighSpeed": 300,
      "Kimi K3": 300,
      "Kimi K3.1 Pro": 300,
      "Kimi K3.2 Flash": 300,
      "Ling 3.1 Flash": 300,
      "Ling 3.1 Flash 1019": 300,
      "LongCat 2.0": 300,
      "MiMo V2.6 Flash": 300,
      "MiMo V2.6 Pro": 300,
      "MiMo V2.6 Pro UltraSpeed": 300,
      "MiniMax M2.5": 300,
      "MiniMax M2.7": 300,
      "MiniMax M3": 300,
      "MiniMax M3.1 Flash": 300,
      "MiniMax M4": 300,
      "Mistral 5 Flash": 300,
      "Mistral 5 Nano": 300,
      "Mistral Large 4": 300,
      "Muse Ember": 300,
      "Muse Ember 1.1": 300,
      "Muse Spark 1.1": 200,
      "Muse Spark 1.2": 300,
      "Muse Spark 1.3": 300,
      "Muse Spark Open": 300,
      "Muse Wonder": 200,
      "Nemotron 3 Ultra": 300,
      "Nemotron 3.5 Super VL": 300,
      "Ornith 1.5 122B": 300,
      "Qwen 3.6 Max Preview": 300,
      "Qwen 3.6 Plus": 300,
      "Qwen 3.7 Flash": 300,
      "Qwen 3.7 Max": 300,
      "Qwen 3.7 Plus": 300,
      "Qwen 3.8 27B": 300,
      "Qwen 3.8 Flash": 300,
      "Qwen 3.8 Max": 300,
      "Qwen 3.8 Max 0902": 300,
      "Qwen 3.8 Max Prime": 300,
      "Qwen 3.8 Omni Flash": 300,
      "Qwen 4 Max": 300,
      "Step 3.5 Flash": 300,
      "Step 3.7 Flash": 300,
      "Step 5": 300,
      "SubQ Savant 1.4": 300,
      "SubQ Savant 1.5": 300,
      "SubQ Snap 1.3": 300,
      "Tencent Hy3": 300,
      "Tencent Hy4": 300,
      "Tencent Hy4 Flash": 300,
      "Tencent Hy4 Preview": 300,
      "Tencent Hy4.1 Flash": 300
    }
  },
  "pro": {
    "page": "pro",
    "pool": 80,
    "values": {
      "Claude Haiku 4.5": 20,
      "Claude Haiku 5.5": 30,
      "Claude Sonnet 4.6": 20,
      "Claude Sonnet 5": 20,
      "Claude Sonnet 5.5": 20,
      "Claude Sonnet 5.6": 20,
      "DeepSeek V4 Flash (latest)": 70,
      "DeepSeek V4 Flash Fast": 30,
      "DeepSeek V4 Flash Vision (exp)": 30,
      "DeepSeek V4 Pro (latest)": 30,
      "DeepSeek V4.1 Flash 1214 (latest)": 110,
      "DeepSeek V4.1 Flash Fast 1214 (latest)": 55,
      "DeepSeek V4.1 Flash Ultrafast": 20,
      "Ergo 1.0": 30,
      "GLM-5.2": 80,
      "GLM-5.2 Fast": 30,
      "GLM-5.3": 70,
      "GLM-5.3 Flash": 110,
      "GLM-5.3 FlashX": 30,
      "GLM-5.4": 25,
      "GPT-5.3 Codex": 20,
      "GPT-5.4": 20,
      "GPT-5.4 Mini": 20,
      "GPT-5.5": 20,
      "GPT-5.6 Luna": 30,
      "GPT-5.6 Sol": 30,
      "GPT-5.6 Terra": 20,
      "GPT-6 Luna": 30,
      "GPT-6 Sol": 20,
      "GPT-6.1 Terra": 20,
      "GPT-6.2 Sol": 20,
      "Gemini 3.1 Flash Lite": 20,
      "Gemini 3.5 Flash": 20,
      "Gemini 3.5 Flash Lite": 20,
      "Gemini 3.6 Flash": 20,
      "Gemini 3.7 Flash": 30,
      "Gemini 3.8 Flash": 30,
      "Gemini 4 Argon": 20,
      "Gemini 4 Carbon": 30,
      "Gemini 4 Neon": 20,
      "Gemini Helium": 25,
      "Grok 4.5": 30,
      "Grok 4.6": 30,
      "Grok 4.7": 30,
      "Inkling": 30,
      "Inkling 2 Mini": 25,
      "Inkling 2 Small": 30,
      "Inkling Small": 30,
      "Jev": 30,
      "Jev 1.14.0": 30,
      "Kimi K2.7 Code": 70,
      "Kimi K2.7 Code HighSpeed": 30,
      "Kimi K3": 30,
      "Kimi K3.1 Pro": 70,
      "Kimi K3.2 Flash": 25,
      "Ling 3.1 Flash": 110,
      "Ling 3.1 Flash 1019": 110,
      "LongCat 2.0": 60,
      "MiMo V2.6 Flash": 30,
      "MiMo V2.6 Pro": 30,
      "MiMo V2.6 Pro UltraSpeed": 20,
      "MiniMax M3": 57,
      "MiniMax M3.1 Flash": 30,
      "MiniMax M4": 30,
      "Mistral 5 Flash": 25,
      "Mistral 5 Nano": 25,
      "Mistral Large 4": 30,
      "Muse Ember": 30,
      "Muse Ember 1.1": 30,
      "Muse Spark 1.1": 20,
      "Muse Spark 1.2": 30,
      "Muse Spark 1.3": 30,
      "Muse Spark Open": 30,
      "Nemotron 3 Ultra": 30,
      "Nemotron 3.5 Super VL": 30,
      "Ornith 1.5 122B": 30,
      "Qwen 3.6 Plus": 43,
      "Qwen 3.7 Max": 43,
      "Qwen 3.7 Plus": 43,
      "Qwen 3.8 27B": 25,
      "Qwen 3.8 Flash": 30,
      "Qwen 3.8 Max": 30,
      "Qwen 3.8 Max 0902": 30,
      "Qwen 3.8 Max Prime": 30,
      "Qwen 3.8 Omni Flash": 30,
      "Qwen 4 Max": 25,
      "Step 3.5 Flash": 30,
      "Step 3.7 Flash": 30,
      "Step 5": 30,
      "SubQ Savant 1.4": 25,
      "SubQ Savant 1.5": 40,
      "SubQ Snap 1.3": 20,
      "Tencent Hy3": 80,
      "Tencent Hy4": 30,
      "Tencent Hy4 Flash": 25,
      "Tencent Hy4 Preview": 30,
      "Tencent Hy4.1 Flash": 25
    }
  }
}

function maxSizeOf(variant) {
  if (variant === null || variant === undefined) return undefined
  if (typeof variant === 'number' || typeof variant === 'string') {
    const number = Number(variant)
    if (number === 10 || number === 20) return number
    const label = String(variant)
    if (/20(?:\s*[×x])/i.test(label)) return 20
    if (/10(?:\s*[×x])/i.test(label)) return 10
    return undefined
  }
  if (variant.maxMultiplier === 10 || variant.maxMultiplier === 20) return variant.maxMultiplier
  const label = typeof variant.label === 'string' ? variant.label : ''
  if (/20(?:\s*[×x])/i.test(label)) return 20
  if (/10(?:\s*[×x])/i.test(label)) return 10
  const monthly = Number(variant.monthly ?? variant.monthlyCredits ?? variant.cap)
  if (monthly === 300) return 20
  if (monthly === 150) return 10
  return undefined
}

/**
 * The dollar figures for one plan size, or null when this build has no table
 * for it — an unknown plan is not a number to guess at, and Max without a
 * stated size cannot select between the two columns.
 *
 * @param plan - the plan id (`go`, `goat`, `pro`, `max`).
 * @param variant - Max size as `{ monthly: 150|300 }`, `{ maxMultiplier: 10|20 }`
 *   or a label such as "Max 20×".
 * @returns `{ capturedAt, source, pool, min, max }` for a known table.
 */
export function planDollar(plan, variant) {
  const size = plan === 'max' ? maxSizeOf(variant) : undefined
  const key = plan === 'max' ? (size === 20 ? 'max-20x' : size === 10 ? 'max-10x' : undefined) : plan
  const table = key === undefined ? undefined : TABLES[key]
  if (!table) return null
  // Free models publish $0 because credits are not needed to use them; they
  // would drag the floor to zero and turn "worth $100–$150" into a range that
  // reads as "possibly nothing".
  const positive = Object.values(table.values).filter((value) => value > 0)
  if (positive.length === 0) return null
  return {
    capturedAt: CAPTURED_AT,
    source: `${SOURCE_BASE}${table.page}`,
    pool: table.pool,
    min: Math.min(...positive),
    max: Math.max(...positive),
    ...plan === 'max' ? { maxMultiplier: size } : {},
  }
}

/**
 * The official dollar value of one model's share of a plan's monthly credits.
 * This is the allowance denominator used by the model-list quota burn rate.
 * A missing model/table is undefined; a genuinely free model is zero.
 */
export function modelPlanValue(plan, variant, modelName) {
  if (typeof modelName !== 'string' || modelName === '') return undefined
  const size = plan === 'max' ? maxSizeOf(variant) : undefined
  const key = plan === 'max' ? (size === 20 ? 'max-20x' : size === 10 ? 'max-10x' : undefined) : plan
  const table = key === undefined ? undefined : TABLES[key]
  if (!table) return undefined
  if (Object.hasOwn(table.values, modelName)) {
    const value = table.values[modelName]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
  }
  return plan === 'go' ? GO_STANDARD_MONTHLY_VALUE : undefined
}

function sizeFromReport(report, subscription) {
  const direct = [
    report?.monthly?.maxMultiplier,
    report?.monthly?.variant,
    subscription?.maxMultiplier,
  ]
  for (const value of direct) {
    const size = maxSizeOf(value)
    if (size !== undefined) return size
  }
  const monthlyCap = Number(report?.monthly?.cap)
  if (monthlyCap === 150) return 10
  if (monthlyCap === 300) return 20
  // The rolling caps are exact in the API and are the best discriminator when
  // the subscription object only says "max".
  const five = Number(report?.credits?.fiveHour?.cap)
  const weekly = Number(report?.credits?.weekly?.cap)
  const byFive = five === 45 ? 10 : five === 90 ? 20 : undefined
  const byWeekly = weekly === 90 ? 10 : weekly === 180 ? 20 : undefined
  if (byFive !== undefined && byWeekly !== undefined && byFive !== byWeekly) return undefined
  return byFive ?? byWeekly
}

const DECIMAL_AMOUNT = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * A credit amount that may be converted: a finite non-negative number, or a
 * decimal numeral string (the usage surface occasionally quotes counts). Null,
 * booleans, arrays, blanks and objects are not amounts — `Number(null)` and
 * `Number('')` are 0, which would quietly invent a zero balance.
 */
function creditAmountOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '' || !DECIMAL_AMOUNT.test(text)) return undefined
    const number = Number(text)
    return Number.isFinite(number) && number >= 0 ? number : undefined
  }
  return undefined
}

/** The dollar table's own fields are JSON numbers; numeric strings are not accepted. */
function strictNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * What some credits are worth on the same table, as a range.
 *
 * @param dollar - a {@link planDollar} result, or null/undefined.
 * @param credits - the credit amount to convert; negative is not a real
 *   balance and gets no dollar value.
 * @returns `{ min, max }` in dollars, or null when there is no table.
 */
export function dollarRange(dollar, credits) {
  if (dollar === null || typeof dollar !== 'object' || Array.isArray(dollar)) return null
  const amount = creditAmountOf(credits)
  const pool = strictNumber(dollar.pool)
  const min = strictNumber(dollar.min)
  const max = strictNumber(dollar.max)
  if (amount === undefined || pool === undefined || pool <= 0
    || min === undefined || max === undefined || min < 0 || max < min) return null
  return {
    min: amount * min / pool,
    max: amount * max / pool,
  }
}

/**
 * The table for one usage report: the account's own plan when the report
 * states a usable one, otherwise the tier this plugin writes.
 *
 * A subscription object is authoritative evidence. If it exists but carries no
 * mapped plan — Ultra, Teams Pro, Provider, or a failed organization lookup —
 * this returns null instead of silently pricing the configured tier. Max needs
 * one of: `report.monthly.maxMultiplier`, `report.monthly.variant`,
 * `report.monthly.cap`, the rolling caps, or a subscription multiplier. With
 * no discriminator it returns null rather than assuming 10×.
 */
export function reportDollar(report, configuredPlan) {
  const subscription = report?.subscription !== null && typeof report?.subscription === 'object'
    ? report.subscription
    : undefined
  let plan
  if (subscription !== undefined) {
    if (typeof subscription.plan !== 'string' || subscription.plan === '') return null
    plan = subscription.plan
  } else {
    plan = configuredPlan
  }
  if (plan === 'max') {
    const size = sizeFromReport(report, subscription)
    if (size === undefined) return null
    return planDollar('max', { monthly: size === 20 ? 300 : 150 })
  }
  return planDollar(plan)
}
