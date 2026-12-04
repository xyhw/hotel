// src/services/adviceGuards.mjs
// AI 建议输出校验（2026-10-19）
//
// 为什么需要：提示词里写「数字只能引用输入数据里已有的，禁止编造」，但那是口头约定，
// LLM 照样会编。这里做事后硬校验——把「不编造」从承诺变成机制。
//
// 关键设计：LLM 会做合理推算（今天 254，提价 3% → 说 262），不能要求数字精确出现在输入里。
// 所以用「与输入所有数字的最小相对距离」分档：
//   ≤5%   直接命中/四舍五入，通过
//   5-20% 合理推算，通过（记 warning，不拦）
//   >20%  判编造，拦截
// 小数字（≤10）豁免：那是「3 家对手」「5 天后」这类计数/天数，不是价格断言。

/** 递归收集输入里的所有数值（只认 number 类型，字符串数字不算） */
export function collectNumbers(input, acc = []) {
  if (input == null) return acc;
  if (typeof input === 'number') {
    if (Number.isFinite(input)) acc.push(input);
    return acc;
  }
  if (Array.isArray(input)) {
    for (const v of input) collectNumbers(v, acc);
    return acc;
  }
  if (typeof input === 'object') {
    for (const v of Object.values(input)) collectNumbers(v, acc);
  }
  return acc;
}

/**
 * 从中文文案里抽数字条目。
 * 识别：¥123 / 123元 / 123% / +3% / 第 12 个 / 12 间房 / 3 天
 */
export function extractAdviceNumbers(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const out = [];
  // 金额：¥123 或 123 元
  for (const m of text.matchAll(/¥\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*元/g)) {
    const raw = m[1] ?? m[2];
    out.push({ kind: 'money', value: Number(raw), text: m[0] });
  }
  // 百分比：3% / 12.5%
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)) {
    out.push({ kind: 'percent', value: Number(m[1]), text: m[0] });
  }
  // 计数/量词：12 间 / 3 天 / 第 12 个 / 4 家
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(?:间|家|天|个|档|次|周)/g)) {
    out.push({ kind: 'count', value: Number(m[1]), text: m[0] });
  }
  return out;
}

/** 小数字豁免阈值：≤ 该值的数字视为计数/天数，不做落地校验 */
const SMALL_NUMBER_EXEMPT = 10;
/** 相对距离容差：超过此值记警告（保留 AI 文案，不整条作废） */
const GROUNDING_TOLERANCE = 0.2;
/**
 * 相对距离阻断阈值（2026-10-31 误杀治理）：偏差 >35% 判定编造并整条回退。
 * 20%~35% 属口径差异/合理推算区间（如按 +3%~+35% 幅度算出的目标价），只记警告。
 * 旧行为在 20% 就阻断，导致大量正常建议被作废退回规则版，用户感知「AI 变笨」；
 * 但也不能太松——388 元的房报到 899 元是明显编造，必须拦住。
 */
const GROUNDING_BLOCK_TOLERANCE = 0.35;
/**
 * 合理推算区间：LLM 会把「今日价 × 提价幅度」算成具体金额（¥197 × 1.03 = ¥203），
 * 这个值并不在输入里但完全合法。所以对每个输入价格 P，把 [P×0.75, P×1.35]
 * 视为推导出的允许区间（覆盖 -25% ~ +35% 的调价幅度）。
 * 只对 ≥100 的价格量级推导——避免把百分数（如 64%）推成区间造成误放行。
 */
const DERIVED_PRICE_RANGE = { lo: 0.75, hi: 1.35 };
const DERIVE_MIN_VALUE = 100;

/** 构建允许数字集：原始输入数字 + 由价格推导的区间边界 */
function buildAllowedSet(payload) {
  const raw = collectNumbers(payload);
  const allowed = [...raw];
  for (const v of raw) {
    if (Math.abs(v) < DERIVE_MIN_VALUE) continue;
    allowed.push(v * DERIVED_PRICE_RANGE.lo, v * DERIVED_PRICE_RANGE.hi);
  }
  return allowed;
}

