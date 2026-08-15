// src/services/notificationService.mjs - 推送通知服务
import axios from 'axios';

/**
 * 发送微信订阅消息
 * @param {Object} params - 参数 { openid, templateId, data, page }
 * @returns {Promise}
 */
export async function sendWechatNotification(params) {
  try {
    const { openid, templateId, data, page } = params;

    // 获取微信 access_token（应该缓存）
    const accessToken = await getWechatAccessToken();

    const payload = {
      touser: openid,
      template_id: templateId,
      page: page || 'pages/index/index',
      data: formatNotificationData(data),
      miniprogram_state: 'formal'
    };

    const response = await axios.post(
      `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${accessToken}`,
      payload
    );

    if (response.data.errcode === 0) {
      console.log(`[notification] ✅ 微信消息发送成功: ${openid}`);
      return { success: true };
    } else {
      throw new Error(`微信 API 错误: ${response.data.errmsg}`);
    }
  } catch (err) {
    console.error('[notification] 微信消息发送失败:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * 发送飞书机器人消息
 * @param {Object} params - 参数 { webhookUrl, title, content, hotelName }
 * @returns {Promise}
 */
export async function sendFeishuNotification(params) {
  try {
    const { webhookUrl, title, content, hotelName } = params;

    const payload = {
      msg_type: 'post',
      content: {
        post: {
          zh_cn: {
            title: title || '酒店情报预警',
            content: [
              [
                {
                  tag: 'text',
                  text: `🏨 ${hotelName}\n\n${content}`
                }
              ]
            ]
          }
        }
      }
    };

    const response = await axios.post(webhookUrl, payload);

    if (response.data.StatusCode === 0) {
      console.log(`[notification] ✅ 飞书消息发送成功`);
      return { success: true };
    } else {
      throw new Error(`飞书 API 错误: ${response.data.StatusMessage}`);
    }
  } catch (err) {
    console.error('[notification] 飞书消息发送失败:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * 发送库存预警
 * @param {Object} alert - 预警对象
 */
export async function sendStockAlert(alert) {
  const { userId, hotelName, roomType, stock, openid, feishuWebhook } = alert;

  const message = `${roomType} 库存仅剩 ${stock} 间，请及时补充库存！`;

  // 发送微信通知
  if (openid) {
    await sendWechatNotification({
      openid,
      templateId: process.env.WX_STOCK_ALERT_TEMPLATE,
      data: {
        thing1: { value: hotelName },
        thing2: { value: roomType },
        number3: { value: stock.toString() }
      },
      page: 'pages/detail/detail'
    });
  }

  // 发送飞书通知
  if (feishuWebhook) {
    await sendFeishuNotification({
      webhookUrl: feishuWebhook,
      title: '库存预警',
      content: message,
      hotelName
    });
  }
}

/**
 * 发送价格预警
 * @param {Object} alert - 预警对象
 */
export async function sendPriceAlert(alert) {
  const { userId, hotelName, oldPrice, newPrice, openid, feishuWebhook } = alert;

  const change = newPrice - oldPrice;
  const direction = change > 0 ? '上升' : '下降';
  const message = `价格${direction} ¥${Math.abs(change)}，从 ¥${oldPrice} 变为 ¥${newPrice}`;

  // 发送微信通知
  if (openid) {
    await sendWechatNotification({
      openid,
      templateId: process.env.WX_PRICE_ALERT_TEMPLATE,
      data: {
        thing1: { value: hotelName },
        number2: { value: newPrice.toString() },
        thing3: { value: direction }
      },
      page: 'pages/detail/detail'
    });
  }

  // 发送飞书通知
  if (feishuWebhook) {
    await sendFeishuNotification({
      webhookUrl: feishuWebhook,
      title: '价格预警',
      content: message,
      hotelName
    });
  }
}

/**
 * 发送日报通知
 * @param {Object} report - 报告对象
 */
export async function sendDailyReportNotification(report) {
  const { userId, hotelName, minPrice, maxPrice, soldOutRate, openid, feishuWebhook } = report;

  const message = `今日数据：最低价 ¥${minPrice}，最高价 ¥${maxPrice}，售罄率 ${soldOutRate}%`;

  // 发送微信通知
  if (openid) {
    await sendWechatNotification({
      openid,
      templateId: process.env.WX_REPORT_TEMPLATE,
      data: {
        thing1: { value: hotelName },
        number2: { value: minPrice.toString() },
        number3: { value: maxPrice.toString() }
      },
      page: 'pages/reports/reports'
    });
  }

  // 发送飞书通知
  if (feishuWebhook) {
    await sendFeishuNotification({
      webhookUrl: feishuWebhook,
      title: '日报通知',
      content: message,
      hotelName
    });
  }
}

/**
 * 获取微信 access_token
 * @returns {Promise<string>}
 */
async function getWechatAccessToken() {
  try {
    // 实际应该缓存 token，这里简化处理
    const response = await axios.get(
      `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${process.env.WX_APPID}&secret=${process.env.WX_SECRET}`
    );

    if (response.data.access_token) {
      return response.data.access_token;
    }

    throw new Error('Failed to get wechat access token');
  } catch (err) {
    console.error('[notification] getWechatAccessToken error:', err.message);
    throw err;
  }
}

/**
 * 格式化通知数据
 * @param {Object} data - 原始数据
 * @returns {Object} 格式化后的数据
 */
function formatNotificationData(data) {
  const formatted = {};
  for (const [key, value] of Object.entries(data)) {
    formatted[key] = {
      value: typeof value === 'string' ? value : value.toString()
    };
  }
  return formatted;
}

export default {
  sendWechatNotification,
  sendFeishuNotification,
  sendStockAlert,
  sendPriceAlert,
  sendDailyReportNotification
};
