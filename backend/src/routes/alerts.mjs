// src/routes/alerts.mjs - 预警管理
import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';
import Alert from '../models/Alert.mjs';
import AlertRule from '../models/AlertRule.mjs';
import ScrapeRecord from '../models/ScrapeRecord.mjs';
import dayjs from 'dayjs';
import { ensureBaselineAlertRules } from '../services/alertRuleDefaults.mjs';
import { getUserEntitlements } from '../services/entitlements.mjs';

const router = Router();

function buildAlertSummaryQuery(userId, reqQuery = {}) {
  const { hotelId, type, severity, favorite } = reqQuery;
  const since = dayjs().subtract(30, 'day').toDate();
  const query = { userId, sentAt: { $gte: since } };
  if (hotelId) query.hotelId = hotelId;
  if (type) query.type = type;
  if (severity) query.severity = severity;
  if (favorite === 'true') query.isFavorite = true;
  return query;
}

function pickRulePayload(body = {}) {
  return {
    name: body.name,
    description: body.description || '',
    enabled: body.enabled !== false,
    scope: body.scope === 'hotel' ? 'hotel' : 'global',
    hotelId: body.scope === 'hotel' ? String(body.hotelId || '') : '',
    metric: body.metric,
    operator: body.operator || 'gte',
    threshold: Number(body.threshold ?? 0),
    thresholdMax: body.thresholdMax === null || body.thresholdMax === undefined ? null : Number(body.thresholdMax),
    severity: ['low', 'medium', 'high'].includes(body.severity) ? body.severity : 'medium',
    cooldownMinutes: Math.max(1, Number(body.cooldownMinutes || 60)),
    notifyMode: body.notifyMode === 'silent' ? 'silent' : 'immediate',
    actionSuggestion: body.actionSuggestion || '',
  };
}

function pickLowestRoomName(record) {
  const rooms = Array.isArray(record?.rooms) ? record.rooms : [];
  const sorted = rooms
    .filter((r) => Number(r?.minPrice || 0) > 0)
    .sort((a, b) => Number(a.minPrice || 0) - Number(b.minPrice || 0));
  return sorted[0]?.name || rooms[0]?.name || '';
}

async function enrichAlertFacts(userId, alerts = []) {
  const list = alerts.map((row) => (typeof row.toObject === 'function' ? row.toObject() : { ...row }));

  await Promise.all(list.map(async (alert) => {
    const basis = alert?.basis && typeof alert.basis === 'object' ? { ...alert.basis } : null;
    if (!basis || !alert?.scrapeRecordId) return alert;
    if (basis.metric !== 'price_change_pct') return alert;
    if (basis.currentValue && basis.previousValue && basis.roomName) {
      alert.basis = basis;
      return alert;
    }

    const current = await ScrapeRecord.findOne(
      { _id: alert.scrapeRecordId, userId },
      { minPrice: 1, rooms: 1, date: 1 }
    ).lean();
    if (!current) return alert;

    const prevDate = current.date ? dayjs(current.date).subtract(1, 'day').format('YYYY-MM-DD') : '';
    let prev = null;
    if (prevDate) {
      prev = await ScrapeRecord.findOne(
        { userId, hotelId: alert.hotelId, date: prevDate },
        { minPrice: 1, rooms: 1 }
      ).lean();
    }

    basis.currentValue = basis.currentValue ?? Number(current.minPrice || 0);
    basis.previousValue = basis.previousValue ?? Number(prev?.minPrice || 0);
    basis.roomName = basis.roomName || pickLowestRoomName(current) || pickLowestRoomName(prev);
    alert.basis = basis;
    return alert;
  }));

  return list;
}

router.get('/summary', authenticate, async (req, res, next) => {
  try {
    const query = buildAlertSummaryQuery(req.user._id, req.query);
    const [total, unreadCount, pendingCount, resolvedCount, ignoredCount, favoriteCount] = await Promise.all([
      Alert.countDocuments(query),
      Alert.countDocuments({ ...query, isRead: false }),
      Alert.countDocuments({ ...query, status: { $in: ['pending', 'processing'] } }),
      Alert.countDocuments({ ...query, status: 'resolved' }),
      Alert.countDocuments({ ...query, status: 'ignored' }),
      Alert.countDocuments({ ...query, isFavorite: true }),
    ]);

    res.json({
      total,
      unreadCount,
      pendingCount,
      resolvedCount,
      ignoredCount,
      favoriteCount,
    });
  } catch (err) { next(err); }
});

