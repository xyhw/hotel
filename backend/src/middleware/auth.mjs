// src/middleware/auth.mjs - JWT 鉴权中间件
import jwt from 'jsonwebtoken';
import User from '../models/User.mjs';
import SystemConfig from '../models/SystemConfig.mjs';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET 未配置，生产环境禁止启动');
    }
    return 'dev_secret';
  }
  return secret;
}

export async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }
  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, getJwtSecret());
    const user = await User.findById(payload.userId);
    if (!user || !user.isActive) return res.status(401).json({ error: '用户不存在或已禁用' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Token 无效或已过期' });
  }
}

const ROLE_PERMISSION_DEFAULTS = {
  super_admin: ['*'],
  admin: ['admin.dashboard.view', 'admin.users.manage', 'admin.permissions.manage', 'admin.plans.manage'],
  user: [],
};

let permissionCache = { value: null, at: 0 };

export function invalidatePermissionCache() {
  permissionCache = { value: null, at: 0 };
}

async function getRolePermissionsMap() {
  const now = Date.now();
  if (permissionCache.value && now - permissionCache.at < 10_000) {
    return permissionCache.value;
  }
  const row = await SystemConfig.findOne({ key: 'admin.rolePermissions' }).lean();
  const saved = row?.value && typeof row.value === 'object' ? row.value : {};
  const merged = {};
  for (const role of Object.keys(ROLE_PERMISSION_DEFAULTS)) {
    const arr = Array.isArray(saved[role]) ? saved[role] : ROLE_PERMISSION_DEFAULTS[role];
    merged[role] = [...new Set(arr.map((x) => String(x)))];
  }
  permissionCache = { value: merged, at: now };
  return merged;
}

// 管理员权限
export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '未登录' });
  if (!['admin', 'super_admin'].includes(String(req.user.role || ''))) {
    return res.status(403).json({ error: '仅管理员可访问' });
  }
  next();
}

export function requireSuperAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '未登录' });
  if (String(req.user.role || '') !== 'super_admin') {
    return res.status(403).json({ error: '仅超级管理员可访问' });
  }
  next();
}

export function requirePermission(permissionKey) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    const role = String(req.user.role || 'user');
    const map = await getRolePermissionsMap();
    const list = map[role] || [];
    if (list.includes('*') || list.includes(permissionKey)) return next();
    return res.status(403).json({ error: '权限不足' });
  };
}

// 检查套餐权限
export function requirePlan(...plans) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    if (!req.user.isPlanActive()) return res.status(403).json({ error: '套餐已过期，请续费' });
    if (plans.length && !plans.includes(req.user.plan)) {
      return res.status(403).json({ error: `此功能需要 ${plans.join('/')} 套餐` });
    }
    next();
  };
}
