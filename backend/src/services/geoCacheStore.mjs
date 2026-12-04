// src/services/geoCacheStore.mjs
// GeoHotelCache 的读写封装：upsert（查询即积累）+ 球面半径检索（2ms 本地召回）。
// 独立于业务层的纯存储层，daemon / H5 路由都可复用。
import GeoHotelCache from '../models/GeoHotelCache.mjs';
import { calculateDistance } from '../utils/geo.mjs';

/**
 * 批量 upsert 附近查询召回的行（查询即积累）。
 * 只收带合法坐标且带 providerHotelId 的行；异常静默（缓存失败不影响主流程）。
 */
export async function upsertGeoHotelRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return 0;
  const ops = [];
  for (const row of rows) {
    const providerId = String(row?.providerId || '').trim();
    const providerHotelId = String(row?.providerHotelId || '').trim();
    const lat = Number(row?.lat);
    const lng = Number(row?.lng);
    // providerHotelId 缺失或坐标非法的行不入库（0 也是合法坐标，不能被 Number(null)===0 陷阱误伤——
    // 这里显式判 null/undefined/NaN）
    if (!providerId || !providerHotelId) continue;
    if (row?.lat == null || row?.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    ops.push({
      updateOne: {
        filter: { providerId, providerHotelId },
        update: {
          $set: {
            hotelId: String(row?.hotelId || `${providerId}:${providerHotelId}`),
            name: String(row?.name || ''),
            brand: String(row?.brand || ''),
            city: String(row?.city || ''),
            address: String(row?.address || ''),
            lat,
            lng,
            location: { type: 'Point', coordinates: [lng, lat] },
            price: row?.price != null && Number.isFinite(Number(row.price)) ? Number(row.price) : null,
            source: String(row?.source || 'nearby-query'),
          },
        },
        upsert: true,
      },
    });
  }
  if (!ops.length) return 0;
  try {
    const res = await GeoHotelCache.bulkWrite(ops, { ordered: false });
    return (res?.upsertedCount || 0) + (res?.modifiedCount || 0);
  } catch {
    return 0;
  }
}

/**
 * 球面半径检索本地缓存行。
 * @returns {Promise<Array<{providerId, providerHotelId, hotelId, name, brand, city, lat, lng, distance}>>}
 */
export async function findGeoRowsNear(lat, lng, radiusKm = 10, options = {}) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return [];
  const maxMeters = (Number(radiusKm) > 0 ? Number(radiusKm) : 10) * 1000;
  const providerIds = Array.isArray(options.providerIds) && options.providerIds.length
    ? options.providerIds
    : ['huazhu', 'jinjiang'];

  let docs = [];
  try {
    docs = await GeoHotelCache.find({
      providerId: { $in: providerIds },
      location: {
        $nearSphere: {
          $geometry: { type: 'Point', coordinates: [lngNum, latNum] }, // GeoJSON 顺序：lng 在前
          $maxDistance: maxMeters,
        },
      },
    }).limit(50).lean();
  } catch {
    return [];
  }

  return docs
    .map((doc) => {
      const docLat = Number(doc.lat);
      const docLng = Number(doc.lng);
      return {
        providerId: doc.providerId,
        providerHotelId: doc.providerHotelId,
        hotelId: doc.hotelId || `${doc.providerId}:${doc.providerHotelId}`,
        name: doc.name,
        brand: doc.brand,
        city: doc.city,
        lat: docLat,
        lng: docLng,
        // 2dsphere 存储字段（查询用），业务层可忽略
        location: undefined,
        distance: Number.isFinite(docLat) && Number.isFinite(docLng)
          ? calculateDistance(latNum, lngNum, docLat, docLng)
          : null,
      };
    })
    .sort((a, b) => (a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY));
}
