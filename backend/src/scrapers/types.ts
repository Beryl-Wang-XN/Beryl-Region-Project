/**
 * 腾讯云CVM自动化数据爬取系统 - 数据结构定义
 * 
 * 本文件定义了系统中使用的所有数据结构和接口
 * 严格按照项目规范要求设计，确保数据完整性和类型安全
 */

/**
 * 爬取数据的核心接口定义
 * 包含所有必需的8个字段和内部处理字段
 */
export interface ScrapedData {
  // === 固定字段 ===
  /** 产品类别，固定值："计算" */
  productCategory: "计算";
  
  /** 产品子类别，固定值："云服务器 CVM" */
  productSubCategory: "云服务器 CVM";
  
  /** 站点标识，固定值："中国站" */
  site: "中国站";
  
  /** 目标页面URL */
  websiteUrl: string;
  
  // === 动态提取字段 ===
  /** 大区名称（如"中国"、"亚太地区"） */
  regionGroup: string;
  
  /** 地域名称（如"北京"、"上海"） */
  region: string;
  
  /** 计费模式（如"按量计费"、"包年包月"） */
  billingMode: string;
  
  /** 产品名称，格式："架构-实例类型"（如"X86计算-标准型SA5"） */
  productName: string;
  
  // === 内部处理字段 ===
  /** 地域ID，用于内部标识 */
  regionId: string;
  
  /** 架构类型（如"X86计算"、"ARM计算"） */
  architecture: string;
  
  /** 实例族（如"标准型"、"内存型"） */
  instanceFamily: string;
  
  /** 实例类型（如"SA5"、"MA5"） */
  instanceType: string;
  
  /** 数据验证状态 */
  verified: boolean;
  
  /** 数据记录时间戳 */
  timestamp: string;
  
  /** 元素坐标信息（可选，用于调试） */
  coordinates?: { x: number; y: number };
  
  /** 原始数据（包含特殊字符，用于备份） */
  rawData?: {
    regionText: string;
    productText: string;
    specialMarkers: string[];
  };
}

/**
 * Chrome MCP 导航选项
 */
export interface ChromeMcpNavigateOptions {
  /** 目标URL */
  url: string;
  /** 浏览器窗口宽度，默认1280 */
  width?: number;
  /** 浏览器窗口高度，默认1080 */
  height?: number;
  /** 是否创建新窗口 */
  newWindow?: boolean;
  /** 是否刷新当前页面 */
  refresh?: boolean;
}

/**
 * Chrome MCP 点击选项
 */
export interface ChromeMcpClickOptions {
  /** CSS选择器 */
  selector?: string;
  /** 点击坐标 */
  coordinates?: { x: number; y: number };
  /** 超时时间（毫秒） */
  timeout?: number;
  /** 是否等待页面导航完成 */
  waitForNavigation?: boolean;
}

/**
 * Chrome MCP 内容获取选项
 */
export interface ChromeMcpGetContentOptions {
  /** 是否获取文本内容 */
  textContent?: boolean;
  /** 是否获取HTML内容 */
  htmlContent?: boolean;
  /** CSS选择器，用于获取特定元素内容 */
  selector?: string;
  /** 目标URL（可选） */
  url?: string;
}

/**
 * Chrome MCP 交互元素获取选项
 */
export interface ChromeMcpGetElementsOptions {
  /** 是否包含坐标信息 */
  includeCoordinates?: boolean;
  /** CSS选择器过滤 */
  selector?: string;
  /** 文本查询过滤 */
  textQuery?: string;
}

/**
 * 页面元素信息
 */
export interface PageElement {
  /** 元素标签名 */
  tagName: string;
  /** 元素文本内容 */
  text: string;
  /** CSS选择器 */
  selector: string;
  /** 元素坐标 */
  coordinates?: { x: number; y: number };
  /** 元素属性 */
  attributes: Record<string, string>;
  /** 是否可见 */
  visible: boolean;
  /** 是否可点击 */
  clickable: boolean;
}

/**
 * 爬取配置选项
 */
export interface ScrapingConfig {
  /** 目标URL */
  targetUrl: string;
  /** 浏览器配置 */
  browser: {
    width: number;
    height: number;
    timeout: number;
  };
  /** 等待配置 */
  delays: {
    pageLoad: number;
    elementInteraction: number;
    dataExtraction: number;
  };
  /** 重试配置 */
  retry: {
    maxAttempts: number;
    backoffMs: number;
  };
  /** 输出配置 */
  output: {
    jsonFile: string;
    csvFile: string;
    logFile: string;
  };
}

/**
 * 爬取统计信息
 */
export interface ScrapingStats {
  /** 开始时间 */
  startTime: string;
  /** 结束时间 */
  endTime?: string;
  /** 总处理时间（毫秒） */
  totalDuration?: number;
  /** 成功记录数 */
  successCount: number;
  /** 失败记录数 */
  errorCount: number;
  /** 跳过记录数 */
  skippedCount: number;
  /** 处理的计费模式数 */
  billingModesProcessed: number;
  /** 处理的地域大区数 */
  regionGroupsProcessed: number;
  /** 处理的具体地域数 */
  regionsProcessed: number;
  /** 处理的架构类型数 */
  architecturesProcessed: number;
  /** 处理的实例族数 */
  instanceFamiliesProcessed: number;
  /** 处理的实例类型数 */
  instanceTypesProcessed: number;
  /** 错误详情 */
  errors: Array<{
    timestamp: string;
    level: 'warning' | 'error' | 'critical';
    message: string;
    context?: any;
  }>;
}

/**
 * 特殊字符标记枚举
 */
export enum SpecialMarker {
  NEW = "新",
  DISCOUNT = "惠", 
  SOLD_OUT = "售罄",
  HOT = "热",
  RECOMMENDED = "推荐"
}

/**
 * 计费模式枚举
 */
export enum BillingMode {
  PAY_AS_YOU_GO = "按量计费",
  MONTHLY = "包年包月",
  SPOT = "竞价实例"
}

/**
 * 地域大区枚举
 */
export enum RegionGroup {
  CHINA = "中国",
  ASIA_PACIFIC = "亚太地区", 
  NORTH_AMERICA = "北美地区",
  EUROPE = "欧洲地区"
}

/**
 * 架构类型枚举
 */
export enum Architecture {
  X86 = "X86计算",
  ARM = "ARM计算",
  GPU = "GPU计算",
  FPGA = "FPGA计算"
}

/**
 * 爬取状态枚举
 */
export enum ScrapingStatus {
  NOT_STARTED = "not_started",
  IN_PROGRESS = "in_progress", 
  COMPLETED = "completed",
  FAILED = "failed",
  PAUSED = "paused"
}

/**
 * 日志级别枚举
 */
export enum LogLevel {
  DEBUG = "debug",
  INFO = "info", 
  WARN = "warn",
  ERROR = "error",
  CRITICAL = "critical"
}

/**
 * 数据验证结果
 */
export interface ValidationResult {
  /** 是否通过验证 */
  isValid: boolean;
  /** 验证错误信息 */
  errors: string[];
  /** 验证警告信息 */
  warnings: string[];
  /** 验证的字段数 */
  validatedFields: number;
}

/**
 * 页面交互结果
 */
export interface InteractionResult {
  /** 操作是否成功 */
  success: boolean;
  /** 结果消息 */
  message: string;
  /** 操作耗时（毫秒） */
  duration: number;
  /** 返回数据 */
  data?: any;
  /** 错误信息 */
  error?: string;
}
