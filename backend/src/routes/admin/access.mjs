import { Router } from 'express';

import User from '../../models/User.mjs';
import SystemConfig from '../../models/SystemConfig.mjs';
import { opLog } from '../../middleware/logger.mjs';
import { requirePermission, invalidatePermissionCache } from '../../middleware/auth.mjs';
import {
  PLAN_CODES,
  getPlanDefinitions,
  savePlanDefinitions,
  getMonitorIntervalMinLimit,
} from '../../services/entitlements.mjs';

const ROLE_OPTIONS = ['super_admin', 'admin', 'user'];
const PLAN_OPTIONS = PLAN_CODES;
const PERMISSION_OPTIONS = [
  { key: 'admin.dashboard.view', label: '查看运营概览' },
  { key: 'admin.users.manage', label: '用户管理（查改状态）' },
  { key: 'admin.permissions.manage', label: '用户组权限管理' },
  { key: 'admin.plans.manage', label: '套餐权益管理' },
  { key: 'admin.settings.manage', label: '系统设置管理' },
];

const PERMISSION_DEFAULTS = {
  super_admin: ['*'],
  admin: ['admin.dashboard.view', 'admin.users.manage', 'admin.permissions.manage', 'admin.plans.manage'],
  user: [],
};

async function getRolePermissions() {
  const row = await SystemConfig.findOne({ key: 'admin.rolePermissions' }).lean();
  const saved = row?.value && typeof row.value === 'object' ? row.value : {};
  const merged = {};
  for (const role of ROLE_OPTIONS) {
    const arr = Array.isArray(saved[role]) ? saved[role] : PERMISSION_DEFAULTS[role] || [];
    merged[role] = [...new Set(arr.map((item) => String(item)))];
  }
  return merged;
}

async function saveRolePermissions(map) {
  await SystemConfig.findOneAndUpdate(
    { key: 'admin.rolePermissions' },
    { value: map },
    { upsert: true, new: true }
  );
}

async function getUserGroupsRaw() {
  const row = await SystemConfig.findOne({ key: 'admin.userGroups' }).lean();
  return Array.isArray(row?.value) ? row.value : [];
}

async function saveUserGroupsRaw(groups) {
  await SystemConfig.findOneAndUpdate(
    { key: 'admin.userGroups' },
    { value: groups },
    { upsert: true, new: true }
  );
}

