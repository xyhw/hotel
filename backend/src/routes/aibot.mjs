// src/routes/aibot.mjs - 智能机器人(集团级凭证) + 群绑定(一店一群)管理
// 机器人凭证覆盖整个账号旗下的酒店;绑定把「一家酒店」对应到「一个企微群」。
// 注意:本进程(backend)不持有长连接(同一机器人只允许一条长连接,归 aibot 守护进程),
//       因此这里只写库,守护进程通过周期性 syncBots 感知并建连。
import { Router } from 'express';

import { authenticate } from '../middleware/auth.mjs';
import AibotBot from '../models/AibotBot.mjs';
import AibotBinding from '../models/AibotBinding.mjs';
import MonitorList from '../models/MonitorList.mjs';
import { generateBindingCode, hashBindingCode, BINDING_CODE_TTL_MS } from '../aibot/bindingCode.mjs';
import { normalizeWecomBotKey, maskWecomBotKey } from '../services/wecomBotService.mjs';

const router = Router();

// botId 脱敏:首 4 尾 4,中间省略
export function maskBotId(botId) {
  const s = String(botId || '');
  if (s.length <= 10) return s ? `${s.slice(0, 2)}***` : '';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

// 机器人对外的安全视图(绝不吐 secret)
function formatBot(bot) {
  return {
    id: String(bot._id),
    label: bot.label || '',
    botIdMasked: maskBotId(bot.botId),
    shareLink: bot.shareLink || '',
    status: bot.status,
    lastConnectedAt: bot.lastConnectedAt || null,
    lastError: bot.lastError || '',
    createdAt: bot.createdAt || null,
  };
}

// 绑定视图(口令只以哈希入库,这里只给「是否还有有效口令」)
function formatBinding(binding) {
  if (!binding) return null;
  const codeExpireAt = binding.bindingCodeExpireAt || null;
  const codeAlive = Boolean(codeExpireAt) && new Date(codeExpireAt).getTime() > Date.now();
  return {
    id: String(binding._id),
    hotelId: binding.hotelId,
    hotelName: binding.hotelName || '',
    status: binding.status,
    chatid: binding.chatid || '',
    webhookKeyBound: Boolean(binding.webhookKey),
    webhookKeyMasked: maskWecomBotKey(binding.webhookKey),
    codeAlive,
    codeExpireAt: codeAlive ? codeExpireAt : null,
    activatedAt: binding.activatedAt || null,
    lastMsgAt: binding.lastMsgAt || null,
    lastError: binding.lastError || '',
  };
}

// 校验酒店归属:必须在该账号的监控列表里
async function assertOwnedHotel(userId, hotelId) {
  const row = await MonitorList.findOne({ userId, hotelId }).lean();
  return row || null;
}

// ---- 机器人凭证 ----

router.get('/bots', authenticate, async (req, res, next) => {
  try {
    const bots = await AibotBot.find({ userId: req.user._id }).sort({ createdAt: 1 });
    res.json({ bots: bots.map(formatBot) });
  } catch (err) {
    next(err);
  }
});

router.post('/bots', authenticate, async (req, res, next) => {
  try {
    const { botId, botSecret, label, shareLink } = req.body || {};
    const id = String(botId || '').trim();
    const secret = String(botSecret || '').trim();
    if (!id) return res.status(400).json({ error: '请填写机器人 BotID' });
    if (!secret) return res.status(400).json({ error: '请填写机器人 Secret' });

    const dup = await AibotBot.findOne({ userId: req.user._id, botId: id });
    if (dup) return res.status(409).json({ error: '该机器人已添加,勿重复添加' });

    const bot = await AibotBot.create({
      userId: req.user._id,
      botId: id,
      botSecret: secret,
      label: String(label || '').trim() || `机器人 ${maskBotId(id)}`,
      shareLink: String(shareLink || '').trim(),
      status: 'active',
    });
    res.status(201).json({ bot: formatBot(bot) });
  } catch (err) {
    next(err);
  }
});

router.patch('/bots/:id', authenticate, async (req, res, next) => {
  try {
    const bot = await AibotBot.findOne({ _id: req.params.id, userId: req.user._id }).select('+botSecret');
    if (!bot) return res.status(404).json({ error: '机器人不存在' });
    const { botSecret, label, shareLink } = req.body || {};
    const update = {};
    if (botSecret !== undefined) {
      const secret = String(botSecret || '').trim();
      if (!secret) return res.status(400).json({ error: 'Secret 不能为空' });
      update.botSecret = secret;
      update.status = 'active'; // 换 secret 视为重新启用
      update.lastError = '';
    }
    if (label !== undefined) update.label = String(label || '').trim();
    if (shareLink !== undefined) update.shareLink = String(shareLink || '').trim();
    if (Object.keys(update).length) {
      await AibotBot.updateOne({ _id: bot._id }, { $set: update });
    }
    const fresh = await AibotBot.findById(bot._id);
    res.json({ bot: formatBot(fresh) });
  } catch (err) {
    next(err);
  }
});

router.delete('/bots/:id', authenticate, async (req, res, next) => {
  try {
    const bot = await AibotBot.findOne({ _id: req.params.id, userId: req.user._id });
    if (!bot) return res.status(404).json({ error: '机器人不存在' });
    // 有群绑定在用时不允删,避免告警静默丢失
    const used = await AibotBinding.countDocuments({ userId: req.user._id, botRef: bot._id });
    if (used > 0) {
      return res.status(409).json({ error: `还有 ${used} 个酒店通知群在使用该机器人,请先解绑` });
    }
    await AibotBot.deleteOne({ _id: bot._id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---- 群绑定(一店一群) ----

// 返回「我的酒店 × 绑定状态」合并列表,UI 直接渲染
router.get('/bindings', authenticate, async (req, res, next) => {
  try {
    const hotels = await MonitorList.find({ userId: req.user._id }).sort({ addedAt: 1 }).lean();
    const bindings = await AibotBinding.find({ userId: req.user._id }).select('+webhookKey');
    const byHotel = new Map(bindings.map((b) => [b.hotelId, b]));
    const rows = hotels.map((h) => ({
      hotelId: h.hotelId,
      hotelName: h.name || h.hotelId,
      isActive: h.isActive !== false,
      binding: formatBinding(byHotel.get(h.hotelId)),
    }));
    const bots = await AibotBot.find({ userId: req.user._id }).sort({ createdAt: 1 });
    res.json({ hotels: rows, bots: bots.map(formatBot) });
  } catch (err) {
    next(err);
  }
});

// 创建绑定:pending + 生成一次性口令
router.post('/bindings', authenticate, async (req, res, next) => {
  try {
    const { hotelId, webhookKey, botId } = req.body || {};
    const hid = String(hotelId || '').trim();
    if (!hid) return res.status(400).json({ error: '请选择要绑定通知群的酒店' });

    const hotel = await assertOwnedHotel(req.user._id, hid);
    if (!hotel) return res.status(400).json({ error: '该酒店不在你的监控列表中' });

    const existing = await AibotBinding.findOne({ userId: req.user._id, hotelId: hid });
    if (existing) {
      return res.status(409).json({ error: '该酒店已配置通知群,请先解绑后再绑定' });
    }

    // 选定机器人:显式传入 > 账号第一台 active
    let bot = null;
    if (botId) {
      bot = await AibotBot.findOne({ _id: botId, userId: req.user._id });
      if (!bot) return res.status(400).json({ error: '指定的机器人不存在' });
    } else {
      bot = await AibotBot.findOne({ userId: req.user._id, status: 'active' }).sort({ createdAt: 1 });
    }
    if (!bot) return res.status(400).json({ error: '请先在「我的 → 智能机器人」添加机器人' });

    let normalizedKey = '';
    if (webhookKey !== undefined && String(webhookKey || '').trim()) {
      const { error, key } = normalizeWecomBotKey(webhookKey);
      if (error) return res.status(400).json({ error });
      normalizedKey = key;
    }

    const code = generateBindingCode();
    const binding = await AibotBinding.create({
      userId: req.user._id,
      hotelId: hid,
      hotelName: hotel.name || hid,
      botRef: bot._id,
      status: 'pending',
      webhookKey: normalizedKey,
      bindingCodeHash: hashBindingCode(code),
      bindingCodeExpireAt: new Date(Date.now() + BINDING_CODE_TTL_MS),
    });

    res.status(201).json({
      binding: formatBinding(await AibotBinding.findById(binding._id).select('+webhookKey')),
      code,
      expireAt: binding.bindingCodeExpireAt,
      guide: `把机器人拉进本店群,在群里发送:@机器人 绑定 ${code}`,
    });
  } catch (err) {
    next(err);
  }
});

// 重新生成口令(仅 pending;已激活的群不需要口令)
router.post('/bindings/:id/code', authenticate, async (req, res, next) => {
  try {
    const binding = await AibotBinding.findOne({ _id: req.params.id, userId: req.user._id }).select('+webhookKey');
    if (!binding) return res.status(404).json({ error: '绑定不存在' });
    if (binding.status === 'active') {
      return res.status(400).json({ error: '该群已激活,无需口令;如需换群请先解绑' });
    }
    const code = generateBindingCode();
    await AibotBinding.updateOne(
      { _id: binding._id },
      {
        $set: {
          bindingCodeHash: hashBindingCode(code),
          bindingCodeExpireAt: new Date(Date.now() + BINDING_CODE_TTL_MS),
        },
      },
    );
    const fresh = await AibotBinding.findById(binding._id).select('+webhookKey');
    res.json({
      binding: formatBinding(fresh),
      code,
      expireAt: fresh.bindingCodeExpireAt,
      guide: `把机器人拉进本店群,在群里发送:@机器人 绑定 ${code}`,
    });
  } catch (err) {
    next(err);
  }
});

// 解绑(删除绑定);群内机器人随之失去该店上下文
router.delete('/bindings/:id', authenticate, async (req, res, next) => {
  try {
    const binding = await AibotBinding.findOne({ _id: req.params.id, userId: req.user._id });
    if (!binding) return res.status(404).json({ error: '绑定不存在' });
    await AibotBinding.deleteOne({ _id: binding._id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
