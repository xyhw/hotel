// src/services/wechatMpService.mjs - 微信公众号服务
import axios from 'axios';
import WechatConfig from '../models/WechatConfig.mjs';

/**
 * 微信公众号服务
 * 提供网页授权、模板消息、access_token 管理等功能
 */

// 缓存配置值（避免频繁查库）
let configCache = {
  data: {},
  loadedAt: 0,
};

const CONFIG_TTL_MS = 30 * 1000; // 配置缓存30秒

/**
 * 加载配置（带缓存）
 * @returns {Promise<Object>}
 */
export async function loadConfig() {
  const now = Date.now();
  if (configCache.loadedAt && now - configCache.loadedAt < CONFIG_TTL_MS) {
    return configCache.data;
  }

  try {
    const data = {
      WX_MP_APPID: process.env.WX_MP_APPID || '',
      WX_MP_SECRET: process.env.WX_MP_SECRET || '',
      WX_MP_TOKEN: process.env.WX_MP_TOKEN || '',
      WX_MP_ENCODING_AES_KEY: process.env.WX_MP_ENCODING_AES_KEY || '',
      WX_MP_TEMPLATE_PRICE: process.env.WX_MP_TEMPLATE_PRICE || '',
      WX_MP_TEMPLATE_STOCK: process.env.WX_MP_TEMPLATE_STOCK || '',
      WX_MP_TEMPLATE_REPORT: process.env.WX_MP_TEMPLATE_REPORT || '',
      WX_OAUTH_SCOPE: process.env.WX_OAUTH_SCOPE || 'snsapi_base',
      WX_MP_WELCOME_TEXT: process.env.WX_MP_WELCOME_TEXT || '',
    };

    const configs = await WechatConfig.find({}).lean();
    configs.forEach(c => {
      data[c.key] = c.value || '';
    });

    configCache = { data, loadedAt: now };
    return data;
  } catch (err) {
    console.error('[wechatMp] 加载配置失败:', err.message);
    // 出错时使用环境变量
    return {
      WX_MP_APPID: process.env.WX_MP_APPID || '',
      WX_MP_SECRET: process.env.WX_MP_SECRET || '',
      WX_MP_TOKEN: process.env.WX_MP_TOKEN || '',
      WX_MP_ENCODING_AES_KEY: process.env.WX_MP_ENCODING_AES_KEY || '',
      WX_MP_TEMPLATE_PRICE: process.env.WX_MP_TEMPLATE_PRICE || '',
      WX_MP_TEMPLATE_STOCK: process.env.WX_MP_TEMPLATE_STOCK || '',
      WX_MP_TEMPLATE_REPORT: process.env.WX_MP_TEMPLATE_REPORT || '',
      WX_OAUTH_SCOPE: process.env.WX_OAUTH_SCOPE || 'snsapi_base',
      WX_MP_WELCOME_TEXT: process.env.WX_MP_WELCOME_TEXT || '',
    };
  }
}

/**
 * 清空配置缓存（用于配置更新后）
 */
export function clearConfigCache() {
  configCache = { data: {}, loadedAt: 0 };
  cachedToken = null;
  tokenExpireAt = 0;
  console.log('[wechatMp] 配置缓存与 access_token 已清空');
}

// access_token 缓存
let cachedToken = null;
let tokenExpireAt = 0;

/**
 * 获取公众号 access_token（带缓存）
 * @returns {Promise<string>}
 */
