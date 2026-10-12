// src/services/aiAdviceLlm.mjs
import axios from 'axios';
import crypto from 'crypto';
import { getAiEngineConfig } from './aiEngineConfig.mjs';
import RangeAdviceCache from '../models/RangeAdviceCache.mjs';
import RangeAdviceLog from '../models/RangeAdviceLog.mjs';
import OperationLog from '../models/OperationLog.mjs';
import { getUserEntitlements } from './entitlements.mjs';

function pickText(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function safeJsonParse(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {}

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try { return JSON.parse(fenced[1]); } catch (_) {}
  }

  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(text.slice(first, last + 1)); } catch (_) {}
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

  const resp = await axios.post(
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
  } catch (_) {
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
  } catch (_) {}
}

/**
 * 带缓存 + 日志的 rangeAdvice 生成入口
 */
export async function applyLlmAdviceIfEnabled({ scope, hotel, baseAdvice, extra = {}, user = null }) {
  const cfg = await getAiAdviceConfig();
  const hotelId = hotel?.hotelId || '';
  const hotelName = hotel?.hotelName || '';
  const rangeCfg = cfg?.rangeAdvice || {};
  const promptVersion = rangeCfg.promptVersion || 'v1';
  const cacheTtlSec = rangeCfg.cacheTtlSec ?? 600;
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
    } catch (_) {}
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
    extra,
  };

  const systemPrompt = [
    '你是酒店收益管理分析助手。',
    '基于输入的结构化数据给出更严谨的建议。',
    '输出必须是 JSON 对象，不要输出任何解释文字。',
    '字段要求：summary, trend, inventory, action, actionData。',
    'actionData 结构：{direction:"up|down|hold|hold_or_up",adjustPercent:number,inventoryAction:string,reasonSignals:string[],confidence:number}',
    '如果证据不足，保持保守建议并降低 confidence。',
  ].join('\n');

  try {
    const { provider, text } = await requestProviderJson(cfg, {
      systemPrompt,
      userContent: JSON.stringify(payload),
    });
    const parsed = safeJsonParse(text);
    const durationMs = Date.now() - t0;

    if (!parsed || typeof parsed !== 'object') {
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
      llmMeta: {
        used: true,
        provider,
        model: cfg.model,
        promptVersion,
        generatedAt: new Date(),
        durationMs,
        cacheHit: false,
        cacheKey,
      },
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
      } catch (_) {}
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
    } catch (_) {}

    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: true,
      status: 'success', durationMs, model: cfg.model,
    });

    return merged;

  } catch (err) {
    const durationMs = Date.now() - t0;
    await writeLog({
      hotelId, hotelName, scope, cacheKey, promptVersion,
      cacheHit: false, usedLlm: true,
      status: cfg.fallbackToRules ? 'fallback' : 'error',
      durationMs, reason: err?.message || 'llm_error', model: cfg.model,
    });

    if (!cfg.fallbackToRules) throw err;
    return {
      ...baseAdvice,
      llmMeta: { used: false, reason: err?.message || 'llm_error', cacheHit: false },
    };
  }
}
