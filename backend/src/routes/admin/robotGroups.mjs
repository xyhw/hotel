import { Router } from 'express';
import mongoose from 'mongoose';

import UserGroup from '../../models/UserGroup.mjs';
import AibotBot from '../../models/AibotBot.mjs';
import User from '../../models/User.mjs';
import { maskBotId } from '../aibot.mjs';

export function createAdminRobotGroupsRouter() {
  const router = Router();

  // 格式化组视图(附带机器人与成员摘要)
  function formatGroup(group, botMap, userMap) {
    const bot = group.botRef ? botMap.get(String(group.botRef)) : null;
    const members = (group.userIds || []).map((uid) => {
      const u = userMap.get(String(uid));
      return {
        id: String(uid),
        username: u?.username || '',
        nickname: u?.nickname || '',
      };
    });
    return {
      id: String(group._id),
      name: group.name,
      note: group.note || '',
      memberCount: members.length,
      members,
      bot: bot ? {
        id: String(bot._id),
        label: bot.label || '',
        botIdMasked: maskBotId(bot.botId),
        status: bot.status,
        shared: Boolean(bot.shared),
      } : null,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };
  }

  // GET /api/admin/robot-groups - 列表(附未分配机器人供下拉)
  router.get('/robot-groups', async (req, res, next) => {
    try {
      const groups = await UserGroup.find().sort({ createdAt: -1 }).lean();
      const allBots = await AibotBot.find().lean();
      const botMap = new Map(allBots.map((b) => [String(b._id), b]));

      // 批量拉取所有成员的用户信息
      const allUserIds = [...new Set(groups.flatMap((g) => (g.userIds || []).map(String)))];
      const users = allUserIds.length ? await User.find({ _id: { $in: allUserIds } }).select('username nickname').lean() : [];
      const userMap = new Map(users.map((u) => [String(u._id), u]));

      // 已被分配给组的 botId 集合
      const assignedBotIds = new Set(groups.map((g) => String(g.botRef)).filter((id) => id && id !== 'null'));
      const unassignedBots = allBots
        .filter((b) => !assignedBotIds.has(String(b._id)))
        .map((b) => ({
          id: String(b._id),
          label: b.label || '',
          botIdMasked: maskBotId(b.botId),
          status: b.status,
          shared: Boolean(b.shared),
        }));

      res.json({
        groups: groups.map((g) => formatGroup(g, botMap, userMap)),
        unassignedBots,
      });
    } catch (err) { next(err); }
  });

  // POST /api/admin/robot-groups - 新建
  router.post('/robot-groups', async (req, res, next) => {
    try {
      const { name, note, botId, userIds } = req.body || {};
      const trimmedName = String(name || '').trim();
      if (!trimmedName) return res.status(400).json({ error: '请填写组名' });

      // 组名唯一
      const dup = await UserGroup.findOne({ name: trimmedName });
      if (dup) return res.status(409).json({ error: '该组名已存在' });

      // 若指定机器人,校验存在且未被占用
      let botRef = null;
      if (botId) {
        if (!mongoose.Types.ObjectId.isValid(botId)) return res.status(400).json({ error: '无效的机器人 ID' });
        const bot = await AibotBot.findById(botId);
        if (!bot) return res.status(400).json({ error: '指定的机器人不存在' });
        const occupied = await UserGroup.findOne({ botRef: bot._id });
        if (occupied) return res.status(409).json({ error: `该机器人已被「${occupied.name}」占用,一机器人只归一组` });
        botRef = bot._id;
      }

      // 成员合法性过滤
      const validUserIds = Array.isArray(userIds)
        ? userIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id))
        : [];

      const group = await UserGroup.create({
        name: trimmedName,
        note: String(note || '').trim(),
        botRef,
        userIds: validUserIds,
        createdBy: req.user?._id || null,
      });

      res.status(201).json({ ok: true, group: { id: String(group._id), name: group.name } });
    } catch (err) {
      if (err?.code === 11000) return res.status(409).json({ error: '该组名或机器人已存在绑定' });
      next(err);
    }
  });

  // PATCH /api/admin/robot-groups/:id - 修改(改名/换绑机器人/调成员)
  router.patch('/robot-groups/:id', async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: '无效的组 ID' });
      const group = await UserGroup.findById(req.params.id);
      if (!group) return res.status(404).json({ error: '分组不存在' });

      const { name, note, botId, userIds } = req.body || {};
      const update = {};

      if (name !== undefined) {
        const trimmed = String(name || '').trim();
        if (!trimmed) return res.status(400).json({ error: '组名不能为空' });
        const dup = await UserGroup.findOne({ name: trimmed, _id: { $ne: group._id } });
        if (dup) return res.status(409).json({ error: '该组名已被其他组使用' });
        update.name = trimmed;
      }

      if (note !== undefined) update.note = String(note || '').trim();

      // botId:传 null 或 '' 表示解除分配;传具体 ID 校验存在+未被其他组占用
      if (botId !== undefined) {
        if (!botId) {
          update.botRef = null;
        } else {
          if (!mongoose.Types.ObjectId.isValid(botId)) return res.status(400).json({ error: '无效的机器人 ID' });
          const bot = await AibotBot.findById(botId);
          if (!bot) return res.status(400).json({ error: '指定的机器人不存在' });
          const occupied = await UserGroup.findOne({ botRef: bot._id, _id: { $ne: group._id } });
          if (occupied) return res.status(409).json({ error: `该机器人已被「${occupied.name}」占用` });
          update.botRef = bot._id;
        }
      }

      if (userIds !== undefined) {
        update.userIds = Array.isArray(userIds)
          ? userIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id))
          : [];
      }

      const fresh = await UserGroup.findByIdAndUpdate(group._id, { $set: update }, { new: true });
      res.json({ ok: true, group: { id: String(fresh._id), name: fresh.name, note: fresh.note } });
    } catch (err) {
      if (err?.code === 11000) return res.status(409).json({ error: '组名冲突或机器人已被占用' });
      next(err);
    }
  });

  // DELETE /api/admin/robot-groups/:id - 删除组(仅解除分配,不删机器人)
  router.delete('/robot-groups/:id', async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: '无效的组 ID' });
      const del = await UserGroup.findByIdAndDelete(req.params.id);
      if (!del) return res.status(404).json({ error: '分组不存在' });
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  return router;
}