/**
 * 数字落地校验。
 * @returns {{ok:boolean, violations:Array<{value:number,text:string,kind:string,nearest?:number,relDist?:number}>}}
 */
export function checkGrounding(text, payload) {
  const items = extractAdviceNumbers(text);
  if (!items.length) return { ok: true, violations: [] };
  const allowed = buildAllowedSet(payload);
  if (!allowed.length) return { ok: true, violations: [] };

  const nearestOf = (value) => {
    let nearest = null;
    let bestRel = Infinity;
    for (const a of allowed) {
      const denom = Math.max(Math.abs(a), Math.abs(value), 1);
      const rel = Math.abs(value - a) / denom;
      if (rel < bestRel) {
        bestRel = rel;
        nearest = a;
      }
    }
    return { nearest, bestRel };
  };

  const violations = [];
  for (const item of items) {
    if (Math.abs(item.value) <= SMALL_NUMBER_EXEMPT) continue;
    const { nearest, bestRel } = nearestOf(item.value);

    // 百分比只告警、不阻断：它多半是策略阈值（「订单占比低于 40% 就回调」），
    // 不是对输入数据的断言。把这类建议整条作废，用户只会看到规则模板。
    if (item.kind === 'percent') {
      if (bestRel > GROUNDING_TOLERANCE) {
        violations.push({ ...item, severity: 'warn', nearest, relDist: Number(bestRel.toFixed(3)) });
      }
      continue;
    }

    if (bestRel > GROUNDING_BLOCK_TOLERANCE) {
      violations.push({ ...item, severity: 'block', nearest, relDist: Number(bestRel.toFixed(3)) });
    } else if (bestRel > GROUNDING_TOLERANCE) {
      violations.push({ ...item, severity: 'warn', nearest, relDist: Number(bestRel.toFixed(3)) });
    }
  }
  return { ok: violations.every(v => v.severity !== 'block'), violations };
}

