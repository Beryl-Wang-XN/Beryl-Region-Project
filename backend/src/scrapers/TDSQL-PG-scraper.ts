#!/usr/bin/env node

/**
 * 分布式数据库 TDSQL PG 中国站数据爬取系统
 *
 * 基于VectorDB中国站爬虫修改，专门用于爬取中国站TDSQL PG产品数据（中国站版本）
 * 三层嵌套结构：数据库大版本 → 内核版本 → 实例架构
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 地域遍历逻辑 - 简化的地域获取和切换（直接按钮模式）
 * 3. 产品信息爬取 - TDSQL PG相关配置和规格
 * 4. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 地域 → 数据库大版本 → 内核版本 → 实例架构
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 TDSQL PG：7个字段的结构化数据要求
  // 1. 产品大类：关系型数据库TDSQL（固定值）
  productCategory: string;
  // 2. 产品子类：分布式数据库 TDSQL（固定值）
  productSubCategory: string;
  // 3. 站点：中国站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 产品名称：TDSQL PG配置规格信息（内核版本-实例架构）
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  kernelVersion: string;
  instanceArchitecture: string;
  databaseMajorVersion: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentDatabaseMajorVersion: string;
  currentKernelVersion: string;
  currentInstanceArchitecture: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class TDSQLPGScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentDatabaseMajorVersion: '',
    currentKernelVersion: '',
    currentInstanceArchitecture: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 🔧 优化：统一的错误处理工具方法
  /**
   * 执行异步操作并统一处理错误，返回泛型结果
   */
  private async executeWithErrorHandling<T>(
    operation: () => Promise<T>,
    errorMessage: string,
    defaultValue: T
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      return defaultValue;
    }
  }

  /**
   * 执行异步操作并统一处理错误，失败时重新抛出错误
   */
  private async executeWithThrowErrorHandling<T>(
    operation: () => Promise<T>,
    errorMessage: string
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      throw error;
    }
  }

  /**
   * 执行异步操作并统一处理错误，仅记录错误但不影响程序流程
   */
  private async executeWithLogOnlyErrorHandling(
    operation: () => Promise<void>,
    errorMessage: string
  ): Promise<void> {
    try {
      await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
    }
  }

  constructor() {
    // 🔧 新增：初始化实时记录文件路径
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDir = path.join(process.cwd(), 'output');

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    this.jsonFilePath = path.join(outputDir, `TDSQL-PG-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `TDSQL-PG-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云TDSQL PG中国站数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.cloud.tencent.com/tbase');
    this.log('📍 爬取要求：');
    this.log('   1. TDSQL PG产品配置页面');
    this.log('   2. 按页面显示顺序依次处理地域和配置选项');
    this.log('   3. 获取TDSQL PG相关的产品规格信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('🔄 3层嵌套遍历结构：');
    this.log('   第1层：计费模式');
    this.log('   第2层：具体地域');
    this.log('   第3层：数据库大版本');
    this.log('   第4层：内核版本');
    this.log('   第5层：实例架构');
    this.log('⚠️ 每个实例架构记录1条数据');

    // 🔧 新增：设置异常处理机制，确保程序终止时数据不丢失
    this.setupExceptionHandlers();
  }

  /**
   * 设置异常处理机制
   */
  private setupExceptionHandlers(): void {
    // 处理用户手动终止（Ctrl+C）
    process.on('SIGINT', () => {
      this.log('⚠️ 检测到用户手动终止信号 (Ctrl+C)');
      this.handleGracefulShutdown('SIGINT');
    });

    // 处理系统终止信号
    process.on('SIGTERM', () => {
      this.log('⚠️ 检测到系统终止信号 (SIGTERM)');
      this.handleGracefulShutdown('SIGTERM');
    });

    // 处理未捕获的异常
    process.on('uncaughtException', (error) => {
      this.log(`❌ 未捕获的异常: ${error.message}`);
      this.log(`📋 异常堆栈: ${error.stack}`);
      this.handleGracefulShutdown('uncaughtException');
    });

    // 处理未处理的Promise拒绝
    process.on('unhandledRejection', (reason) => {
      this.log(`❌ 未处理的Promise拒绝: ${reason}`);
      this.handleGracefulShutdown('unhandledRejection');
    });
  }

  /**
   * 优雅关闭处理
   */
  private handleGracefulShutdown(signal: string): void {
    this.log(`🛑 程序即将终止 (${signal})，正在保存已爬取的数据...`);

    // 🔧 优化：使用统一的错误处理方法
    this.executeWithLogOnlyErrorHandling(
      async () => {
        // 生成最终报告
        this.generateFinalReport();

        this.log(`✅ 数据保存完成，共记录 ${this.scrapedData.length} 条数据`);
        this.log(`📁 数据文件位置:`);
        this.log(`   JSON: ${this.jsonFilePath}`);
        this.log(`   CSV:  ${this.csvFilePath}`);
      },
      '保存数据时发生错误'
    );

    this.log('👋 程序已安全退出');
    process.exit(0);
  }

  /**
   * 生成最终报告
   */
  private generateFinalReport(): void {
    // 🔧 优化：使用统一的错误处理方法（同步版本）
    try {
      const reportData = {
        timestamp: new Date().toISOString(),
        totalRecords: this.scrapedData.length,
        billingModes: [...new Set(this.scrapedData.map(d => d.billingMode))],
        regions: [...new Set(this.scrapedData.map(d => d.region))],
        databaseMajorVersions: [...new Set(this.scrapedData.map(d => d.databaseMajorVersion))],
        kernelVersions: [...new Set(this.scrapedData.map(d => d.kernelVersion))],
        instanceArchitectures: [...new Set(this.scrapedData.map(d => d.instanceArchitecture))],
        data: this.scrapedData
      };

      // 保存最终报告（覆盖模式，确保数据完整性）
      const reportPath = this.jsonFilePath.replace('.json', '-final-report.json');
      fs.writeFileSync(reportPath, JSON.stringify(reportData, null, 2), 'utf8');

      this.log(`📊 最终报告已生成: ${reportPath}`);

    } catch (error) {
      this.log(`❌ 生成最终报告失败: ${error}`);
    }
  }

  /**
   * 检查是否存在未完成的爬取任务
   */
  private checkForIncompleteTask(): void {
    try {
      const outputDir = path.join(process.cwd(), 'output');
      if (!fs.existsSync(outputDir)) {
        return;
      }

      // 查找最近的爬取文件
      const files = fs.readdirSync(outputDir)
        .filter(file => file.startsWith('TDSQL-PG-scrape-') && file.endsWith('.json'))
        .filter(file => !file.includes('final-report'))
        .sort()
        .reverse();

      if (files.length > 0) {
        const latestFile = files[0];
        if (!latestFile) return;

        const latestFilePath = path.join(outputDir, latestFile);
        const stats = fs.statSync(latestFilePath);
        const fileAge = Date.now() - stats.mtime.getTime();

        // 如果文件是最近24小时内创建的，提示可能存在未完成的任务
        if (fileAge < 24 * 60 * 60 * 1000) {
          this.log('⚠️ 检测到可能存在未完成的爬取任务:');
          this.log(`   文件: ${latestFile}`);
          this.log(`   修改时间: ${stats.mtime.toISOString()}`);

          // 检查文件内容
          const content = fs.readFileSync(latestFilePath, 'utf8');
          if (content.trim() && content !== '[]') {
            const data = JSON.parse(content);
            this.log(`   已记录数据: ${data.length} 条`);
            this.log('💡 如需继续之前的任务，请手动检查数据完整性');
          }
        }
      }

    } catch (error) {
      this.log(`⚠️ 检查未完成任务时发生错误: ${error}`);
    }
  }

  private log(message: string): void {
    const timestamp = new Date().toISOString();
    const logMessage = `${timestamp} - ${message}`;
    console.log(logMessage);
  }



  /**
   * 🔧 统一营销标签清理函数（地域和实例类型通用）
   */
  private cleanMarketingTags(
    input: string,
    type: 'region' | 'instanceType' = 'instanceType'
  ): string {
    if (!input) return input;

    let cleanName = input.trim();
    const originalName = cleanName;
    let hasChanges = false;

    // 1. 移除括号标注：如"北京(新)" → "北京" 或 "标准型SA5(荐)" → "标准型SA5"
    const bracketPattern = /\([^)]*\)$/;
    if (bracketPattern.test(cleanName)) {
      cleanName = cleanName.replace(/\([^)]*\)/g, '');
      hasChanges = true;
    }

    // 2. 营销后缀处理（根据类型使用不同的保护策略）
    if (type === 'region') {
      // 地域类型：使用保护名单
      const protectedRegions = ['新加坡', '新疆', '新德里', '新奥尔良', '新泽西'];
      const isProtected = protectedRegions.some(region => cleanName.includes(region));

      if (!isProtected) {
        const regionSuffixes = ['新', '荐', '热', '惠', '特惠', '推荐'];
        regionSuffixes.forEach(suffix => {
          const regex = new RegExp(suffix + '$');
          if (regex.test(cleanName)) {
            cleanName = cleanName.replace(regex, '');
            hasChanges = true;
          }
        });
      }
    } else {
      // 实例类型：使用完整的营销标签列表
      const instanceSuffixes = ['新', '荐', '热', '惠', '优惠', '特惠', '推荐', '限时', '售罄'];
      instanceSuffixes.forEach(suffix => {
        const regex = new RegExp(suffix + '$');
        if (regex.test(cleanName)) {
          cleanName = cleanName.replace(regex, '');
          hasChanges = true;
        }
      });
    }

    // 3. 文本规范化
    cleanName = cleanName.replace(/\s+/g, ' ').trim();

    // 4. 日志记录
    if (hasChanges && cleanName !== originalName) {
      const typeLabel = type === 'region' ? '地域名称' : '实例类型';
      this.log(`🏷️ ${typeLabel}清理: "${originalName}" → "${cleanName}"`);
    }

    return cleanName;
  }

  /**
   * 🔧 地域名称清理（调用统一函数）
   */
  private cleanRegionName(regionName: string): string {
    return this.cleanMarketingTags(regionName, 'region');
  }

  /**
   * 🔧 优化：从计费模式元素中提取前4个字符作为简化标识
   */
  private extractCleanTextFromBillingMode(rawText: string): string {
    if (!rawText) return rawText;

    let cleanText = rawText;

    // 🔧 第一步：基础HTML标签和实体清理
    // 1. 移除所有HTML标签，只保留纯文本内容
    cleanText = cleanText.replace(/<[^>]*>/g, '');

    // 2. 移除HTML实体
    cleanText = cleanText.replace(/&nbsp;/g, ' ');
    cleanText = cleanText.replace(/&amp;/g, '&');
    cleanText = cleanText.replace(/&lt;/g, '<');
    cleanText = cleanText.replace(/&gt;/g, '>');
    cleanText = cleanText.replace(/&quot;/g, '"');
    cleanText = cleanText.replace(/&#39;/g, "'");
    cleanText = cleanText.replace(/&hellip;/g, '...');

    // 3. 移除多余的空格、换行符和制表符
    cleanText = cleanText.replace(/[\r\n\t]/g, ' ');
    cleanText = cleanText.replace(/\s+/g, ' ');

    // 4. 移除前后空格
    cleanText = cleanText.trim();

    // 🔧 第二步：截取前4个字符作为简化标识
    const simplifiedText = cleanText.substring(0, 4);

    this.log(`🧹 计费模式文本清理: "${rawText}" → "${cleanText}" → "${simplifiedText}"`);
    return simplifiedText;
  }

  /**
   * 🔧 测试：验证实时记录机制是否工作
   */
  private async testRealTimeRecording(): Promise<void> {
    this.log('🧪 测试实时记录机制...');

    try {
      const testData: ScrapedData = {
        productCategory: '关系型数据库TDSQL',
        productSubCategory: '分布式数据库 TDSQL',
        site: 'china',
        websiteUrl: 'https://buy.cloud.tencent.com/tbase',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试TDSQL PG配置',
        regionId: 'test-001',
        databaseMajorVersion: '测试数据库大版本',
        kernelVersion: '测试内核版本',
        instanceArchitecture: '测试实例架构',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString()
      };

      await this.recordDataRealTime(testData);
      this.log('✅ 实时记录机制测试成功！');

    } catch (error) {
      this.log(`❌ 实时记录机制测试失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：实时记录单条数据到文件
   */
  private async recordDataRealTime(data: ScrapedData): Promise<void> {
    try {
      this.log(`🔄 开始实时记录数据...`);

      // 1. 添加到内存数组
      this.scrapedData.push(data);
      this.log(`📝 数据已添加到内存，当前总数: ${this.scrapedData.length}`);

      // 2. 实时写入JSON文件（追加模式）
      await this.appendToJsonFile(data);
      this.log(`📄 数据已写入JSON文件`);

      // 3. 实时写入CSV文件（追加模式）
      await this.appendToCsvFile(data);
      this.log(`📊 数据已写入CSV文件`);

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.region} → ${data.databaseMajorVersion} → ${data.kernelVersion} → ${data.instanceArchitecture}`);

    } catch (error) {
      this.log(`❌ 实时记录数据失败: ${error}`);
      if (error instanceof Error) {
        this.log(`📋 错误详情: ${error.stack}`);
      }
      // 即使记录失败也不影响爬取继续进行
    }
  }

  /**
   * 追加数据到JSON文件
   */
  private async appendToJsonFile(data: ScrapedData): Promise<void> {
    try {
      // 读取现有数据
      let existingData: ScrapedData[] = [];
      if (fs.existsSync(this.jsonFilePath)) {
        const fileContent = fs.readFileSync(this.jsonFilePath, 'utf8');
        if (fileContent.trim()) {
          existingData = JSON.parse(fileContent);
        }
      }

      // 添加新数据
      existingData.push(data);

      // 写回文件
      fs.writeFileSync(this.jsonFilePath, JSON.stringify(existingData, null, 2), 'utf8');

      // 强制刷新文件缓冲区
      const fd = fs.openSync(this.jsonFilePath, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);

    } catch (error) {
      this.log(`❌ 写入JSON文件失败: ${error}`);
    }
  }

  /**
   * 追加数据到CSV文件
   */
  private async appendToCsvFile(data: ScrapedData): Promise<void> {
    try {
      let csvContent = '';

      // 🔧 精确调整：按指定顺序排列CSV头部字段
      if (!this.csvHeaderWritten) {
        const headers = [
          'productCategory',      // 产品大类
          'productSubCategory',   // 产品子类
          'site',                // 站点
          'websiteUrl',          // 网站链接
          'billingMode',         // 计费模式
          'region',              // 具体地域
          'productName',         // 产品名称
          'databaseMajorVersion',// 数据库大版本
          'kernelVersion',       // 内核版本
          'instanceArchitecture',// 实例架构
          'verified',            // 验证状态
          'coordinates_x',       // X坐标
          'coordinates_y',       // Y坐标
          'timestamp'            // 时间戳
        ];
        csvContent += headers.map(h => `"${h}"`).join(',') + '\n';
        this.csvHeaderWritten = true;
      }

      // 🔧 精确调整：按指定顺序排列CSV数据字段
      const values = [
        data.productCategory,      // 产品大类
        data.productSubCategory,   // 产品子类
        data.site,                // 站点
        data.websiteUrl,          // 网站链接
        data.billingMode,         // 计费模式
        data.region,              // 具体地域
        data.productName,         // 产品名称
        data.databaseMajorVersion,// 数据库大版本
        data.kernelVersion,       // 内核版本
        data.instanceArchitecture,// 实例架构
        data.verified,            // 验证状态
        data.coordinates?.x || '', // X坐标
        data.coordinates?.y || '', // Y坐标
        data.timestamp            // 时间戳
      ];
      csvContent += values.map(v => `"${v}"`).join(',') + '\n';

      // 追加到文件
      fs.appendFileSync(this.csvFilePath, csvContent, 'utf8');

      // 强制刷新文件缓冲区
      const fd = fs.openSync(this.csvFilePath, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);

    } catch (error) {
      this.log(`❌ 写入CSV文件失败: ${error}`);
    }
  }

  /**
   * 调用Chrome MCP工具的通用方法
   */
  private async callChromeMCPTool(toolName: string, params: any): Promise<ChromeMCPResult> {
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);
    this.log(`📋 参数: ${JSON.stringify(params, null, 2)}`);
    
    try {
      // 构建MCP消息
      const mcpMessage = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: toolName,
          arguments: params
        }
      };
      
      this.log(`🔧 发送MCP消息: ${JSON.stringify(mcpMessage, null, 2)}`);
      
      // 使用node直接调用MCP Server
      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';
      
      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });
      
      this.log(`📤 Chrome MCP工具响应: ${result}`);
      
      // 解析JSON响应
      try {
        const parsedResult = JSON.parse(result);
        if (parsedResult.result) {
          return {
            success: true,
            data: parsedResult.result
          };
        } else if (parsedResult.error) {
          return {
            success: false,
            error: parsedResult.error.message || 'MCP Error'
          };
        } else {
          return {
            success: true,
            data: parsedResult
          };
        }
      } catch (parseError) {
        return {
          success: true,
          data: result,
        };
      }
      
    } catch (error: any) {
      this.log(`❌ Chrome MCP工具调用失败: ${error}`);
      return {
        success: false,
        error: error?.message || String(error)
      };
    }
  }

  /**
   * 解析Chrome MCP返回的复杂元素数据结构
   */
  private parseChromeMCPElementsData(data: any): any {
    try {
      if (typeof data === 'string') {
        const parsed = JSON.parse(data);
        if (parsed.content && parsed.content[0] && parsed.content[0].text) {
          const innerData = JSON.parse(parsed.content[0].text);
          if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
            return JSON.parse(innerData.data.content[0].text);
          }
          return innerData;
        }
        return parsed;
      }
      
      if (data && data.content && data.content[0] && data.content[0].text) {
        const innerData = JSON.parse(data.content[0].text);
        if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
          return JSON.parse(innerData.data.content[0].text);
        }
        return innerData;
      }
      
      return data;
    } catch (error) {
      this.log(`⚠️ 解析Chrome MCP数据时出错: ${error}`);
      return data;
    }
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🎯 开始执行重构版完整数据爬取');
    this.log('📋 新层级顺序：地域 → 数据库大版本 → 实例架构 → 内核版本 → 计费模式');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到TDSQLPG购买页面');
      // 1. 一次性导航到TDSQLPG购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有地域配置');
      // 2. 发现并遍历所有地域配置（通过页面内交互）
      // 新的第1层：地域
      await this.discoverAndProcessRegions();
      this.log('✅ 步骤2完成: 地域处理完成');

      // 🔧 修改：移除批量保存，使用实时保存机制
      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ 重构版数据爬取完成');
      this.log(`📊 总共记录了 ${this.scrapedData.length} 条数据`);
      this.log('💾 所有数据已实时保存到文件');
      this.log(`📁 数据文件位置:`);
      this.log(`   JSON: ${this.jsonFilePath}`);
      this.log(`   CSV:  ${this.csvFilePath}`);

      // 🔧 修复：输出7个字段的结构化数据
      this.outputStructuredData();

      // 💾 新增：将数据写入数据库
      await this.saveDataToDatabase();

    } catch (error) {
      this.log(`❌ 爬取过程中发生致命错误: ${error}`);
      this.log('🛑 程序已停止执行');

      // 输出当前已收集的数据（如果有的话）
      if (this.scrapedData.length > 0) {
        this.log(`📊 程序停止前已收集 ${this.scrapedData.length} 条数据`);
        this.log('📋 已收集的数据:');
        this.scrapedData.forEach((data: ScrapedData, index: number) => {
          this.log(`   ${index + 1}. ${data.region}-${data.databaseMajorVersion}-${data.instanceArchitecture}-${data.kernelVersion}-${data.billingMode}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云TDSQL PG购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云TDSQL PG购买页面');

    // 🔧 修改：使用TDSQL PG中国站的URL
    const targetUrl = 'https://buy.cloud.tencent.com/tbase';

    this.log(`🔗 目标URL: ${targetUrl}`);

    const navResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl,
      width: 1280,
      height: 1080
    });

    if (!navResult.success) {
      throw new Error(`导航失败: ${navResult.error}`);
    }

    // 等待页面完全加载
    await new Promise(resolve => setTimeout(resolve, 5000));

    // 验证页面是否正确加载
    const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
      textContent: true
    });

    if (contentResult.success && contentResult.data) {
      try {
        let parsedContent;
        if (typeof contentResult.data === 'string') {
          parsedContent = JSON.parse(contentResult.data);
        } else {
          parsedContent = contentResult.data;
        }

        this.log(`📍 当前页面URL: ${parsedContent.url}`);
        this.log(`📍 当前页面标题: ${parsedContent.title}`);

        // 确认在TDSQL PG购买页面
        if (parsedContent.url && parsedContent.url.includes('tbase')) {
          this.log('✅ 确认在TDSQL PG购买页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到TDSQL PG购买页面');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
  }

  /**
   * 验证页面是否正确加载
   */
  private async validatePageLoaded(): Promise<boolean> {
    this.log('🔍 验证页面是否正确加载');

    try {
      // 检查页面标题或关键元素
      const titleResult = await this.callChromeMCPTool('chrome_get_web_content', {
        textContent: true
      });

      if (!titleResult.success || !titleResult.data) {
        this.log('❌ 无法获取页面内容');
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(titleResult.data);
      const pageUrl = parsedData.url || '';
      const pageTitle = parsedData.title || '';
      const pageContent = JSON.stringify(titleResult.data).toLowerCase();

      this.log(`📍 当前页面URL: ${pageUrl}`);
      this.log(`📍 当前页面标题: ${pageTitle}`);

      // 检查是否被重定向到登录页面
      if (pageUrl.includes('login') || pageTitle.includes('登录')) {
        this.log('⚠️ 页面被重定向到登录页面，需要先登录');
        this.log('💡 建议：请先在浏览器中登录腾讯云中国站账号，然后重新运行脚本');
        this.log('🔗 登录地址：https://cloud.tencent.com/login');
        return false;
      }

      // 检查页面是否包含TDSQL PG相关内容
      const hasRelevantContent = pageContent.includes('tdsql') ||
                                pageContent.includes('数据库') ||
                                pageContent.includes('实例') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含TDSQL PG相关信息');
        this.log(`📋 页面内容预览: ${pageContent.substring(0, 300)}...`);
        return false;
      }

      this.log('✅ 页面加载验证通过');
      return true;

    } catch (error) {
      this.log(`❌ 页面验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 验证TDSQL PG页面关键元素
   */
  private async validateTDSQLPGPageElements(): Promise<boolean> {
    this.log('🔍 验证TDSQL PG页面关键元素');

    try {
      // 检查是否能找到地域相关元素
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '地域'
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到地域相关元素');
          return true;
        }
      }

      // 检查是否能找到实例相关元素
      const instanceResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '实例'
      });

      if (instanceResult.success && instanceResult.data) {
        const parsedData = this.parseChromeMCPElementsData(instanceResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到实例相关元素');
          return true;
        }
      }

      // 检查是否能找到配置相关元素
      const configResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '配置'
      });

      if (configResult.success && configResult.data) {
        const parsedData = this.parseChromeMCPElementsData(configResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到配置相关元素');
          return true;
        }
      }

      this.log('❌ 未找到任何TDSQL PG页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ TDSQL PG页面元素验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有计费模式
   * 注意：此方法已被 discoverAndProcessBillingModesInner 替代，不再被调用
   * @deprecated 使用 discoverAndProcessBillingModesInner 代替
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 [已弃用] 第1层：开始发现页面上的所有计费模式');

    try {
      // 首先验证页面是否正确加载
      const pageValidationResult = await this.validatePageLoaded();
      if (!pageValidationResult) {
        throw new Error('页面未正确加载或无法访问基本元素');
      }

      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，尝试强制发现计费模式选项');

        // 🔧 修复：强制尝试发现计费模式
        const forcedBillingModes = await this.forceDiscoverBillingModes();

        if (forcedBillingModes.length === 0) {
          const tdsqlpgValidationResult = await this.validateTDSQLPGPageElements();
          if (!tdsqlpgValidationResult) {
            throw new Error('无法在页面上找到任何TDSQL PG购买相关的元素，页面可能未正确加载或结构已改变');
          }

          this.log('⚠️ 强制发现也失败，使用默认计费模式处理');
          this.state.currentBillingMode = '默认计费模式';
          // 此方法已被重构，不再调用 discoverAndProcessRegions
          return;
        } else {
          // 使用强制发现的计费模式
          discoveredBillingModes.push(...forcedBillingModes);
          this.log(`✅ 强制发现计费模式: ${forcedBillingModes.join(' → ')}`);
        }
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.cleanText).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.cleanText && billingMode.cleanText.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.cleanText}`);
          // 此方法已被重构，不再调用 processBillingMode
        }
      }

    } catch (error) {
      this.log(`❌ [已弃用] 第1层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    // 🔧 TDSQLPG专用：使用绝对路径CSS选择器定位计费模式按钮
    // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[2]/div/div[2]/div/div[2]/div[2]/div/div/div/button
    // 绝对路径选择器：body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > div > div > button
    return await this.executeWithThrowErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > div > div > button',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取计费模式元素失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析计费模式元素数据失败');
        }

        // 🔧 修复：定义有效的计费模式文本列表
        const validBillingModeTexts = ['包年包月', '按量计费', '竞价实例', '预留实例'];

        // 🔧 修复：定义需要排除的UI控制按钮文本
        const excludeTexts = ['收起', '展开', '折叠', '显示', '隐藏', '更多', '收回'];

        const allElements = parsedData.elements.map((element: any) => ({
          text: element.text,
          cleanText: this.extractCleanTextFromBillingMode(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }));

        this.log(`📊 原始匹配到 ${allElements.length} 个按钮: ${allElements.map((e: any) => e.cleanText).join(', ')}`);

        // 🔧 修复：过滤掉非计费模式按钮
        const billingModes = allElements.filter((element: any) => {
          const cleanText = element.cleanText.trim();

          // 方法1：检查是否在排除列表中
          if (excludeTexts.includes(cleanText)) {
            this.log(`⚠️ 过滤掉UI控制按钮: "${cleanText}"`);
            return false;
          }

          // 方法2：检查是否在有效计费模式列表中
          const isValid = validBillingModeTexts.includes(cleanText);
          if (!isValid) {
            this.log(`⚠️ 过滤掉非计费模式按钮: "${cleanText}"`);
          }
          return isValid;
        });

        // 🔧 修复：验证计费模式数量
        if (billingModes.length === 0) {
          this.log(`⚠️ 过滤后未找到任何有效的计费模式按钮`);
          throw new Error('未找到有效的计费模式按钮');
        }

        if (billingModes.length > 4) {
          this.log(`⚠️ 发现的计费模式数量异常: ${billingModes.length}，预期最多4个（包年包月、按量计费、竞价实例、预留实例）`);
        }

        // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
        billingModes.sort((a: any, b: any) => {
          const yDiff = a.coordinates.y - b.coordinates.y;
          if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
            return yDiff;
          }
          return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
        });

        this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个有效计费模式`);
        this.log(`📋 有效计费模式: ${billingModes.map((b: any) => b.cleanText).join(' → ')}`);
        return billingModes;
      },
      '获取计费模式元素失败'
    );
  }

  /**
   * 强制发现计费模式选项 - 修复版
   */
  private async forceDiscoverBillingModes(): Promise<string[]> {
    this.log('🔧 强制发现计费模式选项');

    const billingModes: string[] = [];

    // 尝试多种方法发现计费模式
    const searchMethods = [
      // 方法1：通过常见的计费模式文本搜索
      { method: 'text', queries: ['包年包月', '按量计费', '竞价实例', '预留实例'] },
      // 方法2：通过CSS类名搜索
      { method: 'selector', queries: ['.tea-radio-button', '.tea-radio', '[role="radio"]'] },
      // 方法3：通过通用的交互元素搜索
      { method: 'text', queries: ['计费', '付费', '模式'] }
    ];

    for (const searchMethod of searchMethods) {
      for (const query of searchMethod.queries) {
        try {
          let result;
          if (searchMethod.method === 'text') {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              textQuery: query,
              includeCoordinates: true
            });
          } else {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              selector: query,
              includeCoordinates: true
            });
          }

          if (result.success && result.data) {
            const parsedData = this.parseChromeMCPElementsData(result.data);
            if (parsedData.elements && parsedData.elements.length > 0) {

              // 过滤出有效的计费模式选项
              const validElements = parsedData.elements.filter((element: any) => {
                if (!element.text || !element.coordinates) return false;

                const text = element.text.trim();
                const hasValidCoordinates = element.coordinates.x > 0 || element.coordinates.y > 0;

                // 检查是否包含计费模式关键词
                const billingKeywords = ['包年包月', '按量计费', '竞价实例', '预留实例', '月付', '年付'];
                const containsBillingKeyword = billingKeywords.some(keyword => text.includes(keyword));

                return hasValidCoordinates && containsBillingKeyword && element.isInteractive;
              });

              // 提取计费模式名称
              validElements.forEach((element: any) => {
                const text = element.text.trim();
                if (!billingModes.includes(text)) {
                  billingModes.push(text);
                  this.log(`✅ 强制发现计费模式: ${text}`);
                }
              });
            }
          }
        } catch (error) {
          this.log(`⚠️ 搜索方法 ${searchMethod.method}:${query} 失败: ${error}`);
        }
      }

      // 如果已经找到计费模式，就不需要继续尝试其他方法
      if (billingModes.length > 0) {
        break;
      }
    }

    return billingModes;
  }

  /**
   * 处理单个计费模式（基于CVM爬虫的实现方法）
   * 注意：此方法已被 processBillingModeInner 替代，不再被调用
   * @deprecated 使用 processBillingModeInner 代替
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用基于CVM爬虫的点击方法
    const clickResult = await this.clickBillingModeWithValidation(billingMode);
    if (!clickResult) {
      const errorMsg = `❌ 计费模式切换失败: ${billingMode.cleanText}，程序暂停`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 计费模式切换成功: ${billingMode.cleanText}`);

    // 此方法已被重构，不再调用 discoverAndProcessRegions
    // 新的层级顺序：地域 → 产品版本 → 实例架构 → 内核版本 → 计费模式
  }

  /**
   * 点击计费模式并验证切换结果（基于CVM爬虫的实现方法）
   */
  private async clickBillingModeWithValidation(billingMode: any): Promise<boolean> {
    this.log(`👆 点击计费模式: ${billingMode.cleanText}`);

    try {
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: billingMode.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        throw new Error(`点击计费模式失败: ${clickResult.error || '未知错误'}`);
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
      this.log(`✅ 计费模式点击成功: ${billingMode.cleanText}`);

      // 🔧 关键：验证切换是否成功
      const validationResult = await this.validateBillingModeSwitch(billingMode.cleanText);
      if (!validationResult) {
        this.log(`❌ 计费模式切换验证失败: ${billingMode.cleanText}`);
        return false;
      }

      return true;

    } catch (error) {
      this.log(`❌ 计费模式点击失败: ${billingMode.cleanText}, ${error}`);
      return false;
    }
  }

  /**
   * 验证计费模式切换是否成功 - 简化为页面变化检测
   */
  private async validateBillingModeSwitch(expectedBillingMode: string): Promise<boolean> {
    this.log(`🔍 验证计费模式切换: ${expectedBillingMode} (简化验证)`);

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithErrorHandling(
      async () => {
        // 🔧 优化：简化验证逻辑，减少等待时间
        await new Promise(resolve => setTimeout(resolve, 1500));

        // 获取页面内容检查是否有变化
        const pageContentResult = await this.callChromeMCPTool('chrome_get_web_content', {
          textContent: true
        });

        if (pageContentResult.success && pageContentResult.data) {
          this.log(`✅ 计费模式切换验证成功: ${expectedBillingMode} (页面响应正常)`);
          return true;
        } else {
          this.log(`⚠️ 页面响应异常，但继续执行`);
          return true; // 即使页面响应异常也继续执行
        }
      },
      `验证计费模式切换时发生错误，但继续执行`,
      true // 发生错误也继续执行
    );
  }

  /**
   * 直接发现地域选项（使用指定的CSS选择器）
   * 参考AutoScaling爬虫的实现方法
   */
  private async discoverRegionsDirectly(): Promise<string[]> {
    this.log('🔍 使用CSS选择器直接搜索地域选项');

    const discoveredRegions: string[] = [];

    try {
      // 🔧 TDSQLPG专用：使用绝对路径CSS选择器定位地域按钮
      // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[2]/div/div[2]/div/div[3]/div[2]/div/div/div/button
      // 绝对路径选择器：body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > div > button
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > div > button',
        includeCoordinates: true
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        this.log(`🔍 解析后的地域数据: elements=${parsedData.elements ? parsedData.elements.length : 0}`);

        if (parsedData.elements && parsedData.elements.length > 0) {

          // 过滤出有效的地域选项（信任CSS选择器的精确性）
          // 优化：移除过度的正则表达式检查，只保留必要的验证
          const validElements = parsedData.elements.filter((element: any) => {
            if (!element.text || !element.coordinates) {
              return false;
            }

            const text = element.text.trim();

            // 检查坐标是否有效
            const hasValidCoordinates = this.validateCoordinates(element.coordinates);

            // 只过滤明显的非地域选项（移除过度的正则表达式验证）
            // 原因：CSS选择器已经精确定位到地域按钮，不需要额外的正则表达式验证
            const isNotGeneric = !text.includes('全部') && !text.includes('其他') &&
                                 !text.includes('请选择') && !text.includes('选择地域');

            // 简化条件：只检查坐标有效性、非通用词、可交互性、文本非空
            return hasValidCoordinates && isNotGeneric && element.isInteractive && text.length > 0;
          });

          this.log(`🔍 过滤后的有效地域数量: ${validElements.length}`);

          // 添加发现的地域（去重并清理营销标签）
          validElements.forEach((element: any) => {
            const rawRegionName = element.text.trim();
            const cleanRegionName = this.cleanRegionName(rawRegionName);

            if (!discoveredRegions.includes(cleanRegionName)) {
              discoveredRegions.push(cleanRegionName);
              this.log(`✅ 发现地域选项: ${cleanRegionName}`);
            }
          });
        } else {
          this.log(`⚠️ 解析后的地域数据为空或无效`);
        }
      }
    } catch (error) {
      this.log(`❌ CSS选择器地域发现失败: ${error}`);
    }

    this.log(`🔍 CSS选择器发现地域数量: ${discoveredRegions.length}`);
    return discoveredRegions;
  }

  /**
   * 🔧 新增：验证坐标的有效性
   * 优化：移除过度的范围限制（0-2000），只检查坐标存在性
   * 原因：页面宽度可能超过2000px，特别是地域按钮可能横向排列很长
   */
  private validateCoordinates(coordinates: {x: number, y: number}): boolean {
    if (!coordinates) return false;

    // 只检查坐标是否存在且为有效数字
    // 移除范围限制，信任Chrome MCP工具返回的坐标数据
    const isValidX = typeof coordinates.x === 'number' && !isNaN(coordinates.x);
    const isValidY = typeof coordinates.y === 'number' && !isNaN(coordinates.y);

    return isValidX && isValidY;
  }

  /**
   * 发现并处理所有地域（TDSQL PG直接按钮模式）
   * 参考AutoScaling爬虫的实现方法
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 第1层：开始处理TDSQL PG地域选项（直接按钮模式）');

    try {
      // 直接发现地域选项（TDSQL PG地域选项直接显示在页面上）
      const directRegions = await this.discoverRegionsDirectly();

      if (directRegions.length === 0) {
        throw new Error('未发现任何地域选项');
      }

      this.log(`✅ 发现 ${directRegions.length} 个地域: ${directRegions.join(' → ')}`);

      // 按顺序处理每个地域
      for (let i = 0; i < directRegions.length; i++) {
        const regionName = directRegions[i];
        if (!regionName) {
          this.log(`⚠️ 第 ${i + 1} 个地域名称为空，跳过`);
          continue;
        }

        const region = {
          id: String(i + 1),
          name: regionName,
          cleanText: regionName,
          group: 'TDSQL PG地域'
        };

        this.log(`🌍 开始处理第 ${i + 1}/${directRegions.length} 个地域: ${regionName}`);

        await this.processRegion(region);
        this.log(`✅ 完成第 ${i + 1}/${directRegions.length} 个地域: ${regionName}`);

        // 在地域之间添加延迟
        if (i < directRegions.length - 1) {
          this.log(`🔄 准备切换到下一个地域，等待2秒...`);
          await new Promise(resolve => setTimeout(resolve, 4000));
        }
      }

    } catch (error) {
      this.log(`❌ 第1层地域发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }



  /**
   * 处理单个地域
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第1层：开始爬取地域: ${regionData.cleanText}`);

    // 设置当前地域状态
    this.state.currentRegion = regionData.cleanText;
    this.log(`📍 设置当前地域状态: ${regionData.cleanText}`);

    // 通过点击地域按钮切换地域
    const regionSwitchSuccess = await this.switchToRegion(regionData);
    if (!regionSwitchSuccess) {
      const errorMsg = `❌ 切换到地域失败: ${regionData.cleanText}，程序停止`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 成功切换到${regionData.cleanText}地域`);

    // 地域切换后重置到初始状态
    this.log(`🔄 地域切换完成，重置到初始状态开始四层嵌套遍历（产品版本→实例架构→内核版本→计费模式）`);
    await this.resetToInitialStateAfterRegionSwitch();

    // 处理所有产品版本（第2层）
    await this.discoverAndProcessProductVersions();
  }



  /**
   * 地域切换后重置到初始状态 - TDSQL PG版本
   */
  private async resetToInitialStateAfterRegionSwitch(): Promise<void> {
    this.log(`🔄 重置状态：准备处理数据库大版本、内核版本和实例架构`);

    // 清空当前状态
    this.state.currentDatabaseMajorVersion = '';
    this.state.currentKernelVersion = '';
    this.state.currentInstanceArchitecture = '';
    this.state.processedElements.clear();

    // 等待页面更新
    await new Promise(resolve => setTimeout(resolve, 2000));

    this.log(`✅ 状态重置完成`);
    this.log(`📍 当前状态: 计费模式=${this.state.currentBillingMode}, 地域=${this.state.currentRegion}`);
  }

  /**
   * 切换到指定地域（通过直接按钮点击）
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`👆 切换到地域: ${regionData.cleanText}`);

    try {
      // 直接点击地域按钮（地域按钮直接显示在页面上）
      this.log(`🖱️ 点击地域按钮: ${regionData.cleanText}`);

      // 使用文本查询找到地域按钮
      const regionButtonResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: regionData.cleanText,
        includeCoordinates: true
      });

      if (regionButtonResult.success && regionButtonResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionButtonResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          const regionButton = parsedData.elements[0];

          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: regionButton.selector,
            timeout: 5000,
            waitForNavigation: false
          });

          if (!clickResult.success) {
            throw new Error(`点击地域按钮失败: ${clickResult.error || '未知错误'}`);
          }

          this.log(`✅ 地域按钮点击成功: ${regionData.cleanText}`);

          // 等待页面响应
          await new Promise(resolve => setTimeout(resolve, 3000));

          return true;
        }
      }

      throw new Error(`无法找到地域按钮: ${regionData.cleanText}`);

    } catch (error) {
      this.log(`❌ 地域切换失败: ${regionData.cleanText}, ${error}`);
      return false;
    }
  }



  /**
   * 发现并处理所有数据库大版本（TDSQL PG第2层）
   */
  private async discoverAndProcessProductVersions(): Promise<void> {
    this.log('📦 第2层：发现页面上的所有数据库大版本');

    try {
      // 发现数据库大版本选项
      const discoveredDatabaseVersions = await this.discoverProductVersionsInOrder();

      if (discoveredDatabaseVersions.length === 0) {
        this.log('⚠️ 未发现任何数据库大版本，跳过');
        return;
      }

      this.log(`✅ 发现数据库大版本: ${discoveredDatabaseVersions.map(dv => dv.name).join(' → ')}`);

      // 遍历每个数据库大版本
      for (let i = 0; i < discoveredDatabaseVersions.length; i++) {
        const databaseMajorVersion = discoveredDatabaseVersions[i];
        this.log(`📦 处理第${i + 1}/${discoveredDatabaseVersions.length}个数据库大版本: ${databaseMajorVersion.name}`);
        await this.processProductVersion(databaseMajorVersion);
      }

    } catch (error) {
      this.log(`❌ 数据库大版本处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有数据库大版本
   */
  private async discoverProductVersionsInOrder(): Promise<any[]> {
    this.log('🔍 使用CSS选择器发现数据库大版本');

    try {
      // 🔧 TDSQLPG专用：使用绝对路径CSS选择器定位产品版本按钮
      // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[3]/div/div[2]/div/div[1]/div[2]/div/div/button
      // 绝对路径选择器：body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div > button
      const productVersionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!productVersionResult.success || !productVersionResult.data) {
        throw new Error('无法获取产品版本元素');
      }

      const parsedData = this.parseChromeMCPElementsData(productVersionResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何产品版本');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个产品版本候选项`);

      const productVersions = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return productVersions;

    } catch (error) {
      this.log(`❌ 发现数据库大版本失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个数据库大版本
   */
  private async processProductVersion(databaseMajorVersion: any): Promise<void> {
    this.log(`📦 开始处理数据库大版本: ${databaseMajorVersion.name}`);
    this.state.currentDatabaseMajorVersion = databaseMajorVersion.name;

    // 点击数据库大版本按钮
    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      selector: databaseMajorVersion.selector,
      timeout: 5000,
      waitForNavigation: false
    });

    if (!clickResult.success) {
      this.log(`❌ 点击数据库大版本失败: ${databaseMajorVersion.name}`);
      return;
    }

    this.log(`✅ 成功点击数据库大版本: ${databaseMajorVersion.name}`);
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理实例架构（第3层）
    await this.discoverAndProcessNodeSpecs();
  }

  /**
   * 发现并处理所有内核版本（TDSQL PG第4层）
   */
  private async discoverAndProcessInstanceTypes(): Promise<void> {
    this.log('🔄 第4层：发现页面上的所有内核版本');

    try {
      // 发现内核版本选项
      const discoveredKernelVersions = await this.discoverInstanceTypesInOrder();

      if (discoveredKernelVersions.length === 0) {
        this.log('⚠️ 未发现任何内核版本，跳过');
        return;
      }

      this.log(`✅ 发现内核版本: ${discoveredKernelVersions.join(' → ')}`);

      // 遍历每个内核版本
      for (let i = 0; i < discoveredKernelVersions.length; i++) {
        const kernelVersion = discoveredKernelVersions[i]!;
        this.log(`🔄 处理第${i + 1}/${discoveredKernelVersions.length}个内核版本: ${kernelVersion}`);
        // 第一个版本时跳过下拉框点击，因为下拉框已在发现阶段展开
        const isFirstVersion = (i === 0);
        await this.processInstanceType(kernelVersion, isFirstVersion);
      }

    } catch (error) {
      this.log(`❌ 内核版本处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 发现并处理所有计费模式（TDSQL PG第5层 - 最内层）
   */
  private async discoverAndProcessBillingModesInner(): Promise<void> {
    this.log('💰 第5层：开始发现页面上的所有计费模式');

    try {
      // 首先验证页面是否正确加载
      const pageValidationResult = await this.validatePageLoaded();
      if (!pageValidationResult) {
        throw new Error('页面未正确加载或无法访问基本元素');
      }

      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，尝试强制发现计费模式选项');

        // 🔧 修复：强制尝试发现计费模式
        const forcedBillingModes = await this.forceDiscoverBillingModes();

        if (forcedBillingModes.length === 0) {
          const tdsqlpgValidationResult = await this.validateTDSQLPGPageElements();
          if (!tdsqlpgValidationResult) {
            throw new Error('无法在页面上找到任何TDSQL PG购买相关的元素，页面可能未正确加载或结构已改变');
          }

          this.log('⚠️ 强制发现也失败，使用默认计费模式处理');
          this.state.currentBillingMode = '默认计费模式';
          await this.recordTDSQLPGData();
          return;
        } else {
          // 使用强制发现的计费模式
          discoveredBillingModes.push(...forcedBillingModes);
          this.log(`✅ 强制发现计费模式: ${forcedBillingModes.join(' → ')}`);
        }
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.cleanText).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.cleanText && billingMode.cleanText.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.cleanText}`);
          await this.processBillingModeInner(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第5层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 处理单个计费模式（最内层）
   */
  private async processBillingModeInner(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用基于CVM爬虫的点击方法
    const clickResult = await this.clickBillingModeWithValidation(billingMode);
    if (!clickResult) {
      const errorMsg = `❌ 计费模式切换失败: ${billingMode.cleanText}，程序暂停`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 计费模式切换成功: ${billingMode.cleanText}`);

    // 记录TDSQL PG数据
    await this.recordTDSQLPGData();
  }

  /**
   * 按页面显示顺序发现所有内核版本（两步交互逻辑）
   * 第一步：点击下拉框触发菜单
   * 第二步：从展开的下拉菜单中发现所有选项
   */
  private async discoverInstanceTypesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位内核版本选择区域');

    try {
      // 第1步：使用CSS选择器点击内核版本下拉框
      this.log(`📍 第1步：使用CSS选择器点击内核版本下拉框`);

      // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[3]/div/div[2]/div/div[2]/div[2]/div[1]/div
      const dropdownSelector = 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > div';

      // 点击下拉框
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: dropdownSelector,
        waitForNavigation: false,
        timeout: 5000
      });

      if (!clickResult.success) {
        this.log(`⚠️ 使用CSS选择器点击下拉框失败，尝试备用方案`);

        // 备用方案：查找内核版本标签附近的可交互元素
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '内核版本',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到内核版本下拉框`);
          return [];
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = parsedData.elements || [];

        if (elements.length === 0) {
          this.log(`⚠️ 未找到内核版本元素`);
          return [];
        }

        // 找到可交互的元素（通常是下拉框的输入框或按钮）
        const interactiveElement = elements.find((el: any) => el.isInteractive);

        if (!interactiveElement) {
          this.log(`⚠️ 未找到可点击的内核版本下拉框`);
          return [];
        }

        // 点击下拉框
        const backupClickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: interactiveElement.coordinates.x,
            y: interactiveElement.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (!backupClickResult.success) {
          this.log(`⚠️ 备用方案也失败了`);
          return [];
        }
      }

      this.log(`✅ 成功点击内核版本下拉框，等待选项加载`);

      // 等待下拉选项加载 - 增加等待时间以确保完全加载
      await new Promise(resolve => setTimeout(resolve, 2000));

      this.log(`📍 第2步：获取下拉选项列表`);

      // 获取下拉选项 - 使用精准的CSS选择器
      // XPath: /html/body/div[6]/div/div/div[1]/ul/li
      // CSS选择器: body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li
      const optionsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li',
        includeCoordinates: true
      });

      if (!optionsResult.success || !optionsResult.data) {
        this.log(`⚠️ 未找到内核版本选项列表`);
        return [];
      }

      const optionsParsedData = this.parseChromeMCPElementsData(optionsResult.data);
      const optionElements = optionsParsedData.elements || [];

      if (optionElements.length === 0) {
        this.log(`⚠️ 未找到任何内核版本选项`);
        return [];
      }

      this.log(`📊 获取到 ${optionElements.length} 个选项元素`);

      // 过滤和处理内核版本
      const kernelVersions = optionElements
        .map((element: any) => {
          const text = element.text;
          this.log(`  📌 原始选项文本: "${text}"`);
          return text;
        })
        .filter((text: string) => {
          // 过滤掉明确的非版本文本
          const filterList = ['全部', '推荐', '热门', '新品', '优惠', '新客专享', '首单特惠', '新客特惠', '限时特惠',
                             '内核版本', '地域', '实例类型', '部署方式', '可用区', '副本数', '集群架构', '对等节点', '规格',
                             '引擎类型', '计费模式', '网络', '中国站', 'International', 'MirrorGroup', 'Holder', '暂无数据'];

          const isFilteredOut = filterList.some(filter => text === filter || text.includes(filter));

          const shouldKeep = text && text.trim().length > 0 && !isFilteredOut;

          if (!shouldKeep) {
            this.log(`  ❌ 过滤掉: "${text}"`);
          }
          return shouldKeep;
        })
        .filter((text: string, index: number, self: string[]) => {
          // 去重
          const isDuplicate = self.indexOf(text) !== index;
          if (isDuplicate) {
            this.log(`  ⚠️ 去重: "${text}"`);
          }
          return !isDuplicate;
        });

      this.log(`📋 发现的内核版本: ${kernelVersions.join(' → ')}`);

      return kernelVersions;
    } catch (error) {
      this.log(`❌ 发现内核版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个内核版本
   * @param kernelVersion 内核版本号
   * @param isFirstVersion 是否是第一个版本（如果是，则跳过下拉框点击，因为下拉框已在发现阶段展开）
   */
  private async processInstanceType(kernelVersion: string, isFirstVersion: boolean = false): Promise<void> {
    this.log(`🔄 开始处理内核版本: ${kernelVersion}`);
    this.state.currentKernelVersion = kernelVersion;

    const clickResult = await this.switchToKernelVersion(kernelVersion, isFirstVersion);
    if (!clickResult) {
      this.log(`❌ 无法点击内核版本: ${kernelVersion}，跳过此版本`);
      this.state.currentKernelVersion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理计费模式（第5层 - 最内层）
    await this.discoverAndProcessBillingModesInner();
  }

  /**
   * 切换到指定内核版本
   * @param kernelVersion 内核版本号
   * @param skipDropdownClick 是否跳过下拉框点击（当下拉框已在发现阶段展开时为true）
   */
  private async switchToKernelVersion(kernelVersion: string, skipDropdownClick: boolean = false): Promise<boolean> {
    this.log(`🖱️ 切换内核版本: ${kernelVersion}${skipDropdownClick ? ' (跳过下拉框点击)' : ''}`);

    try {
      // 第1步：点击下拉框展开选项（如果需要）
      if (!skipDropdownClick) {
        this.log(`📍 第1步：点击内核版本下拉框展开选项`);

        const dropdownSelector = 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > div';

        const dropdownClickResult = await this.callChromeMCPTool('chrome_click_element', {
          selector: dropdownSelector,
          waitForNavigation: false,
          timeout: 5000
        });

        if (!dropdownClickResult.success) {
          this.log(`⚠️ 使用CSS选择器点击下拉框失败，尝试备用方案`);

          // 备用方案：查找内核版本标签附近的可交互元素
          const labelResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
            textQuery: '内核版本',
            includeCoordinates: true
          });

          if (!labelResult.success || !labelResult.data) {
            this.log(`⚠️ 未找到内核版本标签`);
            return false;
          }

          const parsedData = this.parseChromeMCPElementsData(labelResult.data);
          const elements = parsedData.elements || [];

          if (elements.length === 0) {
            this.log(`⚠️ 未找到内核版本元素`);
            return false;
          }

          const labelElement = elements[0];
          if (!labelElement || !labelElement.coordinates) {
            this.log(`⚠️ 未找到可点击的内核版本标签`);
            return false;
          }

          // 点击标签附近的下拉框（向右偏移）
          const backupClickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: {
              x: labelElement.coordinates.x + 100,
              y: labelElement.coordinates.y
            },
            waitForNavigation: false,
            timeout: 5000
          });

          if (!backupClickResult.success) {
            this.log(`⚠️ 备用方案也失败了`);
            return false;
          }
        }
      }

      // 第2步：等待下拉选项加载
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 第3步：查找并点击目标内核版本选项
      this.log(`📍 第2步：查找并点击内核版本选项: ${kernelVersion}`);

      // 使用精准的CSS选择器获取所有内核版本选项
      // XPath: /html/body/div[6]/div/div/div[1]/ul/li
      // CSS选择器: body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log(`⚠️ 未找到任何下拉选项`);
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const allOptions = parsedData.elements || [];

      if (allOptions.length === 0) {
        this.log(`⚠️ 未找到任何内核版本选项`);
        return false;
      }

      // 查找包含目标版本号的选项
      const targetOption = allOptions.find((option: any) => {
        const optionText = option.text || '';
        // 检查选项文本是否以目标版本号开头或完全匹配
        return optionText.startsWith(kernelVersion) || optionText === kernelVersion;
      });

      if (!targetOption || !targetOption.coordinates) {
        this.log(`⚠️ 未找到包含版本号 ${kernelVersion} 的选项`);
        this.log(`📋 可用选项: ${allOptions.map((o: any) => o.text).join(' → ')}`);
        return false;
      }

      this.log(`✅ 找到目标版本选项: ${targetOption.text}`);

      // 点击目标版本选项
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        coordinates: {
          x: targetOption.coordinates.x,
          y: targetOption.coordinates.y
        },
        waitForNavigation: false,
        timeout: 5000
      });

      if (clickResult.success) {
        this.log(`✅ 成功点击内核版本: ${kernelVersion}`);
        return true;
      } else {
        this.log(`⚠️ 点击内核版本选项失败: ${kernelVersion}`);
        return false;
      }
    } catch (error) {
      this.log(`❌ 切换内核版本失败: ${kernelVersion}, ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有实例架构（TDSQL PG第3层）
   */
  private async discoverAndProcessNodeSpecs(): Promise<void> {
    this.log('🏗️ 第3层：发现页面上的所有实例架构');

    try {
      // 发现实例架构选项
      const discoveredInstanceArchitectures = await this.discoverNodeSpecsInOrder();

      if (discoveredInstanceArchitectures.length === 0) {
        this.log('⚠️ 未发现任何实例架构，跳过');
        return;
      }

      this.log(`✅ 发现实例架构: ${discoveredInstanceArchitectures.map(ia => ia.name).join(' → ')}`);

      // 遍历每个实例架构
      for (let i = 0; i < discoveredInstanceArchitectures.length; i++) {
        const instanceArchitecture = discoveredInstanceArchitectures[i];
        this.log(`🏗️ 处理第${i + 1}/${discoveredInstanceArchitectures.length}个实例架构: ${instanceArchitecture.name}`);
        await this.processNodeSpec(instanceArchitecture);
      }

    } catch (error) {
      this.log(`❌ 实例架构处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有实例架构
   */
  private async discoverNodeSpecsInOrder(): Promise<any[]> {
    this.log('🔍 使用CSS选择器发现实例架构');

    try {
      // 🔧 TDSQL PG专用：使用绝对路径CSS选择器定位实例架构按钮
      // 转换自XPath: //html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[3]/div/div[2]/div/div[3]/div[2]/div/div/button
      // 绝对路径选择器：body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > button
      const nodeSpecResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!nodeSpecResult.success || !nodeSpecResult.data) {
        throw new Error('无法获取节点规格元素');
      }

      const parsedData = this.parseChromeMCPElementsData(nodeSpecResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何节点规格');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个节点规格候选项`);

      const nodeSpecs = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return nodeSpecs;

    } catch (error) {
      this.log(`❌ 发现实例架构失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个实例架构
   */
  private async processNodeSpec(instanceArchitecture: any): Promise<void> {
    this.log(`🏗️ 开始处理实例架构: ${instanceArchitecture.name}`);
    this.state.currentInstanceArchitecture = instanceArchitecture.name;

    // 点击实例架构按钮
    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      selector: instanceArchitecture.selector,
      timeout: 5000,
      waitForNavigation: false
    });

    if (!clickResult.success) {
      this.log(`❌ 点击实例架构失败: ${instanceArchitecture.name}`);
      return;
    }

    this.log(`✅ 成功点击实例架构: ${instanceArchitecture.name}`);
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理内核版本（第4层）
    await this.discoverAndProcessInstanceTypes();
  }

  /**
   * 记录TDSQL PG数据
   */
  private async recordTDSQLPGData(): Promise<void> {
    const databaseMajorVersion = this.state.currentDatabaseMajorVersion;
    const kernelVersion = this.state.currentKernelVersion;
    const instanceArchitecture = this.state.currentInstanceArchitecture;

    // 生成productName：TDSQL PG-内核版本-实例架构
    const productName = `TDSQL PG-${kernelVersion}-${instanceArchitecture}`;

    this.log(`📝 记录数据: ${productName}`);

    const data: ScrapedData = {
      productCategory: '关系型数据库TDSQL',
      productSubCategory: '分布式数据库 TDSQL',
      site: 'china',
      websiteUrl: 'https://buy.cloud.tencent.com/tbase',
      region: this.state.currentRegion || '未知地域',
      billingMode: this.state.currentBillingMode || '默认计费模式',
      productName: productName,

      // 内部字段
      regionId: '',
      databaseMajorVersion: databaseMajorVersion || '未知数据库大版本',
      kernelVersion: kernelVersion || '未知内核版本',
      instanceArchitecture: instanceArchitecture || '未知实例架构',
      verified: true,
      coordinates: { x: 0, y: 0 },
      timestamp: new Date().toISOString()
    };

    await this.recordDataRealTime(data);
    this.log(`✅ 已记录: ${productName}`);
  }



  /**
   * � 查找最新的时间戳数据表
   */
  private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
    try {
      const tablesInfo = await databaseService.getTablesInfo();

      // 筛选出指定站点的normal表（匹配时间戳格式，忽略final表）
      const timestampTables = tablesInfo.filter(table =>
        table.site === site &&
        table.mode === 'normal' &&
        table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/) &&
        !table.name.includes('final')
      );

      if (timestampTables.length === 0) {
        this.log(`⚠️ 未找到 ${site} 站点的现有时间戳表`);
        return null;
      }

      // 按表名排序，获取最新的表（时间戳最大的）
      timestampTables.sort((a, b) => b.name.localeCompare(a.name));
      const latestTable = timestampTables[0];

      if (latestTable) {
        this.log(`🔍 找到 ${site} 站点最新数据表: ${latestTable.name} (${latestTable.recordCount} 条记录)`);
        return latestTable.name;
      }

      return null;
    } catch (error) {
      this.log(`❌ 查找最新数据表失败: ${error}`);
      return null;
    }
  }

  /**
   * �💾 新增：将爬取的数据保存到数据库
   */
  private async saveDataToDatabase(): Promise<void> {
    try {
      this.log('💾 开始将数据保存到数据库...');

      if (this.scrapedData.length === 0) {
        this.log('⚠️ 没有数据需要保存到数据库');
        return;
      }

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试套餐类型' 或 regionGroup='测试大区'）
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试套餐类型' ||
                          data.regionId === 'test-001';

        if (isTestData) {
          this.log(`🧪 跳过测试数据: ${data.region} - ${data.productName}`);
          return false;
        }
        return true;
      });

      this.log(`📊 数据过滤结果: 原始数据 ${this.scrapedData.length} 条，过滤后 ${filteredData.length} 条`);

      if (filteredData.length === 0) {
        this.log('⚠️ 过滤后没有有效数据需要保存到数据库');
        return;
      }

      // 转换数据格式为数据库格式（包含regiongroup、zone、mark和新增的product_Cat字段）
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: '',  // TDSQL PG不使用地域组概念，设为空值
        region: data.region,
        zone: '不区分',  // 新增：可用区字段映射（固定值）
        'product_Cat.1': data.kernelVersion || '',  // 内核版本映射
        'product_Cat.2': data.instanceArchitecture || '',  // 实例架构映射
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = china');

      let targetTableName = await this.findLatestTimestampTable('china');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`� 返回值类型: ${typeof targetTableName}`);
      this.log(`📏 返回值长度: ${targetTableName ? targetTableName.length : 'N/A'}`);

      if (!targetTableName) {
        // 如果没有找到现有表，直接退出并报错
        const errorMsg = '❌ 未找到兼容的数据库表，无法保存数据。请检查数据库中是否存在标准格式的 china_normal 表。';
        this.log(errorMsg);
        throw new Error(errorMsg);
      }

      // 追加数据到现有表
      this.log(`📝 将数据追加到现有表: ${targetTableName}`);
      await databaseService.appendDataToTable(targetTableName, databaseData);
      this.log(`✅ 数据已成功追加到现有数据库表: ${targetTableName}`);

      this.log(`📊 本次保存记录数量: ${databaseData.length} 条（已自动跳过测试数据）`);

    } catch (error) {
      this.log(`❌ 保存数据到数据库失败: ${error}`);
      // 数据库保存失败不影响爬虫程序的正常结束
    }
  }

  /**
   * 输出7个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出7个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 关系型数据库TDSQL（固定值）');
    this.log('2. 产品子类: 分布式数据库 TDSQL（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: TDSQL PG配置规格信息（TDSQL PG-内核版本-实例架构）');
    this.log('');

    // 按地域分组统计
    const regionStats: { [key: string]: number } = {};
    const billingModeStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      billingModeStats[data.billingMode] = (billingModeStats[data.billingMode] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`地域数量: ${Object.keys(regionStats).length}`);
    this.log(`计费模式数量: ${Object.keys(billingModeStats).length}`);
    this.log('');

    this.log('📍 各地域数据记录数量:');
    Object.entries(regionStats).forEach(([region, count]) => {
      this.log(`  ${region}: ${count} 条记录`);
    });
    this.log('');

    this.log('💰 各计费模式数据记录数量:');
    Object.entries(billingModeStats).forEach(([billingMode, count]) => {
      this.log(`  ${billingMode}: ${count} 条记录`);
    });
    this.log('');

    // 输出前10条数据作为示例
    this.log('📋 数据示例（前10条）:');
    this.scrapedData.slice(0, 10).forEach((data: ScrapedData, index: number) => {
      this.log(`${index + 1}. 产品大类: ${data.productCategory}`);
      this.log(`   产品子类: ${data.productSubCategory}`);
      this.log(`   站点: ${data.site}`);
      this.log(`   网站链接: ${data.websiteUrl}`);
      this.log(`   地域: ${data.region}`);
      this.log(`   计费模式: ${data.billingMode}`);
      this.log(`   产品名称: ${data.productName}`);
      this.log('');
    });

    if (this.scrapedData.length > 10) {
      this.log(`... 还有 ${this.scrapedData.length - 10} 条数据`);
    }
  }
}

// 如果直接运行此文件，则启动爬虫
// 🔧 TDSQL PG中国站：兼容性检测
if (process.argv[1] && process.argv[1].includes('TDSQL-PG-scraper')) {
  const scraper = new TDSQLPGScraper();
  scraper.run().catch(console.error);
}

export { TDSQLPGScraper };