export async function getMpAccessToken() {
  // 检查缓存是否有效（提前 5 分钟过期）
  if (cachedToken && tokenExpireAt > Date.now() + 5 * 60 * 1000) {
    return cachedToken;
  }

  const config = await loadConfig();
  const MP_APPID = config.WX_MP_APPID || '';
  const MP_SECRET = config.WX_MP_SECRET || '';

  if (!MP_APPID || !MP_SECRET) {
    throw new Error('公众号配置缺失：WX_MP_APPID 或 WX_MP_SECRET 未设置');
  }

  try {
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${MP_APPID}&secret=${MP_SECRET}`;
    const response = await axios.get(url);

    if (response.data.errcode) {
      throw new Error(`微信 API 错误: ${response.data.errmsg} (${response.data.errcode})`);
    }

    cachedToken = response.data.access_token;
    // expires_in 通常为 7200 秒
    tokenExpireAt = Date.now() + (response.data.expires_in || 7200) * 1000;

    console.log(`[wechatMp] access_token 已刷新，有效期至 ${new Date(tokenExpireAt).toLocaleString()}`);
    return cachedToken;
  } catch (err) {
    console.error('[wechatMp] 获取 access_token 失败:', err.message);
    throw err;
  }
}

/**
 * 生成网页授权 URL
 * @param {Object} params
 * @param {string} params.redirectUri - 授权回调地址（需在公众号后台配置）
 * @param {string} params.state - 自定义状态参数
 * @param {string} params.scope - 授权类型：snsapi_base（静默）或 snsapi_userinfo（需用户同意）
 * @returns {string} 授权 URL
 */
export async function generateOAuthUrl(params) {
  const { redirectUri, state = '', scope } = params;
  
  const config = await loadConfig();
  const MP_APPID = config.WX_MP_APPID || '';
  const oauthScope = scope || config.WX_OAUTH_SCOPE || 'snsapi_base';

  if (!MP_APPID) {
    throw new Error('公众号配置缺失：WX_MP_APPID 未设置');
  }

  const encodedRedirect = encodeURIComponent(redirectUri);
  const url = `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${MP_APPID}&redirect_uri=${encodedRedirect}&response_type=code&scope=${oauthScope}&state=${encodeURIComponent(state)}#wechat_redirect`;

  return url;
}

/**
 * 通过授权 code 换取 openid 和 access_token
 * @param {string} code - 授权回调带回来的 code
 * @returns {Promise<{openid: string, accessToken: string, expiresIn: number, refreshToken: string}>}
 */
export async function getOAuthToken(code) {
  const config = await loadConfig();
  const MP_APPID = config.WX_MP_APPID || '';
  const MP_SECRET = config.WX_MP_SECRET || '';

  if (!MP_APPID || !MP_SECRET) {
    throw new Error('公众号配置缺失：WX_MP_APPID 或 WX_MP_SECRET 未设置');
  }

  const url = `https://api.weixin.qq.com/sns/oauth2/access_token?appid=${MP_APPID}&secret=${MP_SECRET}&code=${code}&grant_type=authorization_code`;

  try {
    const response = await axios.get(url);

    if (response.data.errcode) {
      throw new Error(`微信授权错误: ${response.data.errmsg} (${response.data.errcode})`);
    }

    return {
      openid: response.data.openid,
      accessToken: response.data.access_token,
      expiresIn: response.data.expires_in,
      refreshToken: response.data.refresh_token,
      unionid: response.data.unionid || null,
    };
  } catch (err) {
    console.error('[wechatMp] OAuth token 获取失败:', err.message);
    throw err;
  }
}

/**
 * 通过 openid 获取用户信息（需 snsapi_userinfo 授权）
 * @param {string} accessToken - 用户授权的 access_token（非公众号 access_token）
 * @param {string} openid - 用户 openid
 * @returns {Promise<Object>}
 */
export async function getOAuthUserInfo(accessToken, openid) {
  const url = `https://api.weixin.qq.com/sns/userinfo?access_token=${accessToken}&openid=${openid}&lang=zh_CN`;

  try {
    const response = await axios.get(url);

    if (response.data.errcode) {
      throw new Error(`微信用户信息获取错误: ${response.data.errmsg} (${response.data.errcode})`);
    }

    return {
      openid: response.data.openid,
      nickname: response.data.nickname,
      headimgurl: response.data.headimgurl,
      unionid: response.data.unionid || null,
    };
  } catch (err) {
    console.error('[wechatMp] 用户信息获取失败:', err.message);
    throw err;
  }
}

/**
 * 发送公众号模板消息
 * @param {Object} params
 * @param {string} params.touser - 接收用户 openid
 * @param {string} params.templateId - 模板 ID
 * @param {Object} params.data - 模板数据
 * @param {string} params.url - 点击跳转链接
 * @returns {Promise<{success: boolean, msgId?: string, error?: string}>}
 */
export async function sendMpTemplateMessage(params) {
  const { touser, templateId, data, url } = params;

  if (!touser || !templateId) {
    throw new Error('缺少 touser 或 templateId');
  }

  try {
    const accessToken = await getMpAccessToken();

    // 格式化模板数据
    const formattedData = {};
    for (const [key, value] of Object.entries(data)) {
      formattedData[key] = {
        value: typeof value === 'string' ? value : String(value),
      };
    }

    const payload = {
      touser,
      template_id: templateId,
      url: url || '',
      data: formattedData,
    };

    const apiUrl = `https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${accessToken}`;
    const response = await axios.post(apiUrl, payload);

    if (response.data.errcode === 0) {
      console.log(`[wechatMp] ✅ 模板消息发送成功: openid=${touser}, msgId=${response.data.msgid}`);
      return { success: true, msgId: response.data.msgid };
    } else {
      console.error(`[wechatMp] ❌ 模板消息发送失败: ${response.data.errmsg} (${response.data.errcode})`);
      return { success: false, error: response.data.errmsg };
    }
  } catch (err) {
    console.error('[wechatMp] 模板消息发送异常:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * 发送价格预警模板消息
 * @param {Object} params
 * @param {string} params.openid - 用户 openid
 * @param {string} params.hotelName - 酒店名称
 * @param {string} params.changeType - 变动类型（上升/下降）
 * @param {number} params.changePercent - 变动百分比
 * @param {number} params.oldPrice - 原价格
 * @param {number} params.newPrice - 新价格
 * @param {string} params.detailUrl - 详情页链接
 * @returns {Promise<{success: boolean}>}
 */
export async function sendPriceAlertMessage(params) {
  const { openid, hotelName, changeType, changePercent, oldPrice, newPrice, detailUrl } = params;

  const config = await loadConfig();
  const templateId = config.WX_MP_TEMPLATE_PRICE || '';
  
  if (!templateId) {
    console.error('[wechatMp] 价格预警模板未配置: WX_MP_TEMPLATE_PRICE');
    return { success: false, error: '模板未配置' };
  }

  const changeText = changeType === 'up' ? '上升' : '下降';
  const absPercent = Math.abs(changePercent).toFixed(1);

  return sendMpTemplateMessage({
    touser: openid,
    templateId,
    url: detailUrl,
    data: {
      first: `【价格预警】${hotelName}`,
      keyword1: `价格${changeText} ${absPercent}%`,
      keyword2: `原价 ¥${oldPrice} → 现价 ¥${newPrice}`,
      keyword3: new Date().toLocaleString('zh-CN'),
      remark: '点击查看详情和AI建议',
    },
  });
}

/**
 * 发送库存预警模板消息
 * @param {Object} params
 * @param {string} params.openid - 用户 openid
 * @param {string} params.hotelName - 酒店名称
 * @param {string} params.roomType - 房型
 * @param {number} params.stock - 剩余库存
 * @param {string} params.detailUrl - 详情页链接
 * @returns {Promise<{success: boolean}>}
 */
export async function sendStockAlertMessage(params) {
  const { openid, hotelName, roomType, stock, detailUrl } = params;

  const config = await loadConfig();
  const templateId = config.WX_MP_TEMPLATE_STOCK || '';
  
  if (!templateId) {
    console.error('[wechatMp] 库存预警模板未配置: WX_MP_TEMPLATE_STOCK');
    return { success: false, error: '模板未配置' };
  }

  return sendMpTemplateMessage({
    touser: openid,
    templateId,
    url: detailUrl,
    data: {
      first: `【库存预警】${hotelName}`,
      keyword1: roomType,
      keyword2: `仅剩 ${stock} 间`,
      keyword3: new Date().toLocaleString('zh-CN'),
      remark: '库存紧张，请及时关注',
    },
  });
}

/**
 * 发送日报通知模板消息
 * @param {Object} params
 * @param {string} params.openid - 用户 openid
 * @param {string} params.hotelName - 酒店名称
 * @param {number} params.minPrice - 最低价
 * @param {number} params.maxPrice - 最高价
 * @param {number} params.soldOutRate - 售罄率
 * @param {string} params.reportUrl - 报告页链接
 * @returns {Promise<{success: boolean}>}
 */
export async function sendDailyReportMessage(params) {
  const { openid, hotelName, minPrice, maxPrice, soldOutRate, reportUrl } = params;

  const config = await loadConfig();
  const templateId = config.WX_MP_TEMPLATE_REPORT || '';
  
  if (!templateId) {
    console.error('[wechatMp] 日报模板未配置: WX_MP_TEMPLATE_REPORT');
    return { success: false, error: '模板未配置' };
  }

  return sendMpTemplateMessage({
    touser: openid,
    templateId,
    url: reportUrl,
    data: {
      first: `【日报通知】${hotelName}`,
      keyword1: `最低价 ¥${minPrice}，最高价 ¥${maxPrice}`,
      keyword2: `售罄率 ${soldOutRate}%`,
      keyword3: new Date().toLocaleDateString('zh-CN'),
      remark: '点击查看完整报告',
    },
  });
}

/**
 * 验证服务器配置（用于公众号后台服务器配置）
 * @param {string} signature - 微信签名
 * @param {string} timestamp - 时间戳
 * @param {string} nonce - 随机数
 * @param {string} token - 公众号后台配置的 Token
 * @returns {boolean}
 */
import crypto from 'node:crypto';

export async function verifySignature(signature, timestamp, nonce, token) {
  // 如果未传token，从配置读取
  const tk = token || (await loadConfig()).WX_MP_TOKEN || '';
  const arr = [tk, timestamp, nonce].filter(Boolean).sort();
  const str = arr.join('');
  const hash = crypto.createHash('sha1').update(str).digest('hex');
  return hash === signature;
}

export default {
  getMpAccessToken,
  generateOAuthUrl,
  getOAuthToken,
  getOAuthUserInfo,
  sendMpTemplateMessage,
  sendPriceAlertMessage,
  sendStockAlertMessage,
  sendDailyReportMessage,
  verifySignature,
  loadConfig,
  clearConfigCache,
};