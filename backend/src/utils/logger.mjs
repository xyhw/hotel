// src/utils/logger.mjs
// 增强版日志工具 - 支持日志级别、结构化日志、性能指标

import fs from 'fs';
import path from 'path';

// 日志级别
const LOG_LEVELS = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
  SILENT: 4
};

// ANSI 颜色代码
const COLORS = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

class Logger {
  constructor() {
    // 从环境变量读取日志级别
    const levelName = process.env.LOG_LEVEL?.toUpperCase() || 'INFO';
    this.level = LOG_LEVELS[levelName] ?? LOG_LEVELS.INFO;
    
    // 日志文件路径（可选）
    this.logFile = process.env.LOG_FILE || null;
    
    // 是否启用颜色
    this.colorEnabled = process.env.NO_COLOR !== '1' && process.stdout.isTTY;
    
    // 性能指标收集
    this.metrics = new Map();
    
    // 启动时间
    this.startTime = Date.now();
  }

  /**
   * 设置日志级别
   */
  setLevel(level) {
    if (typeof level === 'string') {
      this.level = LOG_LEVELS[level.toUpperCase()] ?? LOG_LEVELS.INFO;
    } else {
      this.level = level;
    }
  }

  /**
   * 格式化时间戳
   */
  _timestamp() {
    const now = new Date();
    return now.toISOString().replace('T', ' ').slice(0, 19);
  }

  /**
   * 应用颜色
   */
  _colorize(text, color) {
    if (!this.colorEnabled) return text;
    return `${COLORS[color]}${text}${COLORS.reset}`;
  }

  /**
   * 格式化日志消息
   */
  _format(level, message, data = null) {
    const timestamp = this._colorize(this._timestamp(), 'gray');
    const levelStr = this._colorize(level.padEnd(5), this._getLevelColor(level));
    
    let output = `${timestamp} ${levelStr} ${message}`;
    
    // 附加结构化数据
    if (data) {
      const dataStr = typeof data === 'string' ? data : JSON.stringify(data);
      output += ` ${this._colorize(dataStr, 'dim')}`;
    }
    
    return output;
  }

  /**
   * 获取日志级别对应的颜色
   */
  _getLevelColor(level) {
    switch (level) {
      case 'DEBUG': return 'cyan';
      case 'INFO': return 'blue';
      case 'WARN': return 'yellow';
      case 'ERROR': return 'red';
      case 'SUCCESS': return 'green';
      default: return 'reset';
    }
  }

  /**
   * 写入日志
   */
  _write(level, message, data = null) {
    const levelValue = LOG_LEVELS[level] ?? LOG_LEVELS.INFO;
    
    // 检查日志级别
    if (levelValue < this.level) return;
    
    const formatted = this._format(level, message, data);
    
    // 输出到控制台
    console.log(formatted);
    
    // 写入文件（如果配置了）
    if (this.logFile) {
      try {
        const logDir = path.dirname(this.logFile);
        if (!fs.existsSync(logDir)) {
          fs.mkdirSync(logDir, { recursive: true });
        }
        
        // 移除颜色代码后写入文件
        const plainText = formatted.replace(/\x1b\[[0-9;]*m/g, '');
        fs.appendFileSync(this.logFile, plainText + '\n');
      } catch (e) {
        // 写入失败不影响程序运行
      }
    }
  }

  /**
   * DEBUG 级别日志
   */
  debug(message, data = null) {
    this._write('DEBUG', message, data);
  }

  /**
   * INFO 级别日志
   */
  info(message, data = null) {
    this._write('INFO', message, data);
  }

  /**
   * WARN 级别日志
   */
  warn(message, data = null) {
    this._write('WARN', message, data);
  }

  /**
   * ERROR 级别日志
   */
  error(message, data = null) {
    this._write('ERROR', message, data);
  }

  /**
   * SUCCESS 日志（特殊类型，总是显示）
   */
  success(message, data = null) {
    this._write('SUCCESS', message, data);
  }

  /**
   * SECTION 标题（用于分隔不同阶段）
   */
  section(title) {
    const line = '='.repeat(60);
    console.log('');
    console.log(this._colorize(line, 'cyan'));
    console.log(this._colorize(`  ${title}`, 'bright'));
    console.log(this._colorize(line, 'cyan'));
  }

  /**
   * TABLE 表格输出
   */
  table(title, rows) {
    this.info(title);
    console.table(rows);
  }

  /**
   * 记录性能指标
   */
  metric(name, value, unit = '') {
    if (!this.metrics.has(name)) {
      this.metrics.set(name, []);
    }
    
    this.metrics.get(name).push({
      value,
      timestamp: Date.now()
    });
    
    this.debug(`📊 ${name}: ${value}${unit}`);
  }

  /**
   * 获取指标统计
   */
  getMetricStats(name) {
    const values = this.metrics.get(name);
    if (!values || values.length === 0) return null;
    
    const nums = values.map(v => v.value);
    const sum = nums.reduce((a, b) => a + b, 0);
    const avg = sum / nums.length;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    
    return { count: nums.length, sum, avg, min, max };
  }

  /**
   * 打印所有指标统计
   */
  printMetrics() {
    if (this.metrics.size === 0) {
      this.info('📊 无性能指标数据');
      return;
    }
    
    this.info('📊 性能指标统计:');
    
    for (const [name, _] of this.metrics) {
      const stats = this.getMetricStats(name);
      if (stats) {
        this.info(`  ${name}:`, {
          count: stats.count,
          avg: stats.avg.toFixed(2),
          min: stats.min,
          max: stats.max
        });
      }
    }
  }

  /**
   * 计时器
   */
  time(label) {
    const start = Date.now();
    
    return {
      end: () => {
        const duration = Date.now() - start;
        this.metric(`timer_${label}`, duration, 'ms');
        return duration;
      }
    };
  }

  /**
   * 运行时长
   */
  uptime() {
    const ms = Date.now() - this.startTime;
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    
    if (hours > 0) {
      return `${hours}h ${minutes % 60}m`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    } else {
      return `${seconds}s`;
    }
  }

  /**
   * 清空指标
   */
  clearMetrics() {
    this.metrics.clear();
  }
}

// 导出单例
export const logger = new Logger();

// 导出日志级别常量
export { LOG_LEVELS };

export default logger;