export function createAdminAccessRouter() {
  const router = Router();

  router.get('/options', async (req, res, next) => {
    try {
      const [plans, rolePermissions, monitorIntervalMinLimit] = await Promise.all([
        getPlanDefinitions(),
        getRolePermissions(),
        getMonitorIntervalMinLimit(),
      ]);
      res.json({
        roles: ROLE_OPTIONS,
        plans,
        planCodes: PLAN_OPTIONS,
        permissionOptions: PERMISSION_OPTIONS,
        rolePermissions,
        monitorIntervalMinLimit,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/settings/monitor-interval-min',
    requirePermission('admin.settings.manage'),
    opLog('admin.settings.monitor_interval_min.update', () => ({})),
    async (req, res, next) => {
      try {
        const n = Number(req.body?.value);
        if (!Number.isFinite(n) || n < 1) return res.status(400).json({ error: '最小值必须>=1' });
        const value = Math.floor(n);
        await SystemConfig.findOneAndUpdate(
          { key: 'monitor_interval_min_limit' },
          { value },
          { upsert: true, new: true }
        );
        res.json({ ok: true, value });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/permissions', requirePermission('admin.permissions.manage'), async (req, res, next) => {
    try {
      const rolePermissions = await getRolePermissions();
      const rows = ROLE_OPTIONS.map((role) => ({
        role,
        permissions: rolePermissions[role] || [],
      }));
      res.json({ roles: rows, permissionOptions: PERMISSION_OPTIONS });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/permissions/:role',
    requirePermission('admin.permissions.manage'),
    opLog('admin.permissions.update', (req) => ({ role: req.params.role })),
    async (req, res, next) => {
      try {
        const role = String(req.params.role || '');
        if (!ROLE_OPTIONS.includes(role)) return res.status(400).json({ error: '无效角色' });

        const permissions = Array.isArray(req.body?.permissions) ? req.body.permissions.map((item) => String(item)) : [];

        if (role === 'super_admin' && !permissions.includes('*')) {
          return res.status(400).json({ error: 'super_admin 必须包含 * 权限' });
        }

        const valid = new Set(PERMISSION_OPTIONS.map((item) => item.key));
        const cleaned = permissions.filter((permission) => permission === '*' || valid.has(permission));

        const all = await getRolePermissions();
        all[role] = [...new Set(cleaned)];
        await saveRolePermissions(all);
        invalidatePermissionCache();
        res.json({ ok: true, role, permissions: all[role] });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/groups', requirePermission('admin.permissions.manage'), async (req, res, next) => {
    try {
      const groups = await getUserGroupsRaw();
      const users = await User.find({}, { _id: 1, username: 1, nickname: 1 }).lean();
      const userMap = new Map(users.map((user) => [String(user._id), user]));

      const rows = groups.map((group) => {
        const members = Array.isArray(group.members) ? group.members : [];
        const memberPreview = members.slice(0, 5).map((id) => {
          const user = userMap.get(String(id));
          return {
            id: String(id),
            username: user?.username || '',
            nickname: user?.nickname || '',
          };
        });
        return {
          id: String(group.id || ''),
          name: String(group.name || ''),
          description: String(group.description || ''),
          defaultRole: String(group.defaultRole || 'user'),
          defaultPlan: String(group.defaultPlan || 'free'),
          memberCount: members.length,
          memberPreview,
          createdAt: group.createdAt || null,
          updatedAt: group.updatedAt || null,
        };
      });

      res.json({ groups: rows, total: rows.length });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/groups',
    requirePermission('admin.permissions.manage'),
    opLog('admin.group.create', (req) => ({ name: req.body?.name })),
    async (req, res, next) => {
      try {
        const name = String(req.body?.name || '').trim();
        if (!name) return res.status(400).json({ error: '组名不能为空' });

        const defaultRole = String(req.body?.defaultRole || 'user');
        const defaultPlan = String(req.body?.defaultPlan || 'free');
        if (!ROLE_OPTIONS.includes(defaultRole)) return res.status(400).json({ error: '无效角色' });
        if (!PLAN_OPTIONS.includes(defaultPlan)) return res.status(400).json({ error: '无效套餐' });

        const groups = await getUserGroupsRaw();
        if (groups.some((item) => String(item.name || '').toLowerCase() === name.toLowerCase())) {
          return res.status(409).json({ error: '组名已存在' });
        }

        const now = new Date().toISOString();
        const group = {
          id: `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name,
          description: String(req.body?.description || ''),
          defaultRole,
          defaultPlan,
          members: [],
          createdAt: now,
          updatedAt: now,
        };
        groups.push(group);
        await saveUserGroupsRaw(groups);
        res.json({ ok: true, group });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/groups/:id',
    requirePermission('admin.permissions.manage'),
    opLog('admin.group.update', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        const gid = String(req.params.id || '');
        const groups = await getUserGroupsRaw();
        const idx = groups.findIndex((item) => String(item.id) === gid);
        if (idx < 0) return res.status(404).json({ error: '用户组不存在' });

        const current = groups[idx];
        const nextGroup = { ...current };
        if (req.body?.name !== undefined) {
          const name = String(req.body.name || '').trim();
          if (!name) return res.status(400).json({ error: '组名不能为空' });
          const duplicated = groups.some((item, index) => index !== idx && String(item.name || '').toLowerCase() === name.toLowerCase());
          if (duplicated) return res.status(409).json({ error: '组名已存在' });
          nextGroup.name = name;
        }
        if (req.body?.description !== undefined) nextGroup.description = String(req.body.description || '');
        if (req.body?.defaultRole !== undefined) {
          const role = String(req.body.defaultRole || '');
          if (!ROLE_OPTIONS.includes(role)) return res.status(400).json({ error: '无效角色' });
          nextGroup.defaultRole = role;
        }
        if (req.body?.defaultPlan !== undefined) {
          const plan = String(req.body.defaultPlan || '');
          if (!PLAN_OPTIONS.includes(plan)) return res.status(400).json({ error: '无效套餐' });
          nextGroup.defaultPlan = plan;
        }
        nextGroup.updatedAt = new Date().toISOString();
        groups[idx] = nextGroup;
        await saveUserGroupsRaw(groups);
        res.json({ ok: true, group: nextGroup });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/groups/:id',
    requirePermission('admin.permissions.manage'),
    opLog('admin.group.delete', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        const gid = String(req.params.id || '');
        const groups = await getUserGroupsRaw();
        const nextGroups = groups.filter((item) => String(item.id) !== gid);
        if (nextGroups.length === groups.length) return res.status(404).json({ error: '用户组不存在' });
        await saveUserGroupsRaw(nextGroups);
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/groups/:id/members',
    requirePermission('admin.permissions.manage'),
    opLog('admin.group.members', (req) => ({ target: req.params.id })),
    async (req, res, next) => {
      try {
        const gid = String(req.params.id || '');
        const action = String(req.body?.action || 'add');
        const ids = Array.isArray(req.body?.userIds) ? req.body.userIds.map((item) => String(item)) : [];
        const groups = await getUserGroupsRaw();
        const idx = groups.findIndex((item) => String(item.id) === gid);
        if (idx < 0) return res.status(404).json({ error: '用户组不存在' });

        const existingUsers = await User.find({ _id: { $in: ids } }, { _id: 1 }).lean();
        const validSet = new Set(existingUsers.map((user) => String(user._id)));
        const validIds = ids.filter((id) => validSet.has(String(id)));

        const group = { ...groups[idx] };
        const current = new Set((Array.isArray(group.members) ? group.members : []).map((item) => String(item)));
        if (action === 'replace') {
          group.members = [...new Set(validIds)];
        } else if (action === 'remove') {
          for (const id of validIds) current.delete(id);
          group.members = [...current];
        } else {
          for (const id of validIds) current.add(id);
          group.members = [...current];
        }
        group.updatedAt = new Date().toISOString();
        groups[idx] = group;
        await saveUserGroupsRaw(groups);
        res.json({ ok: true, memberCount: group.members.length });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/plans', requirePermission('admin.plans.manage'), async (req, res, next) => {
    try {
      const plans = await getPlanDefinitions();
      res.json({ plans });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/plans/:code',
    requirePermission('admin.plans.manage'),
    opLog('admin.plan.update', (req) => ({ code: req.params.code })),
    async (req, res, next) => {
      try {
        const code = String(req.params.code || '');
        if (!PLAN_OPTIONS.includes(code)) return res.status(400).json({ error: '无效套餐编码' });

        const plans = await getPlanDefinitions();
        const idx = plans.findIndex((item) => item.code === code);
        if (idx < 0) return res.status(404).json({ error: '套餐不存在' });

        const nextPlan = { ...plans[idx] };
        if (req.body?.name !== undefined) nextPlan.name = String(req.body.name || '').trim() || nextPlan.name;
        if (req.body?.description !== undefined) nextPlan.description = String(req.body.description || '');
        if (req.body?.enabled !== undefined) nextPlan.enabled = req.body.enabled !== false;
        if (req.body?.hotelLimit !== undefined) {
          const n = Number(req.body.hotelLimit);
          if (!Number.isFinite(n) || n < 1) return res.status(400).json({ error: 'hotelLimit 必须>=1' });
          nextPlan.hotelLimit = Math.floor(n);
        }
        if (req.body?.instantScrapeDailyLimit !== undefined) {
          const n = Number(req.body.instantScrapeDailyLimit);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'instantScrapeDailyLimit 必须>=0' });
          nextPlan.instantScrapeDailyLimit = Math.floor(n);
        }
        if (req.body?.aiAdviceMonthlyLimit !== undefined) {
          const n = Number(req.body.aiAdviceMonthlyLimit);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'aiAdviceMonthlyLimit 必须>=0' });
          nextPlan.aiAdviceMonthlyLimit = Math.floor(n);
        }
        if (req.body?.creditCostMonthly !== undefined) {
          const n = Number(req.body.creditCostMonthly);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'creditCostMonthly 必须>=0' });
          nextPlan.creditCostMonthly = Math.floor(n);
        }
        if (req.body?.monitorIntervalMin !== undefined) {
          const n = Number(req.body.monitorIntervalMin);
          const minLimit = await getMonitorIntervalMinLimit();
          if (!Number.isFinite(n) || n < minLimit) {
            return res.status(400).json({ error: `monitorIntervalMin 必须>=${minLimit}` });
          }
          nextPlan.monitorIntervalMin = Math.floor(n);
        }
        if (req.body?.multiChannelEnabled !== undefined) {
          nextPlan.multiChannelEnabled = req.body.multiChannelEnabled === true;
        }
        if (req.body?.stockFieldVisible !== undefined) {
          nextPlan.stockFieldVisible = req.body.stockFieldVisible === true;
        }
        if (req.body?.competitorCrossBrandEnabled !== undefined) {
          nextPlan.competitorCrossBrandEnabled = req.body.competitorCrossBrandEnabled === true;
        }
        if (req.body?.alertCustomRuleEnabled !== undefined) {
          nextPlan.alertCustomRuleEnabled = req.body.alertCustomRuleEnabled === true;
        }
        if (req.body?.aiDailyReportEnabled !== undefined) {
          nextPlan.aiDailyReportEnabled = req.body.aiDailyReportEnabled === true;
        }
        if (req.body?.wecomGroupNotifyEnabled !== undefined) {
          nextPlan.wecomGroupNotifyEnabled = req.body.wecomGroupNotifyEnabled === true;
        }
        if (req.body?.reportsAdvancedEnabled !== undefined) {
          nextPlan.reportsAdvancedEnabled = req.body.reportsAdvancedEnabled === true;
        }
        if (req.body?.competitorLimit !== undefined) {
          const n = Number(req.body.competitorLimit);
          if (!Number.isFinite(n) || n < 1) return res.status(400).json({ error: 'competitorLimit 必须>=1' });
          nextPlan.competitorLimit = Math.floor(n);
        }
        if (req.body?.premiumCompareEnabled !== undefined) {
          nextPlan.premiumCompareEnabled = req.body.premiumCompareEnabled === true;
        }
        if (req.body?.competitorChangeCooldownDays !== undefined) {
          const n = Number(req.body.competitorChangeCooldownDays);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'competitorChangeCooldownDays 必须>=0' });
          nextPlan.competitorChangeCooldownDays = Math.floor(n);
        }
        if (req.body?.alertActiveRuleLimit !== undefined) {
          const n = Number(req.body.alertActiveRuleLimit);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'alertActiveRuleLimit 必须>=0' });
          nextPlan.alertActiveRuleLimit = Math.floor(n);
        }
        if (req.body?.wecomBotLimit !== undefined) {
          const n = Number(req.body.wecomBotLimit);
          if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'wecomBotLimit 必须>=0' });
          nextPlan.wecomBotLimit = Math.floor(n);
        }
        plans[idx] = nextPlan;
        await savePlanDefinitions(plans);
        res.json({ ok: true, plan: nextPlan });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
