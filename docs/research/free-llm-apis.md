# Free LLM APIs: 100 providers checked (10 December 2026)

Research for the question "can Less Usage run on a free or very cheap model API?"

## How to read this

Every row has a confidence mark:

| Mark | Meaning |
|---|---|
| ✅ | Two or more recent sources agree, or the provider's own page says so |
| ⚠️ | One source only, or sources disagree. Check the provider's page first |
| ❔ | From earlier knowledge; not confirmed in this round of searching |
| ❌ | Checked: no free API access now (ended, never had one, or paid only) |

Free tiers change almost monthly. Several offers ended in October and November 2026 alone (Hugging Face's monthly credit, Hyperbolic's serverless API, Onomeo's free models). Treat every number here as a lead to verify, not a promise.

Totals: 22 ✅, 22 ⚠️, 46 ❔, 10 ❌.

Each provider name links to its official site or console. The links come from known addresses. They could not be opened from the research environment, so a few may have moved; if one doesn't load, search the provider's name. Onomeo has no link because no official address was found.

---

## A. Model makers and big clouds

| # | Provider | What is free | Data / terms catch | Mark |
|---|---|---|---|---|
| 1 | [Google AI Studio (Gemini API)](https://aistudio.google.com) | Flash and Flash-Lite models; limits shown per project in AI Studio | Free-tier prompts are used to improve Google's products | ✅ |
| 2 | [Mistral La Plateforme](https://console.mistral.ai) | "Free / Experiment" mode, low limits | Free tier requires opting in to data training | ⚠️ |
| 3 | [Cohere](https://dashboard.cohere.com) | Trial key: 1,000 calls a month, 20 per minute for chat | Evaluation only; production needs a paid key | ✅ |
| 4 | [GitHub Models](https://github.com/marketplace/models) | GPT-4.1, GPT-4o and others, daily request caps | Prototyping and experimentation only | ✅ |
| 5 | [NVIDIA NIM (build.nvidia.com)](https://build.nvidia.com) | Many open models (DeepSeek, Kimi, MiniMax, Llama), about 40 per minute | Evaluation only | ✅ |
| 6 | [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) | 10,000 "neurons" a day, 20+ models | Small daily amount | ✅ |
| 7 | [Z.ai (Zhipu, international site)](https://z.ai) | GLM-4.7-Flash and GLM-4.5-Flash, no expiry | Company based in China | ✅ |
| 8 | [Alibaba Cloud Model Studio (international)](https://www.alibabacloud.com/en/product/modelstudio) | About 1M tokens per model for 90 days, Singapore region | Switches to paid when used up unless "Free Quota Only" is turned on (off by default) | ✅ |
| 9 | [Scaleway Generative APIs](https://www.scaleway.com/en/generative-apis/) | 1M free tokens | One source says a card is required | ⚠️ |
| 10 | [OVHcloud AI Endpoints](https://endpoints.ai.cloud.ovh.net) | No sign-up: 2 requests a minute per IP per model | Testers hit rate-limit errors often | ✅ |
| 11 | [AWS Bedrock](https://aws.amazon.com/bedrock/) | Up to $200 new-customer credit | Card required; one-time | ⚠️ |
| 12 | [Google Cloud Vertex AI](https://cloud.google.com/vertex-ai) | $300 new-account credit, 90 days | Card required; one-time | ❔ |
| 13 | [Microsoft Azure AI Foundry](https://ai.azure.com) | $200 new-account credit, 30 days | Card required; one-time | ❔ |
| 14 | [Oracle Cloud (OCI Generative AI)](https://www.oracle.com/artificial-intelligence/generative-ai/generative-ai-service/) | $300 trial credit, 30 days | Card required; one-time | ❔ |
| 15 | [IBM watsonx.ai](https://www.ibm.com/products/watsonx-ai) | Free trial / Lite plan | Trial | ❔ |
| 16 | [Netlify AI Gateway](https://docs.netlify.com) | Usage covered by Netlify credits on some plans | Worth checking: you already pay for Netlify | ❔ |
| 17 | [AI21 Labs](https://studio.ai21.com) | $10 trial credit | One source only | ⚠️ |
| 18 | [Jina AI](https://jina.ai) | 10M tokens per new key | Embeddings, reader and reranking, not chat | ⚠️ |
| 19 | [Perplexity (Sonar API)](https://docs.perplexity.ai) | $5 a month of credit with a Pro subscription | Needs the paid subscription | ❔ |
| 20 | [xAI (Grok)](https://console.x.ai) | Earlier monthly credits and a data-sharing credit programme | Data-sharing programme trades your data for credit | ❔ |
| 21 | [Inception Labs (Mercury)](https://platform.inceptionlabs.ai) | Free tokens on sign-up | Amount not confirmed | ❔ |
| 22 | [Mistral Codestral endpoint](https://docs.mistral.ai/capabilities/code_generation/) | Was free during its beta | May have ended | ❔ |
| 23 | [Upstage (Solar)](https://console.upstage.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 24 | [Reka](https://platform.reka.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 25 | [Sarvam AI](https://www.sarvam.ai) | Free tier reported earlier | Not confirmed | ❔ |
| 26 | [Writer (Palmyra)](https://writer.com) | Trial reported earlier | Not confirmed | ❔ |
| 27 | [Snowflake Cortex](https://www.snowflake.com/en/product/features/cortex/) | Trial account credit | Not an LLM-first service | ❔ |
| 28 | [Databricks Free Edition](https://www.databricks.com/learn/free-edition) | Limited model serving | Not confirmed | ❔ |
| 29 | [OpenAI](https://platform.openai.com) | Nothing: the old $5 trial credit ended | Paid only | ❌ |
| 30 | [Anthropic](https://console.anthropic.com) | Nothing: no free API tier | Paid only | ❌ |

## B. Fast inference hosts (run open models)

| # | Provider | What is free | Data / terms catch | Mark |
|---|---|---|---|---|
| 31 | [Groq](https://console.groq.com) | About 30 per minute, 1,000 a day, small tokens-per-minute cap | Reportedly no training; limits are per account | ✅ |
| 32 | [Cerebras](https://cloud.cerebras.ai) | Sources disagree: ~1M tokens a day with 8K context, or no permanent free tier with a $5 trial | Check the official page | ⚠️ |
| 33 | [SambaNova Cloud](https://cloud.sambanova.ai) | Sources disagree; one says the free tier was retired | Check the official page | ⚠️ |
| 34 | [Fireworks AI](https://fireworks.ai) | $1 credit; 10 per minute until a card is added | One-time | ✅ |
| 35 | [Nebius AI Studio](https://nebius.com) | $1 for 30 days (card), up to $25 via a builder programme | One-time | ⚠️ |
| 36 | [Novita AI](https://novita.ai) | $0.50 credit valid 1 year | One-time | ⚠️ |
| 37 | [DeepInfra](https://deepinfra.com) | Sources disagree: small credit, or card / prepay required | Check | ⚠️ |
| 38 | [Baseten](https://www.baseten.co) | $30 credit | One source only | ⚠️ |
| 39 | [Modal](https://modal.com) | About $30 a month of free compute to host your own model | You run the model yourself | ❔ |
| 40 | [Ollama Cloud](https://ollama.com) | Free tier for cloud models with hourly / daily limits | Not confirmed | ❔ |
| 41 | [Lambda Inference API](https://lambda.ai) | Unknown; the API may have closed | Not confirmed | ❔ |
| 42 | [Friendli AI](https://friendli.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 43 | [Parasail](https://www.parasail.io) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 44 | [kluster.ai](https://www.kluster.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 45 | [Arli AI](https://www.arliai.com) | Small free plan reported earlier | Not confirmed | ❔ |
| 46 | [NLP Cloud](https://nlpcloud.com) | Trial reported earlier | Not confirmed | ❔ |
| 47 | [Cortecs](https://cortecs.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 48 | [Atlas Cloud](https://www.atlascloud.ai) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 49 | [Together AI](https://www.together.ai) | Nothing: $5 minimum purchase to start | Paid only | ❌ |
| 50 | [Hyperbolic](https://www.hyperbolic.ai) | Serverless API retired; GPU rental only | Ended | ❌ |
| 51 | [Chutes](https://chutes.ai) | Pricing FAQ says no free tier at this time | Ended | ❌ |
| 52 | [Featherless](https://featherless.ai) | Paid plans only | Paid only | ❌ |
| 53 | [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers) | The small monthly credit for free accounts was dropped in autumn 2026 | Ended | ❌ |
| 54 | [Replicate](https://replicate.com) | Pay per use | Paid only | ❌ |
| 55 | [Lepton AI](https://www.lepton.ai) | Joined NVIDIA; service folded in | Ended | ❌ |

## C. Routers, gateways and no-sign-up services

| # | Provider | What is free | Data / terms catch | Mark |
|---|---|---|---|---|
| 56 | [OpenRouter (":free" models)](https://openrouter.ai/models?q=free) | 20 per minute, 50 a day across all free models (1,000 a day after buying $10 of credit) | Logging depends on the host behind each free model | ✅ |
| 57 | [Vercel AI Gateway](https://vercel.com/ai-gateway) | $5 of credit every month on the free plan, eligible models only | Stops if you buy gateway credit; a card may be needed | ✅ |
| 58 | [Kilo Code Gateway](https://kilo.ai) | 200 requests an hour per IP, free models only | Built for its own coding tool | ✅ |
| 59 | [Pollinations](https://pollinations.ai) | No sign-up: 1 request every 15 seconds; more with a key | Rotating models; can stop at any time | ✅ |
| 60 | [AI Horde](https://aihorde.net) | Volunteer-run, no sign-up, queue-based | Volunteers' machines see your prompts | ✅ |
| 61 | [LLM7.io](https://llm7.io) | Sources disagree: keyless 2 per minute, or a token needed | Check | ⚠️ |
| 62 | [AIHubMix](https://aihubmix.com) | Some free models | Terms changed in late November 2026 | ⚠️ |
| 63 | [ClawLabs free-ai-models](https://github.com/ClawLabsAI/free-ai-models) | One endpoint that routes to whichever free model is up | Third-party router | ⚠️ |
| 64 | [Puter.js](https://docs.puter.com) | Free for the developer: each end user signs in to Puter and covers their own use | Browser-only, so it doesn't fit a server relay | ❔ |
| 65 | [Requesty](https://www.requesty.ai) | Router; free credit reported earlier | Not confirmed | ❔ |
| 66 | [Poe API](https://creator.poe.com/docs) | Uses points from a Poe subscription | Needs a subscription | ❔ |
| 67 | Onomeo (no official link found) | Free models removed in early November 2026 | Ended | ❌ |

## D. China

Most Chinese platforms need a Chinese phone number, and some need real-name verification. Their terms are written for users in China.

| # | Provider | What is free | Data / terms catch | Mark |
|---|---|---|---|---|
| 68 | [Zhipu BigModel (智谱开放平台)](https://open.bigmodel.cn) | GLM-4-Flash free; 20M tokens for new users; 30 concurrent requests | Free models are dropped as versions retire | ✅ |
| 69 | [Tencent Cloud TokenHub](https://www.tencentcloud.com/act/pro/tokenhub) | 1M tokens per model for 90 days (Kimi-K2.6, MiniMax-M3, DeepSeek-V4 and more); offer runs to 31 Dec 2026 | Ends this month | ✅ |
| 70 | [Alibaba Bailian (阿里云百炼)](https://bailian.console.aliyun.com) | About 1M tokens per model for 3 months (Qwen, DeepSeek, Kimi, MiniMax) | Sources disagree on expiry | ✅ |
| 71 | [Volcengine Ark (火山方舟, Doubao)](https://www.volcengine.com/product/ark) | 500K tokens per model, plus 2M tokens a day as a "collaboration reward" | The daily reward is tied to a data-sharing programme | ✅ |
| 72 | [iFlytek Spark Lite (讯飞星火)](https://xinghuo.xfyun.cn/sparkapi) | Permanently free | 5 per minute (or 2 per second, sources differ); own protocol, not OpenAI-compatible | ✅ |
| 73 | [SiliconFlow (硅基流动)](https://cloud.siliconflow.cn) | 15+ free models, small sign-up credit | Tight per-model rate limits on the free models | ✅ |
| 74 | [Gitee AI / MoArk (模力方舟)](https://ai.gitee.com) | 100 calls a day | Official FAQ: you must buy a resource pack (any amount) first | ✅ |
| 75 | [Baidu Qianfan (百度千帆)](https://console.bce.baidu.com/qianfan/) | 1M tokens per model, or a 90M-token new-user pack (sources disagree) | ERNIE Speed / Lite were free before; check now | ⚠️ |
| 76 | [Tencent Hunyuan (腾讯混元)](https://cloud.tencent.com/product/hunyuan) | 1M shared tokens for 1 year | Old platform is closing | ⚠️ |
| 77 | [ModelScope (魔搭) API-Inference](https://www.modelscope.cn) | About 55 free models with a daily call cap | Exact cap not confirmed | ⚠️ |
| 78 | [Moonshot Kimi (月之暗面)](https://platform.moonshot.cn) | ¥15 voucher for new users | One-time | ⚠️ |
| 79 | [DeepSeek](https://platform.deepseek.com) | New-account credit (one source: ~1M tokens, 3 days) | One-time; amount unconfirmed | ⚠️ |
| 80 | [Qwen (通义) free tier](https://github.com/QwenLM/qwen-code) | 100 requests a day | Chinese phone number required | ⚠️ |
| 81 | [iFlytek Astron MaaS (讯飞星辰)](https://maas.xfyun.cn) | ¥0 per million tokens | Was a limited-time offer in March 2026 | ⚠️ |
| 82 | [01.AI (零一万物)](https://platform.lingyiwanwu.com) | Sign-up credit | Amount not stated | ⚠️ |
| 83 | [Baidu AI Studio (星河社区)](https://aistudio.baidu.com) | Free ERNIE tokens for developers | Not confirmed | ❔ |
| 84 | [StepFun (阶跃星辰)](https://platform.stepfun.com) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 85 | [Infini-AI (无问芯穹)](https://cloud.infini-ai.com) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 86 | [PPIO (派欧云)](https://ppio.com) | New-user voucher reported earlier | Not confirmed | ❔ |
| 87 | [Meituan LongCat](https://longcat.chat/platform) | Daily free token quota reported earlier | Not confirmed | ❔ |
| 88 | [Xiaomi MiMo](https://platform.xiaomimimo.com) | Limited-time free model reported earlier | Not confirmed | ❔ |
| 89 | [Baichuan (百川)](https://platform.baichuan-ai.com) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 90 | [SenseTime SenseNova (日日新)](https://platform.sensenova.cn) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 91 | [Huawei Cloud MaaS (华为云)](https://www.huaweicloud.com/product/modelarts/studio.html) | Free tokens for hosted DeepSeek reported earlier | Not confirmed | ❔ |
| 92 | [JD Cloud Yanxi (京东言犀)](https://www.jdcloud.com) | Trial reported earlier | Not confirmed | ❔ |
| 93 | [Kuaishou StreamLake (KAT-Coder)](https://www.streamlake.ai) | Free coding model offer reported earlier | Not confirmed | ❔ |
| 94 | [360 Zhinao (360智脑)](https://ai.360.com) | Sign-up credit reported earlier | Not confirmed | ❔ |
| 95 | [China Telecom Cloud Xirang (天翼云息壤)](https://www.ctyun.cn) | Free tokens for hosted models reported earlier | Not confirmed | ❔ |
| 96 | [UCloud / Compshare (优刻得)](https://www.compshare.cn) | Free tokens for hosted models reported earlier | Not confirmed | ❔ |
| 97 | [Sophnet (算能)](https://sophnet.com) | Free tokens reported earlier | Not confirmed | ❔ |
| 98 | [Qiniu Cloud AI (七牛云)](https://www.qiniu.com/ai) | New-user tokens reported earlier | Not confirmed | ❔ |
| 99 | [MiniMax (international and China)](https://www.minimax.io) | No standing free tier (free only through TokenHub or Bailian) | Check | ❔ |
| 100 | [Moonshot international (platform.moonshot.ai)](https://platform.moonshot.ai) | New-user credit reported earlier | Not confirmed | ❔ |

---

## What this means for Less Usage

Less Usage sends customers' code and files to the reader model. So a provider has to clear four bars, not just "is it free":

1. **No training on customer data.** This rules out the free tiers of Google Gemini and Mistral, Volcengine's daily reward, xAI's data-sharing credits, AI Horde and most anonymous endpoints. Our Privacy page and Terms promise customers' content isn't kept or reused.
2. **Allowed for a business serving other people.** GitHub Models, NVIDIA NIM and Cohere trial keys are for testing only. Many free tiers ban reselling or production use.
3. **Limits are per account, not per customer.** Groq's 1,000 requests a day would be shared by every Less Usage customer. One busy customer could use it up by lunchtime.
4. **Big enough context and good enough accuracy.** Cerebras's free tier caps context at about 8K tokens, which is too small for the large files Less Usage exists to read.

Options that pass most of the bars, for a small launch:

- **Cloudflare Workers AI:** 10,000 neurons a day. It doesn't train on your data and allows commercial use, but the amount is small.
- **Vercel AI Gateway:** $5 a month, routed to paid providers under their normal (no-training) business terms.
- **Netlify AI Gateway:** worth checking first, because you already pay for Netlify. No new account or subscription.
- **Z.ai GLM Flash:** free with no expiry, but the company is in China. That needs a line in the Privacy page and is a decision for you.

**My recommendation is unchanged.** Keep Haiku as the reader and add a platform-wide monthly budget for free AI usage, for example $20–25. When the budget runs out, customers fall back to their own credit or key. The cost is known in advance, nothing trains on customer data, and quality stays where the session test measured it. A free provider can be added later as a second reader behind a switch, once you've picked one and read its current terms.

## Sources

Searches run on 10 December 2026. Most are aggregator blogs, so figures were cross-checked where possible.

- [OpenRouter: Free LLM API in 2026, 13 options compared](https://openrouter.ai/blog/tutorials/free-llm-apis-compared/)
- [continuumcode.ai: Free LLM API, real daily limits](https://continuumcode.ai/guides/free-llm-api/)
- [scriptrun.ai: Free LLM API providers, limits and real catches](https://scriptrun.ai/blog/free-llm-api-providers-limits-and-real-catches)
- [wotai.co: Best free LLM APIs (live-probed)](https://wotai.co/blog/best-free-llm-apis)
- [freellmapi.co: Free LLM API rate limits](https://freellmapi.co/free-llm-api-rate-limits)
- [freellmapi.co: LLM API without sign-up](https://freellmapi.co/free-llm-api-no-signup)
- [freeinference.dev: Free LLM API directory](https://freeinference.dev/)
- [freellm.today](https://freellm.today/)
- [gravity.fast: Free LLM API tiers](https://gravity.fast/data/free-llm-api-tiers/)
- [freellmapi.link](https://freellmapi.link/)
- [freellmapihub.com: Free LLM API list, Dec 2026](https://freellmapihub.com/)
- [plugsky.com: Free LLM API limits](https://plugsky.com/free-llm-api)
- [0xzr freellmpool providers list](https://0xzr.github.io/freellmpool/free-llm-api-providers-list.html)
- [Moh4696/free-llm-credits (GitHub)](https://github.com/Moh4696/free-llm-credits)
- [mnfst/awesome-free-llm-apis (GitHub)](https://github.com/mnfst/awesome-free-llm-apis)
- [ClawLabsAI/free-ai-models (GitHub)](https://github.com/ClawLabsAI/free-ai-models)
- [inferencehub.org: Free LLM APIs](https://inferencehub.org/best/free-llm-apis)
- [dreamprompting.com: 24 free LLM APIs compared](https://dreamprompting.com/blog/free-llm-apis-compared-2026)
- [free-llm.com: What changed in October 2026](https://free-llm.com/guides/free-llm-apis-october-2026-what-changed)
- [free-llm.com](https://free-llm.com/)
- [perq.sh: LLM API credits guide](https://perq.sh/blog/llm-api-ai-credits-guide)
- [klymentiev.com: Free LLM APIs, tested nightly](https://klymentiev.com/blog/free-llm-api)
- [klymentiev.com: Hugging Face Inference API free tier gone](https://klymentiev.com/blog/huggingface-inference-api)
- [developersdigest.tech: Free API tiers and data terms](https://www.developersdigest.tech/models/free-api)
- [aifree.dev: Free AI API credits](https://aifree.dev/free-api-credits)
- [flatkey.ai: Free LLM APIs 2026](https://flatkey.ai/blog/free-llm-apis-2026)
- [that.promo: Free AI API credits](https://that.promo/free-ai-api-credits)
- [tokenmix.ai: 15 best free LLM APIs](https://tokenmix.ai/blog/free-llm-api)
- [DEV: Free LLM API tiers in October 2026](https://dev.to/tariqnasser/free-llm-api-tiers-in-october-2026-whats-left-and-how-i-chain-them-227l)
- [DEV: 9 free LLM APIs compared](https://dev.to/aifree/9-free-llm-apis-compared-rate-limits-card-rules-and-the-catch-2026-3hhj)
- [DEV: New free LLM API credits, mid-November 2026](https://dev.to/shiva_prasad_cc614c6ee026/new-free-llm-api-credits-added-in-mid-november-2026-4fbh)
- [Gemini API terms](https://ai.google.dev/gemini-api/terms-archive/terms_10_07_25)
- [Tencent Cloud TokenHub (official)](https://www.tencentcloud.com/act/pro/tokenhub)
- [Gitee AI getting started (official)](https://ai.gitee.com/docs/getting-started)
- [Gitee AI FAQ (official)](https://ai.gitee.com/docs/FAQ)
- [Tencent Cloud developer: 2026 free API quotas](https://cloud.tencent.com/developer/article/2626756)
- [Zhihu: 2026 free LLM API roundup](https://zhuanlan.zhihu.com/p/2050524686992380835)
- [Zhihu: 2026 free quota list](https://zhuanlan.zhihu.com/p/2011764188717016119)
- [Zhihu: Bailian / Hunyuan guide](https://zhuanlan.zhihu.com/p/2011551559968896157)
- [CSDN: 30+ free platforms](https://blog.csdn.net/lxx309707872/article/details/159698599)
- [hangge.com: Free LLM API roundup](https://www.hangge.com/blog/cache/detail_5047.html)
- [LLM Abacus: the "free forever" myth](https://www.llmabacus.com/articles/free-llm-api-forever-myth-2026)
- [igetoken.com: iFlytek Spark free tokens](https://igetoken.com/models/xunfei/)
- [uuaihub.com: 20+ free platforms](https://www.uuaihub.com/blog/free-ai-api-guide-2026/)
- [china-llm.com: Chinese LLM API free tiers](https://china-llm.com/blog/chinese-llm-api-free-tiers)
- [freellm.net: China free LLM ecosystem](https://freellm.net/blog/china-free-llm-ecosystem)
- [therouter.ai: Chinese LLM API providers compared](https://therouter.ai/blog/chinese-llm-api-providers-comparison-2026-h2/)
- [DEV: China LLM API benchmark 2026](https://dev.to/bx166/china-llm-api-benchmark-2026-prices-speed-and-setup-guide-56al)
- [laojin.blog: NVIDIA free API key](https://laojin.blog/blog/20260420_nvidia_free_api_key)
