// src/services/aiAdviceLlm.mjs
import axios from 'axios';
import crypto from 'crypto';
import { getAiEngineConfig } from './aiEngineConfig.mjs';
import { createEngineRouter, buildEngineAdapters } from './engineRouter.mjs';
import RangeAdviceCache from '../models/RangeAdviceCache.mjs';
import RangeAdviceLog from '../models/RangeAdviceLog.mjs';
import OperationLog from '../models/OperationLog.mjs';
import { getUserEntitlements } from './entitlements.mjs';
import { runAdviceGuards, hasAdvicePayload } from './adviceGuards.mjs';
import { getAdvicePromptId, getPrompt, resolveSystemPrompt } from './promptRegistry.mjs';

// LLM 文案清洗（2026-10-19）：实测出现过中文句尾挂英文幻觉碎片（「价格明显偏低了 Holt」）。
// 只清「中文句子末尾孤立的英文单词」，不动句中品牌名/房型名。
export function sanitizeAdviceText(v) {
  if (typeof v !== 'string') return '';
  let s = v.trim();
  if (!s) return '';
  // 句尾（结尾或句末标点前）的孤立英文单词（前一个字符是中文）→ 剔除
  // 注意后面必须直接跟标点/结尾，跟空格不算句尾（否则「汉庭 Hilton 都比你便宜」会误伤品牌名）
  s = s.replace(/([\u4e00-\u9fa5])\s*[A-Za-z]{2,}(?=[。，、；：！？]|$)/gu, '$1');
  // 重复标点压缩（「。。」→「。」）
  s = s.replace(/([。，、；：！？])\1+/gu, '$1');
  return s.trim();
}

function pickText(v) {
  return sanitizeAdviceText(v);
}

function safeJsonParse(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {}

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try { return JSON.parse(fenced[1]); } catch {}
  }

  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(text.slice(first, last + 1)); } catch {}
  }
  return null;
}

export async function getAiAdviceConfig() {
  return getAiEngineConfig();
}

function normalizeProvider(provider = '') {
  const v = String(provider || '').trim().toLowerCase();
  if (v === 'claude' || v === 'anthropic') return 'claude';
  if (v === 'gemini') return 'gemini';
  return 'openai-compatible';
}

function stripTrailingSlash(url = '') {
  return String(url || '').replace(/\/$/, '');
}

function extractProviderText(provider, resp) {
  if (provider === 'claude') {
    const blocks = Array.isArray(resp?.data?.content) ? resp.data.content : [];
    return blocks.map((x) => x?.text || '').join('\n').trim();
  }
  if (provider === 'gemini') {
    return resp?.data?.candidates?.[0]?.content?.parts?.map((x) => x?.text || '').join('\n').trim() || '';
  }
  return resp?.data?.choices?.[0]?.message?.content || '';
}

