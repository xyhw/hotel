import CreditAccount from '../models/CreditAccount.mjs';
import CreditLedger from '../models/CreditLedger.mjs';
import CreditOrder from '../models/CreditOrder.mjs';

export const PLAN_MONTH_OPTIONS = [1, 3, 6, 12];

export function getPlanPurchaseDiscount(months = 1) {
  const monthsNum = Number(months || 0);
  if (monthsNum >= 12) return 0.8;
  if (monthsNum >= 6) return 0.9;
  return 1;
}

export function normalizeCreditPoints(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return NaN;
  return Math.floor(num);
}

export function buildCreditAccountSummary(account) {
  const paidBalance = Math.max(0, normalizeCreditPoints(account?.paidBalance || 0) || 0);
  const bonusBalance = Math.max(0, normalizeCreditPoints(account?.bonusBalance || 0) || 0);
  const totalPaidGranted = Math.max(0, normalizeCreditPoints(account?.totalPaidGranted || 0) || 0);
  const totalBonusGranted = Math.max(0, normalizeCreditPoints(account?.totalBonusGranted || 0) || 0);
  const totalPaidConsumed = Math.max(0, normalizeCreditPoints(account?.totalPaidConsumed || 0) || 0);
  const totalBonusConsumed = Math.max(0, normalizeCreditPoints(account?.totalBonusConsumed || 0) || 0);

  return {
    paidBalance,
    bonusBalance,
    totalBalance: paidBalance + bonusBalance,
    totalPaidGranted,
    totalBonusGranted,
    totalPaidConsumed,
    totalBonusConsumed,
  };
}

export function computeCreditDebitSplit(account, points) {
  const totalPoints = normalizeCreditPoints(points);
  if (!Number.isFinite(totalPoints) || totalPoints <= 0) {
    throw new Error('invalid_points');
  }

  const summary = buildCreditAccountSummary(account);
  if (summary.totalBalance < totalPoints) {
    throw new Error('insufficient_credits');
  }

  // 优先消耗赠送积分，减少后续人工退款争议。
  const bonusUsed = Math.min(summary.bonusBalance, totalPoints);
  const paidUsed = totalPoints - bonusUsed;

  return {
    points: totalPoints,
    paidUsed,
    bonusUsed,
  };
}

export function calculatePlanCreditCost(planDefinition, months = 1) {
  const monthsNum = normalizeCreditPoints(months);
  if (!PLAN_MONTH_OPTIONS.includes(monthsNum)) {
    throw new Error('invalid_months');
  }

  const monthlyCost = normalizeCreditPoints(planDefinition?.creditCostMonthly || 0);
  if (!Number.isFinite(monthlyCost) || monthlyCost <= 0) return 0;

  return Math.max(0, Math.round(monthlyCost * monthsNum * getPlanPurchaseDiscount(monthsNum)));
}

export function formatCreditLedger(row) {
  const summary = buildCreditAccountSummary(row);
  return {
    id: row._id,
    direction: row.direction,
    points: normalizeCreditPoints(row.points || 0) || 0,
    paidDelta: normalizeCreditPoints(row.paidDelta || 0) || 0,
    bonusDelta: normalizeCreditPoints(row.bonusDelta || 0) || 0,
    bucket: row.bucket || 'mixed',
    reasonType: row.reasonType || '',
    note: row.note || '',
    operatorId: row.operatorId || null,
    operatorRole: row.operatorRole || '',
    relatedType: row.relatedType || '',
    relatedId: row.relatedId || '',
    paidBalanceAfter: summary.paidBalance,
    bonusBalanceAfter: summary.bonusBalance,
    totalBalanceAfter: summary.totalBalance,
    meta: row.meta || null,
    createdAt: row.createdAt,
  };
}

export function formatCreditOrder(row) {
  return {
    id: row._id,
    orderNo: row.orderNo,
    productType: row.productType,
    productCode: row.productCode,
    months: row.months,
    pointsCost: normalizeCreditPoints(row.pointsCost || 0) || 0,
    paidUsed: normalizeCreditPoints(row.paidUsed || 0) || 0,
    bonusUsed: normalizeCreditPoints(row.bonusUsed || 0) || 0,
    status: row.status,
    activatedAt: row.activatedAt || null,
    activatedUntil: row.activatedUntil || null,
    manualRefundRequired: row.manualRefundRequired === true,
    createdBy: row.createdBy || 'user',
    note: row.note || '',
    createdAt: row.createdAt,
  };
}

