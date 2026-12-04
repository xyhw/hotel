// src/feishu/locationMessage.mjs
// 飞书「位置」消息解析：message_type = location 时 content 形如
//   {"latitude":"34.759924","longitude":"113.890549","name":"郑州绿博大道","address":"..."}
// 经纬度飞书以字符串下发（部分场景为数字），统一 Number() 归一。
// 解析失败一律返回 null —— 绝不能让 null 变成 0 误判为几内亚湾坐标。

const toFiniteOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

/**
 * @param {string|object} content 飞书 message.content（JSON 字符串或已解析对象）
 * @returns {{ lat: number, lng: number, name: string, address: string } | null}
 */
export function parseFeishuLocationMessage(content) {
  let parsed = content;
  if (typeof content === 'string') {
    const trimmed = content.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const lat = toFiniteOrNull(parsed.latitude ?? parsed.lat);
  const lng = toFiniteOrNull(parsed.longitude ?? parsed.lng ?? parsed.lon);
  if (lat === null || lng === null) return null;
  // 粗筛：中国大陆范围（含港澳台余量）；防 0,0 与明显异常坐标
  if (lat < 3 || lat > 54 || lng < 73 || lng > 136) return null;

  return {
    lat,
    lng,
    name: String(parsed.name || '').trim(),
    address: String(parsed.address || '').trim(),
  };
}

export default { parseFeishuLocationMessage };
