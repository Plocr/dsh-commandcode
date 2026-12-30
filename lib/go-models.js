/**
 * Verified Command Code Go model catalog snapshot (public catalog).
 *
 * Source: official CLI 1.100.3 bundle uses GET /provider/v1/models?view=client
 * as its remote model catalog (embedded catalog as fallback). The endpoint was
 * fetched on 2026-12-28 without a credential; model eligibility follows the CLI
 * bundle plan access rules for individual-go / individual-go-v1:
 *   hidden !== true, category === "opensource", and minimumPlan rank <= plan rank.
 * This produced the 70 models below out of 144 catalog entries.
 *
 * `upstreamInputModalities` is the vendor catalog truth for auditing. The DSH Go
 * adapter currently rejects image/file inputs explicitly (fail-closed), so the
 * provider catalog advertises text only via `inputModalities`.
 *
 * Reviewable snapshot: regenerate only after re-verifying a new catalogVersion
 * and a live Go request; never add model ids by hand. Display names refreshed
 * against the official Go pricing catalog on 2026-12-30 (DeepSeek V4.1 Flash
 * 1214 / Fast 1214); ids and eligibility remain unchanged.
 */

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) deepFreeze(value[key])
  }
  return value
}

export const GO_MODEL_SNAPSHOT = deepFreeze({
  "schemaVersion": 1,
  "capturedAt": "2026-12-28",
  "sourceEndpoint": "https://api.commandcode.ai/provider/v1/models?view=client",
  "sourceCatalogVersion": "8b7e791c1520d73e2b41fc336971713f3a64dc93914725525cd041fa3d201814",
  "sourceRefreshAfterSeconds": 900,
  "upstreamModelCount": 144,
  "eligibleModelCount": 70,
  "planScope": "individual-go / individual-go-v1",
  "filterRule": "hidden !== true && category === \"opensource\" && minimumPlan rank <= plan rank (CLI 1.100.3 model access rules); aliases omitted",
  "models": [
    {
      "id": "gpt-6-luna",
      "name": "GPT-6 Luna",
      "contextWindow": 1050000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "gpt-5.6-luna",
      "name": "GPT-5.6 Luna",
      "contextWindow": 1050000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4-pro",
      "name": "DeepSeek V4 Pro (latest)",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "off",
        "high",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4-flash",
      "name": "DeepSeek V4 Flash (latest)",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "off",
        "high",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4-flash-vision-exp",
      "name": "DeepSeek V4 Flash Vision (exp)",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4-flash-fast",
      "name": "DeepSeek V4 Flash Fast",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4.1-flash",
      "name": "DeepSeek V4.1 Flash 1214 (latest)",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "deepseek/deepseek-v4.1-flash-fast",
      "name": "DeepSeek V4.1 Flash Fast 1214 (latest)",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "moonshotai/Kimi-K3.2-Flash",
      "name": "Kimi K3.2 Flash",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "moonshotai/Kimi-K3.1-Pro",
      "name": "Kimi K3.1 Pro",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "moonshotai/Kimi-K3",
      "name": "Kimi K3",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "moonshotai/Kimi-K2.7-Code",
      "name": "Kimi K2.7 Code",
      "contextWindow": 256000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "moonshotai/Kimi-K2.7-Code-Highspeed",
      "name": "Kimi K2.7 Code HighSpeed",
      "contextWindow": 262000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "moonshotai/Kimi-K2.5",
      "name": "Kimi K2.5",
      "contextWindow": 256000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "z-ai/glm-5.3-flash",
      "name": "GLM-5.3 Flash",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 131072,
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "z-ai/glm-5.3-flashx",
      "name": "GLM-5.3 FlashX",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 131072,
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "zai-org/GLM-5.3",
      "name": "GLM-5.3",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "zai-org/GLM-5.2",
      "name": "GLM-5.2",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "high",
        "max"
      ]
    },
    {
      "id": "zai-org/GLM-5.2-Fast",
      "name": "GLM-5.2 Fast",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "zai-org/GLM-5.1",
      "name": "GLM-5.1",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "zai-org/GLM-5",
      "name": "GLM-5",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "minimax/minimax-m4",
      "name": "MiniMax M4",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "minimax/minimax-m3.1-flash",
      "name": "MiniMax M3.1 Flash",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "MiniMaxAI/MiniMax-M3",
      "name": "MiniMax M3",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "MiniMaxAI/MiniMax-M2.7",
      "name": "MiniMax M2.7",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "MiniMaxAI/MiniMax-M2.5",
      "name": "MiniMax M2.5",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "ornith/ornith-1.5-122b",
      "name": "Ornith 1.5 122B",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "xiaomi/mimo-v2.6-pro",
      "name": "MiMo V2.6 Pro",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high"
      ]
    },
    {
      "id": "xiaomi/mimo-v2.6-flash",
      "name": "MiMo V2.6 Flash",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high"
      ]
    },
    {
      "id": "Qwen/Qwen4-Max",
      "name": "Qwen 4 Max",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "low",
        "high",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.8-Omni-Flash",
      "name": "Qwen 3.8 Omni Flash",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 131072,
      "reasoning": [
        "low",
        "medium",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.8-Max-0902",
      "name": "Qwen 3.8 Max 0902",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.8-Max",
      "name": "Qwen 3.8 Max",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.8-27B",
      "name": "Qwen 3.8 27B",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 32768,
      "reasoning": [
        "low",
        "medium",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.8-Flash",
      "name": "Qwen 3.8 Flash",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "xhigh"
      ]
    },
    {
      "id": "Qwen/Qwen3.7-Max",
      "name": "Qwen 3.7 Max",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "Qwen/Qwen3.7-Plus",
      "name": "Qwen 3.7 Plus",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "Qwen/Qwen3.7-Flash",
      "name": "Qwen 3.7 Flash",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "Qwen/Qwen3.6-Max-Preview",
      "name": "Qwen 3.6 Max Preview",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "Qwen/Qwen3.6-Plus",
      "name": "Qwen 3.6 Plus",
      "contextWindow": 200000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "meituan/LongCat-2.0",
      "name": "LongCat 2.0",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "stepfun/Step-3.7-Flash",
      "name": "Step 3.7 Flash",
      "contextWindow": 256000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "stepfun/Step-3.5-Flash",
      "name": "Step 3.5 Flash",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "tencent/hy3-paid",
      "name": "Tencent Hy3",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "tencent/hy4",
      "name": "Tencent Hy4",
      "contextWindow": 1024000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "tencent/hy4.1-flash",
      "name": "Tencent Hy4.1 Flash",
      "contextWindow": 1024000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high"
      ]
    },
    {
      "id": "tencent/hy4-flash",
      "name": "Tencent Hy4 Flash",
      "contextWindow": 1024000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high"
      ]
    },
    {
      "id": "tencent/hy4-preview",
      "name": "Tencent Hy4 Preview",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "nvidia/nemotron-3-ultra-550b-a55b",
      "name": "Nemotron 3 Ultra",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "nvidia/nemotron-3.5-super-vl",
      "name": "Nemotron 3.5 Super VL",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "thinkingmachines/inkling",
      "name": "Inkling",
      "contextWindow": 256000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "thinkingmachines/inkling-small",
      "name": "Inkling Small",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ]
    },
    {
      "id": "thinkingmachines/inkling-2-mini",
      "name": "Inkling 2 Mini",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "low",
        "medium",
        "high",
        "max"
      ]
    },
    {
      "id": "thinkingmachines/inkling-2-small",
      "name": "Inkling 2 Small",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 128000,
      "reasoning": [
        "low",
        "medium",
        "high",
        "max"
      ]
    },
    {
      "id": "recursive/flint-v1.1:free",
      "name": "Flint 1.1",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text"
      ]
    },
    {
      "id": "reflection/beam-contributor:free",
      "name": "Beam 1.0 Contributor",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text"
      ],
      "maxTokens": 131072,
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "stealth/glyph-cluster:free",
      "name": "Glyph Cluster",
      "contextWindow": 256000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text"
      ],
      "maxTokens": 256000,
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh"
      ]
    },
    {
      "id": "stealth/crux-alpha:free",
      "name": "Crux Alpha",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": false,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "off",
        "high"
      ]
    },
    {
      "id": "inclusionai/ling-3.1-flash",
      "name": "Ling 3.1 Flash",
      "contextWindow": 262144,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "maxTokens": 32768,
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "inclusionai/ling-3.1-flash-1019",
      "name": "Ling 3.1 Flash 1019",
      "contextWindow": 1000000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "maxTokens": 262144,
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "meta/muse-spark-open",
      "name": "Muse Spark Open",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "meta/muse-ember",
      "name": "Muse Ember",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image",
        "file"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "meta/muse-ember-1.1",
      "name": "Muse Ember 1.1",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image",
        "file"
      ],
      "reasoning": [
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ]
    },
    {
      "id": "xai/grok-4.5",
      "name": "Grok 4.5",
      "contextWindow": 500000,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "mistral/mistral-large-4",
      "name": "Mistral Large 4",
      "contextWindow": 524288,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "maxTokens": 262144,
      "reasoning": [
        "low",
        "medium",
        "high"
      ]
    },
    {
      "id": "mistral/mistral-5-flash",
      "name": "Mistral 5 Flash",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "mistral/mistral-5-nano",
      "name": "Mistral 5 Nano",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "amazon/ergo-1.0",
      "name": "Ergo 1.0",
      "contextWindow": 1048576,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text"
      ],
      "maxTokens": 131072
    },
    {
      "id": "subquadratic/subq-savant-1.5",
      "name": "SubQ Savant 1.5",
      "contextWindow": 4194304,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    },
    {
      "id": "subquadratic/subq-savant-1.4",
      "name": "SubQ Savant 1.4",
      "contextWindow": 4194304,
      "minimumPlan": "individual-go",
      "category": "opensource",
      "zdr": true,
      "upstreamInputModalities": [
        "text",
        "image"
      ],
      "reasoning": [
        "low",
        "high",
        "max"
      ]
    }
  ]
})