export function buildPlanCreditOffers(planDefinitions = []) {
  return (planDefinitions || [])
    .filter((plan) => String(plan?.code || '') !== 'free')
    .map((plan) => {
      const monthlyCost = normalizeCreditPoints(plan?.creditCostMonthly || 0);
      const options = PLAN_MONTH_OPTIONS.map((months) => ({
        months,
        discountRate: getPlanPurchaseDiscount(months),
        totalPoints: calculatePlanCreditCost(plan, months),
      })).filter((item) => item.totalPoints > 0);

      return {
        code: String(plan?.code || ''),
        name: String(plan?.name || ''),
        description: String(plan?.description || ''),
        enabled: plan?.enabled !== false,
        creditCostMonthly: Number.isFinite(monthlyCost) ? monthlyCost : 0,
        options,
      };
    })
    .filter((plan) => plan.enabled !== false && plan.options.length > 0);
}

export async function ensureCreditAccount(userId) {
  return CreditAccount.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

export async function getCreditAccountSummary(userId) {
  const account = await ensureCreditAccount(userId);
  return buildCreditAccountSummary(account);
}

export async function listCreditLedgers(userId, { limit = 20 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit || 20)));
  return CreditLedger.find({ userId }).sort({ createdAt: -1 }).limit(safeLimit).lean();
}

export async function listCreditOrders(userId, { limit = 20 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit || 20)));
  return CreditOrder.find({ userId }).sort({ createdAt: -1 }).limit(safeLimit).lean();
}

export async function grantCredits({
  userId,
  points,
  bucket = 'paid',
  note = '',
  operatorId = null,
  operatorRole = '',
  reasonType = 'admin_recharge',
  relatedType = '',
  relatedId = '',
  meta = null,
}) {
  const totalPoints = normalizeCreditPoints(points);
  if (!Number.isFinite(totalPoints) || totalPoints <= 0) {
    throw new Error('invalid_points');
  }

  const kind = bucket === 'bonus' ? 'bonus' : 'paid';
  const inc = kind === 'bonus'
    ? { bonusBalance: totalPoints, totalBonusGranted: totalPoints }
    : { paidBalance: totalPoints, totalPaidGranted: totalPoints };

  const account = await CreditAccount.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId }, $inc: inc },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const summary = buildCreditAccountSummary(account);
  const ledger = await CreditLedger.create({
    userId,
    direction: 'in',
    points: totalPoints,
    paidDelta: kind === 'paid' ? totalPoints : 0,
    bonusDelta: kind === 'bonus' ? totalPoints : 0,
    bucket: kind,
    reasonType,
    note: String(note || ''),
    operatorId,
    operatorRole: String(operatorRole || ''),
    relatedType: String(relatedType || ''),
    relatedId: String(relatedId || ''),
    paidBalanceAfter: summary.paidBalance,
    bonusBalanceAfter: summary.bonusBalance,
    meta,
  });

  return {
    account: summary,
    ledger: formatCreditLedger(ledger),
  };
}

export async function consumeCredits({
  userId,
  points,
  note = '',
  operatorId = null,
  operatorRole = '',
  reasonType = 'credit_consume',
  relatedType = '',
  relatedId = '',
  meta = null,
}) {
  const totalPoints = normalizeCreditPoints(points);
  if (!Number.isFinite(totalPoints) || totalPoints <= 0) {
    throw new Error('invalid_points');
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await ensureCreditAccount(userId);
    const split = computeCreditDebitSplit(current, totalPoints);
    const bucket = split.paidUsed > 0 && split.bonusUsed > 0
      ? 'mixed'
      : split.paidUsed > 0
        ? 'paid'
        : 'bonus';

    const updated = await CreditAccount.findOneAndUpdate(
      {
        userId,
        paidBalance: { $gte: split.paidUsed },
        bonusBalance: { $gte: split.bonusUsed },
      },
      {
        $inc: {
          paidBalance: -split.paidUsed,
          bonusBalance: -split.bonusUsed,
          totalPaidConsumed: split.paidUsed,
          totalBonusConsumed: split.bonusUsed,
        },
      },
      { new: true }
    );

    if (!updated) continue;

    const summary = buildCreditAccountSummary(updated);
    const ledger = await CreditLedger.create({
      userId,
      direction: 'out',
      points: totalPoints,
      paidDelta: -split.paidUsed,
      bonusDelta: -split.bonusUsed,
      bucket,
      reasonType,
      note: String(note || ''),
      operatorId,
      operatorRole: String(operatorRole || ''),
      relatedType: String(relatedType || ''),
      relatedId: String(relatedId || ''),
      paidBalanceAfter: summary.paidBalance,
      bonusBalanceAfter: summary.bonusBalance,
      meta,
    });

    return {
      account: summary,
      split,
      ledger: formatCreditLedger(ledger),
    };
  }

  throw new Error('credit_balance_conflict');
}