async function requestProviderJson(cfg, { systemPrompt, userContent }) {
  const provider = normalizeProvider(cfg?.provider);
  const baseUrl = stripTrailingSlash(cfg?.baseUrl);

  if (provider === 'claude') {
    const resp = await axios.post(
      `${baseUrl}/messages`,
      {
        model: cfg.model,
        max_tokens: cfg.maxTokens,
        temperature: cfg.temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userContent }],
      },
      {
        timeout: cfg.timeoutMs,
        headers: {
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
      }
    );
    return { provider, resp, text: extractProviderText(provider, resp) };
  }

  if (provider === 'gemini') {
    const resp = await axios.post(
      `${baseUrl}/models/${cfg.model}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userContent }] }],
        generationConfig: {
          temperature: cfg.temperature,
          maxOutputTokens: cfg.maxTokens,
          responseMimeType: 'application/json',
        },
      },
      {
        timeout: cfg.timeoutMs,
        headers: { 'content-type': 'application/json' },
      }
    );
    return { provider, resp, text: extractProviderText(provider, resp) };
  }

  // openai-compatible 主路径：免费中转抖动大，超时/网络错误重试 1 次
  const postChat = () => axios.post(
    `${baseUrl}/chat/completions`,
    {
      model: cfg.model,
      temperature: cfg.temperature,
      max_tokens: cfg.maxTokens,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    },
    {
      timeout: cfg.timeoutMs,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
    }
  );
  let resp;
  try {
    resp = await postChat();
  } catch (err) {
    const retriable = err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''))
      || /ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket/i.test(String(err?.code || '') + String(err?.message || ''));
    if (!retriable) throw err;
    resp = await postChat();
  }
  return { provider, resp, text: extractProviderText(provider, resp) };
}

export async function fetchAvailableModels(configInput = null) {
  const cfg = configInput || await getAiEngineConfig();
  const provider = normalizeProvider(cfg?.provider);
  const baseUrl = stripTrailingSlash(cfg?.baseUrl);
  if (!cfg?.apiKey || !baseUrl) throw new Error('missing_api_key_or_base_url');

  if (provider === 'claude') {
    const resp = await axios.get(`${baseUrl}/models`, {
      timeout: cfg.timeoutMs,
      headers: {
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
    });
    return (resp?.data?.data || []).map((x) => ({ id: x.id, label: x.display_name || x.id }));
  }

  if (provider === 'gemini') {
    const resp = await axios.get(`${baseUrl}/models?key=${encodeURIComponent(cfg.apiKey)}`, {
      timeout: cfg.timeoutMs,
    });
    return (resp?.data?.models || []).map((x) => ({
      id: String(x.name || '').replace(/^models\//, ''),
      label: x.displayName || String(x.name || '').replace(/^models\//, ''),
    }));
  }

  const resp = await axios.get(`${baseUrl}/models`, {
    timeout: cfg.timeoutMs,
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
  });
  return (resp?.data?.data || []).map((x) => ({ id: x.id, label: x.id }));
}

export async function testAiModel(configInput = null) {
  const cfg = configInput || await getAiEngineConfig();
  if (!cfg?.model || !cfg?.apiKey || !cfg?.baseUrl) throw new Error('missing_model_or_auth');
  const startedAt = Date.now();
  const { text } = await requestProviderJson(cfg, {
    systemPrompt: '你是一个测试助手。输出严格 JSON。',
    userContent: JSON.stringify({ ping: true, task: '返回 {"ok":true,"message":"pong"}' }),
  });
  const parsed = safeJsonParse(text);
  if (!parsed || parsed.ok !== true) throw new Error('invalid_test_response');
  return {
    ok: true,
    provider: normalizeProvider(cfg.provider),
    model: cfg.model,
    durationMs: Date.now() - startedAt,
    message: parsed.message || 'pong',
  };
}

/**
 * 生成缓存 key：hotelId + scope + promptVersion + baseAdvice 摘要
 */
// B2.3 配额窗口：北京时间（UTC+8）自然月/自然日边界（酒店运营按北京时间看账期）
export function shanghaiMonthStart(now = new Date(), offsetMonths = 0) {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth() + offsetMonths, 1) - 8 * 3600 * 1000);
}
export function shanghaiDayStart(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()) - 8 * 3600 * 1000);
}

// B2.3 月度 AI 研判配额上下文；exhausted=true 表示本月已用满（回退规则版建议）。
// 仅在即将真实调用 LLM 前调用：缓存命中 / LLM 未启用路径不查不记。
// user 缺省（无 _id）不限不记，防御内部无 user 调用点；读取失败 fail-open 不阻塞建议生成。
async function resolveAiQuota(user) {
  if (!user?._id) return null;
  try {
    const ent = await getUserEntitlements(user);
    const limit = Math.max(0, Math.floor(Number(ent?.aiAdviceMonthlyLimit) || 0));
    if (limit <= 0) return null; // 0 = 不限
    const monthStart = shanghaiMonthStart();
    const used = await OperationLog.countDocuments({
      userId: user._id,
      action: 'ai.advice.generate',
      createdAt: { $gte: monthStart },
    });
    if (used >= limit) {
      return {
        limit,
        used,
        exhausted: true,
        resetAt: shanghaiMonthStart(new Date(), 1).toISOString(),
        message: '本月 AI 研判次数已用完，升级专业版可解锁更多次数',
      };
    }
    return { limit, used, exhausted: false };
  } catch {
    return null;
  }
}

export function makeCacheKey({ hotelId, scope, promptVersion, baseAdvice }) {
  const digest = crypto
    .createHash('sha1')
    .update(JSON.stringify({ hotelId, scope, promptVersion, summary: baseAdvice?.summary || '', sampleCount: baseAdvice?.sampleCount }))
    .digest('hex')
    .slice(0, 16);
  return `range:${hotelId}:${scope}:${promptVersion}:${digest}`;
}

/**
 * 写日志（fire-and-forget，不影响主流程）
 */
async function writeLog(fields) {
  try {
    await RangeAdviceLog.create(fields);
  } catch {}
}

/**
 * 带缓存 + 日志的 rangeAdvice 生成入口
 */
// —— 引擎路由器单例：主引擎熔断时自动走兑底列表 ——
// 状态机：healthy --连续2次失败--> open(10分钟) --TTL过期--> half-open --成功--> healthy
// 配置指纹变化时重建路由器（换引擎/换兑底列表后立即生效）
let _router = null;
let _routerFingerprint = '';

export function callViaRouter(cfg, { systemPrompt, userContent }) {
  const fingerprint = JSON.stringify({
    baseUrl: cfg.baseUrl, model: cfg.model, apiKey: cfg.apiKey,
    fallbacks: (cfg.fallbacks || []).map(f => [f.baseUrl, f.model, f.apiKey]),
  });
  if (!_router || _routerFingerprint !== fingerprint) {
    const { primary, fallbacks } = buildEngineAdapters(cfg, requestProviderJson);
    _router = createEngineRouter({
      primary,
      fallbacks,
      failureThreshold: 2,
      cooldownMs: 10 * 60 * 1000,
    });
    _routerFingerprint = fingerprint;
  }
  return _router.call({ systemPrompt, userContent });
}

export function getRouterStatus() {
  return _router ? _router.status() : null;
}

export async function applyLlmAdviceIfEnabled({ scope, hotel, baseAdvice, extra = {}, user = null }) {
  const cfg = await getAiAdviceConfig();
  const hotelId = hotel?.hotelId || '';
  const hotelName = hotel?.hotelName || '';
  // 按 scope 取对应子配置：point（采集点建议，默认不缓存）与 range（H5 区间建议，默认 10 分钟）
  // 旧 bug：point 也误用了 range 的 cacheTtlSec=600，导致采集后 10 分钟内建议不更新
  const scopeCfg = scope === 'point' ? (cfg?.pointAdvice || {}) : (cfg?.rangeAdvice || {});
  // 提示词版本从注册表读（改 prompt → 版本递增 → 旧缓存自动失效）
  const promptId = getAdvicePromptId();
  const promptDef = getPrompt(promptId);
  const promptVersion = scopeCfg.promptVersion || promptDef?.version || 'v1';
  const cacheTtlSec = scopeCfg.cacheTtlSec ?? (scope === 'point' ? 0 : 600);
  const cacheKey = makeCacheKey({ hotelId, scope, promptVersion, baseAdvice });

  // --- 1. 未启用 LLM ---
  if (!cfg.enabled || !cfg.model || !cfg.baseUrl || !cfg.apiKey) {
    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: false,
      status: 'fallback', reason: 'disabled_or_missing_config',
      model: cfg.model || '',
    });
    return {
      ...baseAdvice,
      llmMeta: { used: false, reason: 'disabled_or_missing_config' },
    };
  }

  // --- 2. 命中缓存 ---
  if (cacheTtlSec > 0) {
    try {
      const cached = await RangeAdviceCache.findOne({
        cacheKey,
        expiresAt: { $gt: new Date() },
      }).lean();
      if (cached) {
        await writeLog({
          hotelId, hotelName, scope, cacheKey, promptVersion,
          cacheHit: true, usedLlm: false,
          status: 'cache_hit', durationMs: 0, model: cfg.model,
        });
        return {
          ...cached.advice,
          llmMeta: {
            ...(cached.advice?.llmMeta || {}),
            cacheHit: true,
            cacheKey,
          },
        };
      }
    } catch {}
  }

  // --- 2.5 B2.3 月度 AI 配额（缓存命中在上一节已返回，此处仅约束真实 LLM 调用）---
  const quotaCtx = await resolveAiQuota(user);
  if (quotaCtx?.exhausted) {
    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: false,
      status: 'fallback', reason: 'quota_exhausted',
      model: cfg.model,
    });
    return {
      ...baseAdvice,
      llmMeta: { used: false, reason: 'quota_exhausted', quota: quotaCtx },
    };
  }

  // --- 3. 调用 LLM ---
  const t0 = Date.now();

  const payload = {
    scope,
    hotel: {
      hotelId,
      hotelName,
      roomCount: hotel?.roomCount ?? null,
      renovationTime: hotel?.renovationTime || '',
    },
    basis: baseAdvice?.basis || {},
    sampleCount: baseAdvice?.sampleCount ?? null,
    summary: baseAdvice?.summary || '',
    trend: baseAdvice?.trend || '',
    inventory: baseAdvice?.inventory || '',
    action: baseAdvice?.action || '',
    actionData: baseAdvice?.actionData || null,
    // 全量信号透传（2026-10-18）：让 LLM 看到结构化判断而非只有 basis 数字
    priceSignals: baseAdvice?.priceSignals || null,
    historicalPatterns: baseAdvice?.historicalPatterns || null,
    adviceReview: baseAdvice?.adviceReview?.summaryText
      ? { summary: baseAdvice.adviceReview.summaryText }
      : null,
    // 第三轮补全：竞对画像/房型分层/节假日（2026-10-18）
    competitorProfiles: baseAdvice?.competitorProfiles || null,
    roomTier: baseAdvice?.roomTier || null,
    holidaySignal: baseAdvice?.holidaySignal || null,
    extra,
  };

  const systemPrompt = resolveSystemPrompt(promptId, scopeCfg.promptOverride);

  try {
    // 引擎路由：主引擎（cli 等）熔断时自动走兑底列表，全挂抛错由 fallbackToRules 兑底
    const { provider, text, engineName, engineModel } = await callViaRouter(cfg, {
      systemPrompt,
      userContent: JSON.stringify(payload),
    });
    const parsed = safeJsonParse(text);
    const durationMs = Date.now() - t0;

    // 结构校验（2026-10-19）：空壳 JSON 不算成功。思考型模型（qwen3.8）会先输出
    // 推理文本再给答案，HTTP 成功但 JSON 可能是空对象/残缺结构——不拦会污染
    // 缓存、虚耗配额、让 llmMeta.used 失真。至少一段文案非空或 actionData 非空才算。
    if (!parsed || typeof parsed !== 'object' || !hasAdvicePayload(parsed)) {
      throw new Error('invalid_llm_json');
    }

    const merged = {
      ...baseAdvice,
      summary: pickText(parsed.summary) || baseAdvice.summary,
      trend: pickText(parsed.trend) || baseAdvice.trend,
      inventory: pickText(parsed.inventory) || baseAdvice.inventory,
      action: pickText(parsed.action) || baseAdvice.action,
      actionData: {
        ...(baseAdvice.actionData || {}),
        ...(parsed.actionData || {}),
      },
    };

    // 输出护栏（2026-10-19）：把「不编造数字」从提示词承诺变成事后硬校验。
    // 校验不通过 → 回退规则版（宁可建议平淡，不能发错数字给老板）。
    const guards = runAdviceGuards(merged, payload, { lengthLimits: promptDef?.lengthLimits });
    if (!guards.ok) {
      await writeLog({
        hotelId, hotelName, scope, cacheKey, promptVersion,
        cacheHit: false, usedLlm: true,
        status: 'fallback', reason: 'guard_failed',
        durationMs: Date.now() - t0, model: engineModel || cfg.model,
      });
      return {
        ...baseAdvice,
        llmMeta: {
          used: false,
          reason: 'guard_failed',
          guardViolations: guards.violations,
          guardWarnings: guards.bannedHits,
          provider, engine: engineName || 'primary',
          promptVersion, generatedAt: new Date(),
        },
      };
    }

    merged.llmMeta = {
      used: true,
      provider,
      model: engineModel || cfg.model,
      engine: engineName || 'primary',
      promptVersion,
      generatedAt: new Date(),
      durationMs,
      cacheHit: false,
      cacheKey,
      ...(guards.bannedHits.length ? { guardWarnings: guards.bannedHits } : {}),
      ...(guards.warnings.length ? { guardLengthWarnings: guards.warnings.map(w => `${w.field}:${w.actual}>${w.limit}`) } : {}),
    };

    // 写缓存
    if (cacheTtlSec > 0) {
      try {
        await RangeAdviceCache.findOneAndUpdate(
          { cacheKey },
          {
            hotelId, scope, promptVersion,
            advice: merged,
            expiresAt: new Date(Date.now() + cacheTtlSec * 1000),
          },
          { upsert: true, new: true }
        );
      } catch {}
    }

    // B2.3 记账：LLM 生成成功计 1 次月配额；同 (user, hotel, 自然日) 去重，
    // 避免同店当天反复刷新（缓存过期后）连续烧配额。fire-and-forget，不阻塞返回。
    try {
      if (user?._id) {
        const dayStart = shanghaiDayStart();
        const dup = await OperationLog.findOne({
          userId: user._id,
          action: 'ai.advice.generate',
          'detail.hotelId': hotelId,
          createdAt: { $gte: dayStart },
        }).select('_id').lean();
        if (!dup) {
          await OperationLog.create({
            userId: user._id,
            action: 'ai.advice.generate',
            target: hotelName || hotelId,
            detail: { hotelId, scope, promptVersion },
            result: 'success',
          });
        }
      }
    } catch {}

    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: true,
      status: 'success', durationMs, model: engineModel || cfg.model,
    });

    return merged;

  } catch (err) {
    const durationMs = Date.now() - t0;
    const routerState = getRouterStatus();
    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: true,
      status: cfg.fallbackToRules ? 'fallback' : 'error',
      durationMs, reason: err?.message || 'llm_error', model: cfg.model,
      engineState: routerState ? routerState.state : undefined,
    });

    if (!cfg.fallbackToRules) throw err;
    return {
      ...baseAdvice,
      llmMeta: { used: false, reason: err?.message || 'llm_error', cacheHit: false },
    };
  }
}