const DSH_SUPPORTED_INPUT_MODALITIES = Object.freeze(['text'])

/** Provider catalog entries in the shape consumed by `createGoProviderAdapter`. */
export const GO_PROVIDER_MODELS = deepFreeze(GO_MODEL_SNAPSHOT.models.map((model) => ({
  id: model.id,
  name: model.name,
  contextWindow: model.contextWindow,
  ...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
  inputModalities: DSH_SUPPORTED_INPUT_MODALITIES,
  ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
})))

/** Fresh list for the runtime `models` provider; entries stay frozen. */
export function goProviderModels() {
  return GO_PROVIDER_MODELS
}

/**
 * Go catalog view with the shared context-window cap applied. The frozen
 * snapshot and its verified counts stay untouched; only the per-call catalog
 * objects are copied when a positive cap actually lowers a model's window.
 */
export function goProviderModelsWithCap(maxContextWindow) {
  const models = goProviderModels()
  if (!Number.isSafeInteger(maxContextWindow) || maxContextWindow <= 0) return models
  return models.map((model) => Number.isSafeInteger(model.contextWindow) && model.contextWindow > maxContextWindow
    ? { ...model, contextWindow: maxContextWindow } : model)
}

/** True only when a verified, non-empty Go catalog snapshot is present. */
export function isGoModelCatalogReady() {
  return GO_MODEL_SNAPSHOT.eligibleModelCount > 0 && GO_PROVIDER_MODELS.length > 0
}
