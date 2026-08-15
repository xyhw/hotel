// src/services/wechatPayService.mjs - 微信支付服务
import crypto from 'crypto';
import axios from 'axios';

const WX_MCHID = process.env.WX_MCHID || 'your_mchid';
const WX_KEY_PATH = process.env.WX_KEY_PATH || './certs/apiclient_key.pem';

/**
 * 生成微信支付订单
 * @param {Object} order - 订单对象 { orderId, amount, openid, description }
 * @returns {Promise} 预支付 ID
 */
export async function createWechatOrder(order) {
  try {
    if (process.env.NODE_ENV === 'production') {
      // 当前版本尚未接入完整微信支付签名链路，生产环境禁止走 mock 签名
      throw new Error('微信支付未完成生产签名配置，已阻止下单');
    }

    const { orderId, amount, openid, description } = order;
    
    // 生成随机字符串
    const nonceStr = crypto.randomBytes(16).toString('hex');
    const timestamp = Math.floor(Date.now() / 1000).toString();

    // 构建请求参数
    const params = {
      appid: process.env.WX_APPID,
      mchid: WX_MCHID,
      description: description || 'HotelRadar 套餐订阅',
      out_trade_no: orderId,
      notify_url: process.env.WX_NOTIFY_URL || 'https://your-domain.com/api/orders/notify',
      amount: {
        total: amount,
        currency: 'CNY'
      },
      payer: {
        openid: openid
      }
    };

    // 调用微信支付 API（V3）
    const response = await axios.post(
      'https://api.mch.weixin.qq.com/v3/transactions/jsapi',
      params,
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `WECHATPAY2-SHA256-RSA2048 ${generateSignature(params)}`
        }
      }
    );

    if (response.data.prepay_id) {
      // 生成前端支付参数
      const payParams = generatePayParams(response.data.prepay_id);
      return {
        prepayId: response.data.prepay_id,
        payParams
      };
    }

    throw new Error('Failed to create wechat order');
  } catch (err) {
    console.error('[wechatPay] createWechatOrder error:', err.message);
    throw err;
  }
}

/**
 * 验证微信支付回调签名
 * @param {Object} headers - 请求头
 * @param {string} body - 请求体
 * @returns {boolean} 签名是否有效
 */
export function verifyWechatSignature(headers, body) {
  try {
    const signature = headers['wechatpay-signature'];
    const timestamp = headers['wechatpay-timestamp'];
    const nonce = headers['wechatpay-nonce'];

    // 基础校验：缺少关键头部时一律判定失败
    if (!signature || !timestamp || !nonce) {
      return false;
    }

    // 防重放：超过 5 分钟视为无效
    const nowSec = Math.floor(Date.now() / 1000);
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
      return false;
    }

    // TODO: 接入微信平台证书后，做完整 RSA 验签
    // const message = `${timestamp}\n${nonce}\n${body}\n`;
    return process.env.NODE_ENV !== 'production';
  } catch (err) {
    console.error('[wechatPay] verifyWechatSignature error:', err.message);
    return false;
  }
}

/**
 * 生成签名
 * @param {Object} data - 数据对象
 * @returns {string} 签名
 */
function generateSignature(data) {
  // 实现 RSA-SHA256 签名
  // 这里简化处理，实际应该使用私钥签名
  return 'mock_signature';
}

/**
 * 生成前端支付参数
 * @param {string} prepayId - 预支付 ID
 * @returns {Object} 支付参数
 */
function generatePayParams(prepayId) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = crypto.randomBytes(16).toString('hex');
  const package_ = `prepay_id=${prepayId}`;

  // 生成签名
  const signStr = `appId=${process.env.WX_APPID}&nonceStr=${nonceStr}&package=${package_}&signType=RSA&timeStamp=${timestamp}`;
  const signature = crypto.createSign('RSA-SHA256')
    .update(signStr)
    .sign(WX_KEY_PATH, 'base64');

  return {
    appId: process.env.WX_APPID,
    timeStamp: timestamp,
    nonceStr,
    package: package_,
    signType: 'RSA',
    paySign: signature
  };
}

/**
 * 查询订单状态
 * @param {string} orderId - 订单 ID
 * @returns {Promise} 订单状态
 */
export async function queryWechatOrder(orderId) {
  try {
    const response = await axios.get(
      `https://api.mch.weixin.qq.com/v3/transactions/out-trade-no/${orderId}?mchid=${WX_MCHID}`,
      {
        headers: {
          'Authorization': `WECHATPAY2-SHA256-RSA2048 ${generateSignature({})}`
        }
      }
    );

    return response.data;
  } catch (err) {
    console.error('[wechatPay] queryWechatOrder error:', err.message);
    throw err;
  }
}

export default {
  createWechatOrder,
  verifyWechatSignature,
  queryWechatOrder
};
