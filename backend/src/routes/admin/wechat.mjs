// src/routes/admin/wechat.mjs - 公众号配置管理（Admin）
import { Router } from 'express';
import WechatConfig from '../../models/WechatConfig.mjs';
import { loadConfig, clearConfigCache } from '../../services/wechatMpService.mjs';
import { opLog } from '../../middleware/logger.mjs';

const router = Router();

// 配置分组字典（用于前端展示）
const GROUP_LABELS = {
  basic: '基础配置',
  template: '模板消息',
  oauth: '网页授权',
  server: '服务器配置',
};

/**
 * GET /api/admin/wechat-config
 * 获取公众号配置列表（含分组）
 */
router.get('/wechat-config', async (req, res) => {
  try {
    // 初始化默认配置（如果不存在）
    await WechatConfig.initDefaults();
    
    const configs = await WechatConfig.find({}).sort({ group: 1, sortOrder: 1 }).lean();
    
    // 按分组组织
    const grouped = {};
    configs.forEach(c => {
      if (!grouped[c.group]) {
        grouped[c.group] = {
          key: c.group,
          label: GROUP_LABELS[c.group] || c.group,
          items: [],
        };
      }
      grouped[c.group].items.push({
        key: c.key,
        value: c.isSensitive ? maskSensitive(c.value) : c.value,
        rawValue: c.value,
        description: c.description,
        isSensitive: c.isSensitive,
        group: c.group,
      });
    });
    
    res.json({
      ok: true,
      groups: Object.values(grouped),
      envOverride: {
        WX_MP_APPID: !!process.env.WX_MP_APPID,
        WX_MP_SECRET: !!process.env.WX_MP_SECRET,
        WX_MP_TOKEN: !!process.env.WX_MP_TOKEN,
      },
    });
  } catch (err) {
    console.error('[admin/wechat] 获取配置失败:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * PUT /api/admin/wechat-config/:key
 * 更新单个配置
 */
router.put('/wechat-config/:key', 
  opLog('wechat_config.update', (req) => ({ key: req.params.key })),
  async (req, res) => {
  const { key } = req.params;
  const { value } = req.body;
  
  try {
    const config = await WechatConfig.findOneAndUpdate(
      { key },
      { value: String(value || ''), updatedAt: new Date() },
      { new: true, upsert: false }
    );
    
    if (!config) {
      return res.status(404).json({ ok: false, error: '配置项不存在' });
    }
    
    // 清空服务缓存
    clearConfigCache();
    
    res.json({
      ok: true,
      config: {
        key: config.key,
        value: config.isSensitive ? maskSensitive(config.value) : config.value,
        description: config.description,
        isSensitive: config.isSensitive,
      },
    });
  } catch (err) {
    console.error('[admin/wechat] 更新配置失败:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/admin/wechat-config/bulk
 * 批量更新配置
 */
router.post('/wechat-config/bulk',
  opLog('wechat_config.bulk_update'),
  async (req, res) => {
  const { configs } = req.body;
  
  if (!Array.isArray(configs)) {
    return res.status(400).json({ ok: false, error: 'configs 必须是数组' });
  }
  
  try {
    const results = [];
    for (const item of configs) {
      const { key, value } = item;
      if (!key) continue;
      
      const updated = await WechatConfig.findOneAndUpdate(
        { key },
        { value: String(value || ''), updatedAt: new Date() },
        { new: true }
      );
      
      if (updated) {
        results.push({
          key: updated.key,
          value: updated.isSensitive ? maskSensitive(updated.value) : updated.value,
        });
      }
    }
    
    // 清空服务缓存
    clearConfigCache();
    
    res.json({ ok: true, updated: results.length, configs: results });
  } catch (err) {
    console.error('[admin/wechat] 批量更新配置失败:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * POST /api/admin/wechat-config/test
 * 测试配置是否正常（获取access_token）
 */
router.post('/wechat-config/test', async (req, res) => {
  try {
    const config = await loadConfig();
    const { WX_MP_APPID, WX_MP_SECRET } = config;
    
    if (!WX_MP_APPID || !WX_MP_SECRET) {
      return res.status(400).json({ 
        ok: false, 
        error: '配置不完整：AppID 或 Secret 未设置',
        missing: [!WX_MP_APPID && 'AppID', !WX_MP_SECRET && 'Secret'].filter(Boolean),
      });
    }
    
    // 尝试获取access_token验证
    const { getMpAccessToken } = await import('../../services/wechatMpService.mjs');
    const token = await getMpAccessToken();
    
    res.json({
      ok: true,
      message: '配置验证成功',
      appId: WX_MP_APPID.slice(0, 6) + '...',
      tokenLength: token.length,
    });
  } catch (err) {
    console.error('[admin/wechat] 测试配置失败:', err);
    res.status(500).json({ 
      ok: false, 
      error: err.message,
      hint: '请检查 AppID 和 Secret 是否正确',
    });
  }
});

/**
 * GET /api/admin/wechat-config/status
 * 获取公众号连接状态
 */
router.get('/wechat-config/status', async (req, res) => {
  try {
    const config = await loadConfig();
    
    res.json({
      ok: true,
      status: {
        configured: !!(config.WX_MP_APPID && config.WX_MP_SECRET),
        hasAppId: !!config.WX_MP_APPID,
        hasSecret: !!config.WX_MP_SECRET,
        hasToken: !!config.WX_MP_TOKEN,
        hasPriceTemplate: !!config.WX_MP_TEMPLATE_PRICE,
        hasStockTemplate: !!config.WX_MP_TEMPLATE_STOCK,
        hasReportTemplate: !!config.WX_MP_TEMPLATE_REPORT,
      },
      appId: config.WX_MP_APPID ? config.WX_MP_APPID.slice(0, 6) + '******' : '',
    });
  } catch (err) {
    console.error('[admin/wechat] 获取状态失败:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

/**
 * 脱敏处理敏感配置值
 */
function maskSensitive(value) {
  if (!value || value.length <= 4) return '****';
  return value.slice(0, 4) + '****' + value.slice(-4);
}

export default router;
