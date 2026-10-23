// src/services/digestAdvisor.mjs
// 晨报综合建议（2026-10-19）
//
// 为什么需要：晨报的「今天优先看」原来是规则算的（凡 up/down 都列出来），
// 答不了老板真正的问题——「为什么优先动这家？另外几家为什么可以等着？」
// 跨店判断需要一次 LLM 推理（不是每店一次，是整体一次）。
//
// 铁律：晨报不能因为 LLM 挂了就发不出去 → 任何失败都静默回退规则版。

import { getAiEngineConfig } from './aiEngineConfig.mjs';
import { getPrompt, getDigestPromptId } from './promptRegistry.mjs';
import { checkGrounding, checkBannedTerms } from './adviceGuards.mjs';

const DIR_TEXT = { up: '提价', down: '降价', hold: '稳住', hold_or_up: '守住并伺机提价' };

/** 宽容 JSON 解析：模型有时会包 ```json 代码块或前后带解释文字 */
function safeParseFromText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try { return JSON.parse(text); } catch {}
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) { try { return JSON.parse(fenced[1]); } catch {} }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(text.slice(first, last + 1)); } catch {}
  }
  return null;
}

/** 默认 LLM 调用器：复用引擎路由（与单店建议同一套主/备引擎） */
async function defaultCallLlm(systemPrompt, payload) {
  const cfg = await getAiEngineConfig();
  if (!cfg?.enabled || !cfg?.model) return { ok: false, text: '', error: 'llm_disabled' };
  const { callViaRouter } = await import('./aiAdviceLlm.mjs');
  try {
    const r = await callViaRouter(cfg, {
      systemPrompt,
      userContent: JSON.stringify(payload),
    });
    return { ok: true, text: r?.text || '' };
  } catch (err) {
    return { ok: false, text: '', error: err?.message || 'llm_error' };
  }
}

/** 规则回退：按「有明确调价方向的店」挑优先项 */
function buildRuleFallback(hotels) {
  const actionable = hotels.filter(h => h.direction === 'up' || h.direction === 'down');
  if (!actionable.length) {
    return {
      used: false,
      overview: hotels.length
        ? `今天 ${hotels.length} 家店都没有明确的调价信号，维持在现价、傍晚看订单再决定即可。`
        : '今天还没有可用的门店数据。',
      priorityHotelName: '',
      reason: '',
    };
  }
  const first = actionable[0];
  const others = hotels.filter(h => h.hotelId !== first.hotelId);
  const tail = others.length ? `另外 ${others.length} 家按各自建议维持即可。` : '';
  return {
    used: false,
    overview: `今天优先动${first.hotelName}（${DIR_TEXT[first.direction] || '调价'}）：${first.summary || first.action || ''}${tail}`,
    priorityHotelName: first.hotelName,
    reason: DIR_TEXT[first.direction] || '',
  };
}

/**
 * 生成晨报综合建议。
 * @param {Array} hotels [{hotelId, hotelName, price, soldOutRate, direction, action, summary, reasonSignals}]
 * @param {object} deps { callLlm? }（测试可注入）
 * @returns {{used:boolean, overview:string, priorityHotelName:string, reason:string}}
 */
export async function buildDigestOverview(hotels, deps = {}) {
  const list = Array.isArray(hotels) ? hotels.filter(Boolean) : [];
  const callLlm = typeof deps.callLlm === 'function'
    ? deps.callLlm
    : (sys, payload) => defaultCallLlm(sys, payload);

  const fallback = buildRuleFallback(list);
  if (!list.length) return fallback;

  const promptId = getDigestPromptId();
  const promptDef = getPrompt(promptId);
  if (!promptDef) return fallback;

  // 只喂必要字段，减少 token 和幻觉面
  const payload = {
    date: new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }),
    hotels: list.map(h => ({
      hotelName: h.hotelName,
      price: h.price ?? null,
      soldOutRate: h.soldOutRate ?? null,
      direction: h.direction || null,
      directionText: DIR_TEXT[h.direction] || '',
      summary: h.summary || '',
      action: h.action || '',
      reasonSignals: Array.isArray(h.reasonSignals) ? h.reasonSignals.slice(0, 6) : [],
    })),
  };

  try {
    const r = await callLlm(promptDef.system, payload);
    if (!r?.ok || !r.text) return fallback;
    const parsed = safeParseFromText(r.text);
    if (!parsed || typeof parsed !== 'object') return fallback;

    const overview = typeof parsed.overview === 'string' ? parsed.overview.trim() : '';
    if (!overview) return fallback;

    // 护栏：总览里不能出现输入里没有的数字（跨店总览最容易被"合理推测"带跑）
    const grounding = checkGrounding(overview, payload);
    if (!grounding.ok) return fallback;
    if (!checkBannedTerms(overview).ok) return fallback;

    // 优先店必须是真实存在的店名（LLM 可能编一个不存在的名字）
    const nameRaw = typeof parsed.priorityHotelName === 'string' ? parsed.priorityHotelName.trim() : '';
    const matched = list.find(h => nameRaw && String(h.hotelName || '').includes(nameRaw))
      || list.find(h => nameRaw && nameRaw.includes(String(h.hotelName || '')));

    return {
      used: true,
      overview,
      priorityHotelName: matched?.hotelName || nameRaw,
      reason: typeof parsed.reason === 'string' ? parsed.reason.trim() : '',
    };
  } catch {
    return fallback;
  }
}

export default { buildDigestOverview };
