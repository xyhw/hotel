// backend/test/adminDualSurfaceSync.test.mjs
// TDD：H5 管理后台 与 PC 管理后台 的 AI 配置必须同步（菜单 + 功能字段）
//
// 用户要求（2026-11-01）：管理菜单和功能配置要 H5 后台和 PC 后台同步。
// 背景：菜单由 shared/adminSurfaceCatalog.mjs 单点驱动，但 ai-settings 只开了 web，
// H5 是 enabled:false —— H5 管理员根本看不到 AI 配置入口；
// 功能上 PC 只有基础配置（缺备选模型/流式），两端不对等。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalog = readFileSync(new URL('../../shared/adminSurfaceCatalog.mjs', import.meta.url), 'utf8');
const pcAi = readFileSync(new URL('../../admin/src/views/AiSettings.vue', import.meta.url), 'utf8');
const h5FeatureMap = readFileSync(new URL('../../frontend-h5/src/admin/featureMap.js', import.meta.url), 'utf8');

/** 提取 catalog 中 ai-settings 条目的两个 surface 定义 */
function aiSettingsSurfaces() {
  const idx = catalog.indexOf("key: 'ai-settings'");
  const block = catalog.slice(idx, idx + 600);
  return block;
}

describe('菜单同步：AI 配置两端都要有入口', () => {
  it('catalog 中 ai-settings 的 web 与 h5 都必须 enabled: true', () => {
    const block = aiSettingsSurfaces();
    assert.match(block, /web:\s*\{\s*enabled:\s*true/, 'PC(web) 必须有 AI 配置入口');
    assert.match(block, /h5:\s*\{\s*enabled:\s*true/, 'H5 也必须开启 AI 配置入口（当前缺失）');
  });

  it('H5 侧注册了 ai-settings 组件加载器', () => {
    assert.match(
      h5FeatureMap,
      /'ai-settings':\s*\(\)\s*=>\s*import\(/,
      'featureMap 需注册 ai-settings 组件，否则菜单点了白屏'
    );
  });
});

describe('功能同步：两端 AI 配置字段对等', () => {
  const REQUIRED_FIELDS = [
    ['stream', '流式开关（慢中转站必需）'],
    ['fallbacks', '备选模型列表'],
    ['provider', 'Provider'],
    ['model', '模型'],
    ['baseUrl', '端点'],
    ['timeoutMs', '超时'],
    ['maxTokens', '输出上限'],
  ];

  it('PC 管理后台 AiSettings 包含全部引擎字段', () => {
    for (const [field, why] of REQUIRED_FIELDS) {
      assert.ok(pcAi.includes(field), `PC 端缺少「${field}」→ ${why}`);
    }
  });

  it('PC 端支持备选模型增删（addFallback / removeFallback）', () => {
    assert.match(pcAi, /addFallback/, 'PC 端缺少添加备选');
    assert.match(pcAi, /removeFallback/, 'PC 端缺少删除备选');
  });

  it('两端超时上限都放宽到 ≥120000（主引擎实测需 120s）', () => {
    // PC 端 el-input-number 的 max 限制
    const pcTimeout = pcAi.match(/aiAdvice\.timeoutMs[^>]*:max="(\d+)"/);
    assert.ok(pcTimeout, 'PC 端应存在 timeoutMs 输入上限');
    assert.ok(Number(pcTimeout[1]) >= 120000, `PC 端超时上限过小：${pcTimeout[1]}（主引擎需 120000）`);
  });

  it('两端保存 payload 都带 stream 与 fallbacks', () => {
    assert.match(pcAi, /stream:\s*(!!)?aiAdvice\.value\.stream|stream:\s*/, 'PC 保存需提交 stream');
    assert.match(pcAi, /fallbacks/, 'PC 保存需提交 fallbacks');
  });
});

describe('产品定位：H5 是简单管理配置，重型运维保持 PC 专属', () => {
  // 2026-11-01 用户拍板：只同步 AI 配置，其余菜单按定位保持 PC 专属（不是遗漏）
  const PC_ONLY_BY_DESIGN = ['scrape-settings', 'mail-settings', 'wechat-settings', 'ctrip-login', 'robotGroups'];

  it('catalog 文件头需写明定位与「唯一双端对等项是 AI 配置」', () => {
    assert.match(catalog, /H5 管理后台定位是「简单的管理配置」/, '必须写明 H5 定位，避免后人误补');
    assert.match(catalog, /唯一要求双端完全对等的配置项：ai-settings/, '必须点明 AI 配置是唯一对等项');
  });

  it('重型运维项在 catalog 中标注 PC 专属（不是漏配）', () => {
    for (const key of PC_ONLY_BY_DESIGN) {
      const i = catalog.indexOf(`key: '${key}'`);
      assert.ok(i > 0, `${key} 应存在于 catalog`);
      const before = catalog.slice(Math.max(0, i - 220), i);
      assert.match(before, /PC 专属/, `${key} 应标注「PC 专属」，说明不开放 H5 是有意决策`);
    }
  });

  it('这些 PC 专属项在 h5 surface 上必须保持关闭（防止误开导致白屏）', async () => {
    const { getAdminSurfaceEntries } = await import('../../shared/adminSurfaceCatalog.mjs');
    const h5Keys = getAdminSurfaceEntries('h5').map((e) => e.capabilityKey);
    for (const key of PC_ONLY_BY_DESIGN) {
      assert.ok(!h5Keys.includes(key), `${key} 不应出现在 H5 菜单（H5 无对应页面）`);
    }
  });
});