// GET /api/alerts - 预警列表（最近30天）
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { hotelId, type, unread, status, severity, favorite, page = 1, limit = 20 } = req.query;
    const query = buildAlertSummaryQuery(req.user._id, { hotelId, type, severity, favorite });
    if (status === 'pending') query.status = { $in: ['pending', 'processing'] };
    else if (status) query.status = status;
    if (unread === 'true') query.isRead = false;

    const pageNum = Math.max(1, Number(page || 1));
    const pageSize = Math.min(50, Math.max(1, Number(limit || 20)));
    const skip = (pageNum - 1) * pageSize;
    const summaryQuery = buildAlertSummaryQuery(req.user._id, { hotelId, type, severity, favorite });

    const [alerts, total, unreadCount, pendingCount, resolvedCount, ignoredCount, favoriteCount] = await Promise.all([
      Alert.find(query).sort({ status: 1, severity: -1, sentAt: -1 }).skip(skip).limit(pageSize),
      Alert.countDocuments(query),
      Alert.countDocuments({ ...summaryQuery, isRead: false }),
      Alert.countDocuments({ ...summaryQuery, status: { $in: ['pending', 'processing'] } }),
      Alert.countDocuments({ ...summaryQuery, status: 'resolved' }),
      Alert.countDocuments({ ...summaryQuery, status: 'ignored' }),
      Alert.countDocuments({ ...summaryQuery, isFavorite: true }),
    ]);

    const enrichedAlerts = await enrichAlertFacts(req.user._id, alerts);

    res.json({
      alerts: enrichedAlerts,
      unreadCount,
      pendingCount,
      resolvedCount,
      ignoredCount,
      favoriteCount,
      page: pageNum,
      limit: pageSize,
      total,
      hasMore: skip + alerts.length < total,
    });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/read - 标记已读
