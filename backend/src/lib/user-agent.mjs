// src/lib/user-agent.mjs
// 兼容层：统一复用 utils 实现，避免双份维护
export * from '../utils/user-agent.mjs';
export { default } from '../utils/user-agent.mjs';