/** 长度校验：超限字段指出（只记警告，不拦截——展示层可截断，不必丢弃整条建议） */
export function checkLength(merged, limits = {}) {
  if (!merged || typeof merged !== 'object') return { ok: true, violations: [] };
  const violations = [];
  for (const [field, max] of Object.entries(limits)) {
    const v = merged[field];
    if (typeof v !== 'string') continue;
    if (v.length > max) {
      violations.push({ type: 'length', severity: 'warn', field, actual: v.length, limit: max });
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * LLM 输出结构校验（2026-10-19）：空壳 JSON 不算成功。
 * 背景：思考型模型（如 qwen3.8）先输出推理文本再给答案，HTTP 成功但 JSON 可能是
 * 空对象/残缺结构。不拦的话：llmMeta.used=true 但实际是规则文案 → 污染缓存、
 * 虚耗配额、复盘统计失真。
 * 判据：四段文案（summary/trend/inventory/action）至少一段非空，或 actionData 为非空对象。
 */
export function hasAdvicePayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const textFields = ['summary', 'trend', 'inventory', 'action'];
  for (const f of textFields) {
    if (typeof parsed[f] === 'string' && parsed[f].trim()) return true;
  }
  const ad = parsed.actionData;
  if (ad && typeof ad === 'object' && !Array.isArray(ad) && Object.keys(ad).length > 0) return true;
  return false;
}

/** 行业术语黑名单：老板听不懂的词 */
const BANNED_TERMS = [
  '去化', '转化率', '收益管理', 'RevPAR', 'ADR', 'OCC', 'RPK',
  '间夜量', '客单价指标', '均价指数', '渗透率', 'GMV',
];

export function checkBannedTerms(text) {
  if (typeof text !== 'string' || !text) return { ok: true, hits: [] };
  const hits = BANNED_TERMS.filter(t => text.includes(t));
  return { ok: hits.length === 0, hits };
}

const VALID_DIRECTIONS = new Set(['up', 'down', 'hold', 'hold_or_up']);

/** 默认长度上限（与 v5 提示词契约对齐，避免护栏与提示词两处漂移） */
export const DEFAULT_LENGTH_LIMITS = {
  summary: 110,
  trend: 260,
  inventory: 160,
  action: 300,
};

/**
 * 汇总校验：一次跑完所有护栏。
 *
 * 分级设计（2026-10-19）：
 * - 阻断级（block）：编造数字 / 非法方向 → 整条回退规则版（宁可平淡，不能发错数）
 * - 警告级（warn）：长度超限 / 术语 → 照常输出，只记录（展示层能截断，没必要作废整条建议）
 */
export function runAdviceGuards(merged, payload, options = {}) {
  const limits = options.lengthLimits || DEFAULT_LENGTH_LIMITS;
  const violations = [];

  // ① 方向合法性（非法方向会让下游展示/回看统计错乱）—— 阻断
  const dir = merged?.actionData?.direction;
  if (dir != null && !VALID_DIRECTIONS.has(dir)) {
    violations.push({ type: 'direction', severity: 'block', value: dir });
  }

  // ② 数字落地：四段文案逐个校验 —— 阻断（核心信任护栏）
  const textFields = ['summary', 'trend', 'inventory', 'action'];
  for (const f of textFields) {
    const g = checkGrounding(merged?.[f], payload);
    for (const v of g.violations) {
      // 2026-10-31：severity 由 checkGrounding 分级给出（百分比只告警，严重编造才阻断）
      violations.push({ type: 'grounding', field: f, ...v });
    }
  }

  // ③ 长度上限 —— 警告（展示层可截断）
  const lengthResult = checkLength(merged, limits);
  violations.push(...lengthResult.violations);

  // ③-b 执行清单 steps（v4）：房型名防编造 + 目标价可溯源 —— 阻断
  // 仅在本轮输入确实带了本店房型列表时才校验房型名，避免旧 payload 被误拦。
  const steps = Array.isArray(merged?.actionData?.steps) ? merged.actionData.steps : [];
  if (steps.length) {
    const roomNames = new Set(
      (Array.isArray(payload?.rooms) ? payload.rooms : [])
        .map((r) => String(r?.name || '').trim())
        .filter(Boolean),
    );
    const allowedForSteps = buildAllowedSet(payload);

    steps.forEach((step, index) => {
      const room = String(step?.room || '').trim();
      if (room && roomNames.size && !roomNames.has(room)) {
        violations.push({ type: 'room_name', severity: 'block', field: 'steps', index, value: room });
      }

      const target = Number(step?.targetPrice);
      if (Number.isFinite(target) && Math.abs(target) > SMALL_NUMBER_EXEMPT && allowedForSteps.length) {
        let bestRel = Infinity;
        for (const a of allowedForSteps) {
          const denom = Math.max(Math.abs(a), Math.abs(target), 1);
          const rel = Math.abs(target - a) / denom;
          if (rel < bestRel) bestRel = rel;
        }
        if (bestRel > GROUNDING_BLOCK_TOLERANCE) {
          violations.push({
            type: 'grounding',
            severity: 'block',
            field: 'steps',
            index,
            value: target,
            relDist: Number(bestRel.toFixed(3)),
          });
        } else if (bestRel > GROUNDING_TOLERANCE) {
          violations.push({
            type: 'grounding',
            severity: 'warn',
            field: 'steps',
            index,
            value: target,
            relDist: Number(bestRel.toFixed(3)),
          });
        }
      }
    });
  }

  // ④ 术语黑名单 —— 警告
  const bannedHits = [];
  for (const f of textFields) {
    const r = checkBannedTerms(merged?.[f]);
    if (!r.ok) bannedHits.push(...r.hits.map(h => `${f}:${h}`));
  }

  const blocking = violations.filter(v => v.severity === 'block');
  const warnings = violations.filter(v => v.severity === 'warn');
  return {
    ok: blocking.length === 0,
    violations: blocking,
    warnings,
    bannedHits,
  };
}

export default {
  collectNumbers,
  extractAdviceNumbers,
  checkGrounding,
  checkLength,
  checkBannedTerms,
  runAdviceGuards,
  hasAdvicePayload,
  DEFAULT_LENGTH_LIMITS,
};