router.patch('/read', authenticate, async (req, res, next) => {
  try {
    const { ids } = req.body; // 传 ids 数组则标记指定，否则全部标记
    const query = { userId: req.user._id };
    if (ids?.length) query._id = { $in: ids };
    await Alert.updateMany(query, { isRead: true });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/:id/status - 流转状态（pending/processing/resolved/ignored）
router.patch('/:id/status', authenticate, async (req, res, next) => {
  try {
    const { status, note = '' } = req.body || {};
    const allowed = ['pending', 'processing', 'resolved', 'ignored', 'expired'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'invalid_status' });
    }

    const patch = { status, handledNote: note };
    if (status === 'resolved' || status === 'ignored') {
      patch.handledBy = req.user._id;
      patch.handledAt = new Date();
      patch.isRead = true;
    }

    const row = await Alert.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      patch,
      { new: true }
    );
    if (!row) return res.status(404).json({ error: 'alert_not_found' });
    res.json({ ok: true, alert: row });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/:id/note - 备注此预警（前端语义），底层状态映射为 resolved
router.patch('/:id/note', authenticate, async (req, res, next) => {
  try {
    const { note = '', noteTag = '' } = req.body || {};

    const row = await Alert.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      {
        status: 'resolved',
        handledNote: String(note || ''),
        noteTag: String(noteTag || ''),
        handledBy: req.user._id,
        handledAt: new Date(),
        isRead: true,
      },
      { new: true }
    );

    if (!row) return res.status(404).json({ error: 'alert_not_found' });
    res.json({ ok: true, alert: row });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/:id/ignore - 忽略此预警（可记录忽略原因）
router.patch('/:id/ignore', authenticate, async (req, res, next) => {
  try {
    const { reason = '', note = '' } = req.body || {};

    const row = await Alert.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      {
        status: 'ignored',
        ignoreReason: String(reason || ''),
        handledNote: String(note || ''),
        handledBy: req.user._id,
        handledAt: new Date(),
        isRead: true,
      },
      { new: true }
    );

    if (!row) return res.status(404).json({ error: 'alert_not_found' });
    res.json({ ok: true, alert: row });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/ignore-batch - 一键忽略（默认忽略全部待处理）
router.patch('/ignore-batch', authenticate, async (req, res, next) => {
  try {
    const { ids, reason = '', note = '', onlyPending = true } = req.body || {};
    const query = { userId: req.user._id };
    if (Array.isArray(ids) && ids.length > 0) {
      query._id = { $in: ids };
    } else if (onlyPending) {
      query.status = 'pending';
      query.sentAt = { $gte: dayjs().subtract(30, 'day').toDate() };
    }

    const ret = await Alert.updateMany(query, {
      status: 'ignored',
      ignoreReason: String(reason || ''),
      handledNote: String(note || ''),
      handledBy: req.user._id,
      handledAt: new Date(),
      isRead: true,
    });

    res.json({ ok: true, modifiedCount: ret.modifiedCount || 0 });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/:id/favorite - 收藏/取消收藏预警
router.patch('/:id/favorite', authenticate, async (req, res, next) => {
  try {
    const { favorite = true } = req.body || {};
    const row = await Alert.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { isFavorite: Boolean(favorite) },
      { new: true }
    );
    if (!row) return res.status(404).json({ error: 'alert_not_found' });
    res.json({ ok: true, alert: row });
  } catch (err) { next(err); }
});

// GET /api/alerts/rules - 规则列表
router.get('/rules', authenticate, async (req, res, next) => {
  try {
    await ensureBaselineAlertRules(req.user._id);
    const { enabled, scope, metric, page = 1, limit = 10 } = req.query;
    const query = { userId: req.user._id };
    if (enabled === 'true') query.enabled = true;
    if (enabled === 'false') query.enabled = false;
    if (scope) query.scope = scope;
    if (metric) query.metric = metric;
    const pageNum = Math.max(1, Number(page || 1));
    const limitNum = Math.min(100, Math.max(1, Number(limit || 10)));
    const [total, rules] = await Promise.all([
      AlertRule.countDocuments(query),
      AlertRule.find(query)
        .sort({ isSystem: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
    ]);
    res.json({ rules, total, page: pageNum, limit: limitNum });
  } catch (err) { next(err); }
});

// POST /api/alerts/rules - 创建自定义规则
router.post('/rules', authenticate, async (req, res, next) => {
  try {
    const payload = pickRulePayload(req.body || {});
    if (!payload.name || !payload.metric) {
      return res.status(400).json({ error: 'name_and_metric_required' });
    }
    if (payload.scope === 'hotel' && !payload.hotelId) {
      return res.status(400).json({ error: 'hotelId_required_for_hotel_scope' });
    }

    // B2 套餐门控：免费档仅可使用系统预设，不可自建
    const planDef = await getUserEntitlements(req.user);
    if (planDef.alertCustomRuleEnabled !== true) {
      return res.status(403).json({ error: '当前套餐仅支持系统预设规则，升级后可自建', code: 'custom_rule_not_allowed' });
    }
    // B2 套餐门控：生效规则数上限（grandfather 存量保用，仅拦新建）
    if (payload.enabled !== false) {
      const activeCount = await AlertRule.countDocuments({ userId: req.user._id, enabled: true });
      if (activeCount >= Math.max(0, Number(planDef.alertActiveRuleLimit ?? 0))) {
        return res.status(403).json({ error: '生效规则已达当前套餐上限，请先停用部分规则或升级套餐', code: 'active_rule_limit_reached' });
      }
    }
    const rule = await AlertRule.create({ userId: req.user._id, isSystem: false, ...payload });
    res.json({ ok: true, rule });
  } catch (err) { next(err); }
});

// PATCH /api/alerts/rules/:id - 更新规则
router.patch('/rules/:id', authenticate, async (req, res, next) => {
  try {
    const existing = await AlertRule.findOne({ _id: req.params.id, userId: req.user._id });
    if (!existing) return res.status(404).json({ error: 'rule_not_found' });

    const payload = pickRulePayload({ ...existing.toObject(), ...(req.body || {}) });
    if (existing.isSystem === true && req.body?.metric) {
      return res.status(400).json({ error: 'system_rule_metric_locked' });
    }

    const patch = { ...payload };
    if (existing.isSystem === true) {
      patch.metric = existing.metric;
      patch.operator = existing.operator;
      patch.scope = existing.scope;
      patch.hotelId = existing.hotelId;
      patch.name = existing.name;
    }

    // B2 套餐门控：停用→启用的"再启用"受生效上限约束（编辑存量生效规则不受影响）
    if (existing.enabled !== true && payload.enabled === true) {
      const planDef = await getUserEntitlements(req.user);
      const activeCount = await AlertRule.countDocuments({ userId: req.user._id, enabled: true });
      if (activeCount >= Math.max(0, Number(planDef.alertActiveRuleLimit ?? 0))) {
        return res.status(403).json({ error: '生效规则已达当前套餐上限，请先停用部分规则或升级套餐', code: 'active_rule_limit_reached' });
      }
    }

    const rule = await AlertRule.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      patch,
      { new: true }
    );
    res.json({ ok: true, rule });
  } catch (err) { next(err); }
});

// DELETE /api/alerts/rules/:id - 删除自定义规则（内置不可删）
router.delete('/rules/:id', authenticate, async (req, res, next) => {
  try {
    const existing = await AlertRule.findOne({ _id: req.params.id, userId: req.user._id });
    if (!existing) return res.status(404).json({ error: 'rule_not_found' });
    if (existing.isSystem) return res.status(400).json({ error: 'system_rule_cannot_delete' });

    await AlertRule.deleteOne({ _id: req.params.id, userId: req.user._id });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

export default router;
