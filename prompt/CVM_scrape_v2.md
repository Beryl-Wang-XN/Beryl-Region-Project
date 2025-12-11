# 腾讯云CVM自动化数据爬取系统开发规范

## 项目概述
开发一个专业的腾讯云CVM（云服务器）自动化数据爬取系统，使用Chrome MCP（Model Context Protocol）服务器进行页面交互和数据提取。系统需要实现完整的产品配置选项遍历，确保数据准确性和完整性。

## 核心技术要求

### 1. Chrome MCP Server集成
- **MCP服务器路径**: `/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js`
- **通信协议**: JSON-RPC 2.0
- **超时设置**: 30秒
- **缓冲区大小**: 1MB
- **错误处理**: 必须包含完整的异常捕获和重试机制

### 2. 页面交互验证机制
- 每次DOM操作后必须验证操作结果
- 使用`chrome_get_web_content`确认页面状态变化
- 异步加载元素需要适当的等待时间（建议2-5秒）
- 禁止依赖操作返回的"成功"状态，必须通过页面实际变化验证

## 数据结构规范

### ScrapedData接口定义
```typescript
interface ScrapedData {
  // 固定字段
  productCategory: "计算";           // 固定值
  productSubCategory: "云服务器 CVM"; // 固定值
  site: "中国站";                   // 固定值
  websiteUrl: string;               // 目标页面URL
  
  // 动态提取字段
  regionGroup: string;              // 大区名称（如"中国"）
  region: string;                   // 地域名称（如"北京"）
  billingMode: string;              // 计费模式（如"按量计费"）
  productName: string;              // 格式："架构-实例类型"
  
  // 内部处理字段
  regionId: string;
  architecture: string;
  instanceFamily: string;
  instanceType: string;
  verified: boolean;
  timestamp: string;
  coordinates?: { x: number; y: number };
}
```

## 6层嵌套遍历架构

### 第1层：计费模式遍历
- **目标元素**: `.buy-option-title`
- **操作**: 点击切换计费模式选项
- **验证**: 确认页面计费模式显示已更新
- **数据提取**: 记录当前选中的计费模式名称

### 第2层：地域大区遍历
- **目标元素**: `a.tea-tabs__tab`
- **过滤条件**: 排除包含"配置"和"镜像"文本的选项
- **操作**: 点击切换大区标签
- **验证**: 确认大区标签状态变为激活状态

### 第3层：具体地域遍历
- **目标容器**: `.tea-segment.buy-segment-discount`
- **目标元素**: `.tea-btn.tea-btn--weak`
- **操作**: 点击选择具体地域
- **验证**: 确认地域选择状态更新
- **数据处理**: 过滤特殊字符（如"新"、"惠"、"售罄"等后缀）

### 第4层：架构类型遍历
- **发现机制**: 动态识别当前可用的架构选项
- **操作**: 依次点击每个架构类型
- **验证**: 确认架构切换后页面内容更新

### 第5层：实例族遍历
- **依赖**: 基于当前选中的架构类型
- **发现机制**: 动态识别可用实例族选项
- **操作**: 依次点击每个实例族
- **验证**: 确认实例族选择后相关选项更新

### 第6层：实例类型遍历
- **依赖**: 基于当前选中的实例族
- **发现机制**: 动态识别所有可用实例类型
- **操作**: 点击每个实例类型并记录数据
- **数据处理**: 过滤特殊字符（如"新"、"惠"、"售罄"等后缀）

## 数据处理规范

### 1. 数据准确性要求
- **禁止编造数据**: 所有数据必须从页面实际提取
- **元素存在性验证**: 操作前必须确认目标元素存在
- **数据来源追踪**: 记录每个数据字段的提取来源

### 2. 特殊字符处理
- **识别标注**: 记录"新"、"惠"、"售罄"等特殊后缀
- **数据清洗**: 在productName字段中移除特殊字符
- **原始数据保留**: 在备注字段中保留原始文本

### 3. 实时数据记录
- **JSON文件**: 实时追加模式，每条记录立即写入
- **CSV文件**: 实时追加模式，包含表头
- **内存缓存**: 维护已处理元素集合，防止重复处理
- **错误恢复**: 单条记录失败不影响整体爬取进程

## 错误处理机制

### 1. 页面交互错误
- **超时处理**: 元素查找超时后记录错误并继续
- **元素不存在**: 记录缺失元素信息并跳过
- **点击失败**: 暂停程序，发挥错误

### 2. 数据提取错误
- **空值处理**: 记录空值原因并标记为未验证
- **格式错误**: 记录原始数据并标记格式异常
- **重复数据**: 基于唯一标识符去重

### 3. 系统级错误
- **网络超时**: 重试机制，最多3次
- **内存溢出**: 分批处理，定期清理缓存
- **文件写入失败**: 备用存储路径

## 代码质量标准

### 1. TypeScript规范
- **严格类型检查**: 启用strict模式
- **接口定义**: 所有数据结构必须有明确接口
- **类型注解**: 方法参数和返回值必须有类型声明
- **避免any**: 使用具体类型或联合类型

### 2. 日志记录格式
```typescript
// 标准日志格式
this.log('🔄 [计费模式] 开始处理: 按量计费');
this.log('✅ [大区切换] 成功: 中国 -> 亚太地区');
this.log('❌ [地域选择] 失败: 北京 - 元素未找到');
this.log('📊 [数据记录] 成功: X86计算-标准型SA5');
this.log('⚠️  [数据清洗] 特殊字符: 标准型SA5新 -> 标准型SA5');
```

### 3. 方法文档规范
```typescript
/**
 * 遍历指定计费模式下的所有配置选项
 * @param billingMode 计费模式名称
 * @param billingModeIndex 计费模式索引
 * @returns Promise<ScrapedData[]> 爬取的数据数组
 * @throws {Error} 当页面交互失败时抛出异常
 */
```

## 目标页面配置
- **URL**: `https://buy.cloud.tencent.com/cvm?tab=custom&step=1&devPayMode=monthly&regionId=15&zoneId=150002&instanceType=S5.MEDIUM4&supportConfidentiality=false&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0&timeSpan=6&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1`
- **浏览器分辨率**: 1280x1080
- **等待策略**: 页面加载完成后额外等待3秒确保动态内容加载

## 交付物要求
1. **完整TypeScript类文件**: 包含所有遍历逻辑和数据处理方法
2. **数据输出文件**: JSON和CSV格式的实时数据文件
3. **执行日志**: 详细的操作记录和错误信息
4. **数据统计报告**: 包含爬取数量、成功率、错误分析
5. **使用文档**: 系统部署和运行说明

## 性能和稳定性要求
- **内存使用**: 单次运行内存占用不超过500MB
- **数据完整性**: 每条记录必须包含所有8个必需字段
- **容错能力**: 单个元素失败不影响整体进程
- **可恢复性**: 支持从中断点继续执行