#!/usr/bin/env node

/**
 * 数据传输服务 DBS 中国站数据爬取系统
 *
 * 基于VectorDB中国站爬虫修改，专门用于爬取中国站DBS（数据传输服务）产品数据
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 地域遍历逻辑 - 仅读取地域列表，不进行点击切换
 * 3. 产品信息爬取 - DBS相关配置和规格
 * 4. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 计费模式 → 数据库类型 → 地域（仅查看） → 备份方式
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 DBS：7个字段的结构化数据要求
  // 1. 产品大类：数据库SaaS（固定值）
  productCategory: string;
  // 2. 产品子类：数据传输服务（固定值）
  productSubCategory: string;
  // 3. 站点：中国站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 产品名称：DBS配置规格信息（备份计划实例-数据库类型-备份方式）
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  databaseType: string;
  backupMethod: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentDatabaseType: string;
  currentBackupMethod: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class DBSScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentDatabaseType: '',
    currentBackupMethod: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 🔧 优化：统一的错误处理工具方法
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
    const outputDir = path.join(__dirname, '../../output');

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    this.jsonFilePath = path.join(outputDir, `DBS-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `DBS-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云DBS中国站数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.cloud.tencent.com/dbs');
    this.log('📍 爬取要求：');
    this.log('   1. DBS产品配置页面');
    this.log('   2. 按页面显示顺序依次处理计费模式、数据库类型、地域和备份方式');
    this.log('   3. 获取DBS相关的产品规格信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('🔄 4层嵌套遍历结构：');
    this.log('   第1层：计费模式');
    this.log('   第2层：数据库类型');
    this.log('   第3层：地域（仅查看，不点击）');
    this.log('   第4层：备份方式');
    this.log('⚠️ 每个备份方式记录1条数据');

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
        databaseTypes: [...new Set(this.scrapedData.map(d => d.databaseType))],
        backupMethods: [...new Set(this.scrapedData.map(d => d.backupMethod))],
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
      const outputDir = path.join(__dirname, '../../output');
      if (!fs.existsSync(outputDir)) {
        return;
      }

      // 查找最近的爬取文件
      const files = fs.readdirSync(outputDir)
        .filter(file => file.startsWith('DBS-scrape-') && file.endsWith('.json'))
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
   * 🔧 统一营销标签清理函数（地域和数据库类型通用）
   */
  private cleanMarketingTags(
    input: string,
    type: 'region' | 'databaseType' = 'databaseType'
  ): string {
    if (!input) return input;

    let cleanName = input.trim();
    const originalName = cleanName;
    let hasChanges = false;

    // 1. 移除括号标注：如"北京(新)" → "北京" 或 "MySQL(荐)" → "MySQL"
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
      // 数据库类型：使用完整的营销标签列表
      const databaseSuffixes = ['新', '荐', '热', '惠', '优惠', '特惠', '推荐', '限时', '售罄'];
      databaseSuffixes.forEach(suffix => {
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
      const typeLabel = type === 'region' ? '地域名称' : '数据库类型';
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.databaseType} → ${data.region} → ${data.backupMethod}`);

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
          'databaseType',        // 数据库类型
          'backupMethod',        // 备份方式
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
        data.databaseType,        // 数据库类型
        data.backupMethod,        // 备份方式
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

      // 使用node直接调用MCP Server
      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';

      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });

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
    this.log('🎯 开始执行DBS数据爬取');
    this.log('📋 爬取内容：计费模式 → 数据库类型 → 地域（仅查看） → 备份方式');

    try {
      this.log('📍 步骤1: 开始导航到DBS购买页面');
      // 1. 一次性导航到DBS购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有计费模式');
      // 2. 发现并遍历所有计费模式（通过页面内交互）
      await this.discoverAndProcessBillingModes();
      this.log('✅ 步骤2完成: 计费模式处理完成');

      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ DBS数据爬取完成');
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
          this.log(`   ${index + 1}. ${data.billingMode}-${data.databaseType}-${data.region}-${data.backupMethod}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`DBS爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云DBS购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云DBS购买页面');

    // 🔧 修改：使用DBS中国站的URL
    const targetUrl = 'https://buy.cloud.tencent.com/dbs';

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

        // 确认在DBS购买页面
        if (parsedContent.url && parsedContent.url.includes('dbs')) {
          this.log('✅ 确认在DBS购买页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到DBS购买页面');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
  }

  /**
   * 验证坐标的有效性
   */
  private validateCoordinates(coordinates: {x: number, y: number}): boolean {
    if (!coordinates) return false;

    // 只检查坐标是否存在且为有效数字
    const isValidX = typeof coordinates.x === 'number' && !isNaN(coordinates.x);
    const isValidY = typeof coordinates.y === 'number' && !isNaN(coordinates.y);

    return isValidX && isValidY;
  }

  /**
   * 输出结构化数据
   */
  private outputStructuredData(): void {
    this.log('📊 输出结构化数据摘要');
    this.log('🔍 数据统计:');

    const uniqueBillingModes = [...new Set(this.scrapedData.map(d => d.billingMode))];
    const uniqueRegions = [...new Set(this.scrapedData.map(d => d.region))];
    const uniqueDatabaseTypes = [...new Set(this.scrapedData.map(d => d.databaseType))];
    const uniqueBackupMethods = [...new Set(this.scrapedData.map(d => d.backupMethod))];

    this.log(`   计费模式: ${uniqueBillingModes.length} 种 - ${uniqueBillingModes.join(', ')}`);
    this.log(`   地域: ${uniqueRegions.length} 个 - ${uniqueRegions.join(', ')}`);
    this.log(`   数据库类型: ${uniqueDatabaseTypes.length} 种 - ${uniqueDatabaseTypes.join(', ')}`);
    this.log(`   备份方式: ${uniqueBackupMethods.length} 种 - ${uniqueBackupMethods.join(', ')}`);
    this.log(`   总数据条数: ${this.scrapedData.length}`);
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
      this.log(`   数据库类型: ${data.databaseType}`);
      this.log(`   备份方式: ${data.backupMethod}`);
      this.log('');
    });

    if (this.scrapedData.length > 10) {
      this.log(`... 还有 ${this.scrapedData.length - 10} 条数据`);
    }
  }

  /**
   * 🔍 查找最新的时间戳数据表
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
   * 💾 将爬取的数据保存到数据库
   */
  private async saveDataToDatabase(): Promise<void> {
    try {
      this.log('💾 开始将数据保存到数据库...');

      if (this.scrapedData.length === 0) {
        this.log('⚠️ 没有数据需要保存到数据库');
        return;
      }

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试套餐类型' 或 regionId='test-001'）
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

      // 转换数据格式为数据库格式（包含所有必需字段）
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: '',  // DBS不使用地域组概念，设为空值
        region: data.region,
        zone: '不区分',  // 可用区字段映射（固定值）
        'product_Cat.1': data.databaseType || '',  // 数据库类型映射
        'product_Cat.2': data.backupMethod || '',  // 备份方式映射
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = china');

      let targetTableName = await this.findLatestTimestampTable('china');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`📏 返回值类型: ${typeof targetTableName}`);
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
   * 发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第1层：开始发现页面上的所有计费模式');

    try {
      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        throw new Error('未发现任何计费模式');
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.cleanText).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.cleanText && billingMode.cleanText.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.cleanText}`);
          await this.processBillingMode(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第1层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    return await this.executeWithThrowErrorHandling(
      async () => {
        // 🔧 CSS选择器（备选方案）
        const billingModeSelector = 'div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > form > div > div > div:nth-child(1) > div > div > div > div:nth-child(2) > div:nth-child(2) > div > button';

        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '计费',
          selector: billingModeSelector,
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取计费模式元素失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析计费模式元素数据失败');
        }

        const validBillingModeTexts = ['包年包月', '按量计费', '竞价实例', '预留实例'];
        const excludeTexts = ['收起', '展开', '折叠', '显示', '隐藏', '更多', '收回'];

        const allElements = parsedData.elements.map((element: any) => ({
          text: element.text,
          cleanText: this.extractCleanTextFromBillingMode(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }));

        this.log(`📊 原始匹配到 ${allElements.length} 个按钮`);

        const billingModes = allElements.filter((element: any) => {
          const cleanText = element.cleanText.trim();
          if (excludeTexts.includes(cleanText)) {
            return false;
          }
          const isValid = validBillingModeTexts.includes(cleanText);
          if (!isValid) {
            this.log(`⚠️ 过滤掉非计费模式按钮: "${cleanText}"`);
          }
          return isValid;
        });

        if (billingModes.length === 0) {
          throw new Error('未找到有效的计费模式按钮');
        }

        // 按照页面位置排序
        billingModes.sort((a: any, b: any) => {
          const yDiff = a.coordinates.y - b.coordinates.y;
          if (Math.abs(yDiff) > 10) {
            return yDiff;
          }
          return a.coordinates.x - b.coordinates.x;
        });

        this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个有效计费模式`);
        return billingModes;
      },
      '获取计费模式元素失败'
    );
  }

  /**
   * 处理单个计费模式
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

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

    // 处理数据库类型
    await this.discoverAndProcessDatabaseTypes();
  }

  /**
   * 发现并处理所有数据库类型（DBS第2层）
   */
  private async discoverAndProcessDatabaseTypes(): Promise<void> {
    this.log('🗄️ 第2层：发现页面上的所有数据库类型');

    try {
      const discoveredDatabaseTypes = await this.discoverDatabaseTypesInOrder();

      if (discoveredDatabaseTypes.length === 0) {
        this.log('⚠️ 未发现任何数据库类型，跳过');
        return;
      }

      this.log(`✅ 发现数据库类型: ${discoveredDatabaseTypes.map(dt => dt.name).join(' → ')}`);

      for (let i = 0; i < discoveredDatabaseTypes.length; i++) {
        const databaseType = discoveredDatabaseTypes[i];
        this.log(`🗄️ 处理第${i + 1}/${discoveredDatabaseTypes.length}个数据库类型: ${databaseType.name}`);
        await this.processDatabaseType(databaseType);
      }

    } catch (error) {
      this.log(`❌ 数据库类型处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有数据库类型
   */
  private async discoverDatabaseTypesInOrder(): Promise<any[]> {
    this.log('🔍 使用文本查询发现数据库类型');

    try {
      // 🔧 CSS选择器（备选方案）
      const databaseTypeSelector = 'div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > form > div > div > div:nth-child(2) > div > div:nth-child(2) > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(1) > button';

      const databaseTypeResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '数据库',
        selector: databaseTypeSelector,
        includeCoordinates: true
      });

      if (!databaseTypeResult.success || !databaseTypeResult.data) {
        throw new Error('无法获取数据库类型元素');
      }

      const parsedData = this.parseChromeMCPElementsData(databaseTypeResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何数据库类型');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个数据库类型候选项`);

      const databaseTypes = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0 && !el.text.includes('全部'))
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return databaseTypes;

    } catch (error) {
      this.log(`❌ 发现数据库类型失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个数据库类型
   */
  private async processDatabaseType(databaseType: any): Promise<void> {
    this.log(`🗄️ 开始处理数据库类型: ${databaseType.name}`);
    this.state.currentDatabaseType = databaseType.name;

    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      selector: databaseType.selector,
      timeout: 5000,
      waitForNavigation: false
    });

    if (!clickResult.success) {
      this.log(`❌ 点击数据库类型失败: ${databaseType.name}`);
      return;
    }

    this.log(`✅ 成功点击数据库类型: ${databaseType.name}`);
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理地域（仅查看，不点击）
    await this.discoverAndReadRegions();
  }

  /**
   * 发现并读取所有地域（DBS第3层 - 仅查看，不点击）
   */
  private async discoverAndReadRegions(): Promise<void> {
    this.log('🌍 第3层：发现页面上的所有地域（仅查看，不点击）');

    try {
      const discoveredRegions = await this.discoverRegionsInOrder();

      if (discoveredRegions.length === 0) {
        this.log('⚠️ 未发现任何地域，跳过');
        return;
      }

      this.log(`✅ 发现地域: ${discoveredRegions.map(r => r.name).join(' → ')}`);

      // 对每个地域，处理备份方式
      for (let i = 0; i < discoveredRegions.length; i++) {
        const region = discoveredRegions[i];
        this.log(`🌍 处理第${i + 1}/${discoveredRegions.length}个地域: ${region.name}`);
        this.state.currentRegion = region.name;

        // 处理备份方式
        await this.discoverAndProcessBackupMethods();
      }

    } catch (error) {
      this.log(`❌ 地域发现失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有地域（仅读取，不点击）
   */
  private async discoverRegionsInOrder(): Promise<any[]> {
    this.log('🔍 使用文本查询发现地域');

    try {
      // 🔧 CSS选择器（备选方案）- 地域仅读取，不点击
      const regionSelector = 'div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > form > div > div > div:nth-child(2) > div > div:nth-child(2) > div > div:nth-child(1) > div:nth-child(2) > div:nth-child(1) > div > div > button';

      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '地域',
        selector: regionSelector,
        includeCoordinates: true
      });

      if (!regionResult.success || !regionResult.data) {
        throw new Error('无法获取地域元素');
      }

      const parsedData = this.parseChromeMCPElementsData(regionResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何地域');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个地域候选项`);

      const regions = parsedData.elements
        .filter((el: any) => {
          if (!el.text || !el.coordinates) return false;
          const text = el.text.trim();
          const hasValidCoordinates = this.validateCoordinates(el.coordinates);
          const isNotGeneric = !text.includes('全部') && !text.includes('其他');
          return hasValidCoordinates && isNotGeneric && el.isInteractive && text.length > 0;
        })
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: this.cleanRegionName(el.text.trim()),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return regions;

    } catch (error) {
      this.log(`❌ 发现地域失败: ${error}`);
      return [];
    }
  }

  /**
   * 发现并处理所有备份方式（DBS第4层）
   */
  private async discoverAndProcessBackupMethods(): Promise<void> {
    this.log('💾 第4层：发现页面上的所有备份方式');

    try {
      const discoveredBackupMethods = await this.discoverBackupMethodsInOrder();

      if (discoveredBackupMethods.length === 0) {
        this.log('⚠️ 未发现任何备份方式，跳过');
        return;
      }

      this.log(`✅ 发现备份方式: ${discoveredBackupMethods.map(bm => bm.name).join(' → ')}`);

      for (let i = 0; i < discoveredBackupMethods.length; i++) {
        const backupMethod = discoveredBackupMethods[i];
        this.log(`💾 处理第${i + 1}/${discoveredBackupMethods.length}个备份方式: ${backupMethod.name}`);
        await this.processBackupMethod(backupMethod);
      }

    } catch (error) {
      this.log(`❌ 备份方式处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有备份方式
   */
  private async discoverBackupMethodsInOrder(): Promise<any[]> {
    this.log('🔍 使用文本查询发现备份方式');

    try {
      // 🔧 CSS选择器（备选方案）
      const backupMethodSelector = 'div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > form > div > div > div:nth-child(3) > div > div:nth-child(2) > div > div:nth-child(1) > div:nth-child(2) > div > button';

      const backupMethodResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '备份',
        selector: backupMethodSelector,
        includeCoordinates: true
      });

      if (!backupMethodResult.success || !backupMethodResult.data) {
        throw new Error('无法获取备份方式元素');
      }

      const parsedData = this.parseChromeMCPElementsData(backupMethodResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何备份方式');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个备份方式候选项`);

      const backupMethods = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0 && !el.text.includes('全部'))
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return backupMethods;

    } catch (error) {
      this.log(`❌ 发现备份方式失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个备份方式 - 记录数据
   */
  private async processBackupMethod(backupMethod: any): Promise<void> {
    this.log(`💾 开始处理备份方式: ${backupMethod.name}`);
    this.state.currentBackupMethod = backupMethod.name;

    // 构建产品名称：备份计划实例-数据库类型-备份方式
    const productName = `备份计划实例-${this.state.currentDatabaseType}-${backupMethod.name}`;

    // 构建数据记录
    const data: ScrapedData = {
      productCategory: '数据库SaaS',
      productSubCategory: '数据库备份',
      site: '中国站',
      websiteUrl: 'https://buy.cloud.tencent.com/dbs',
      region: this.state.currentRegion,
      billingMode: this.state.currentBillingMode,
      productName: productName,
      regionId: '',
      databaseType: this.state.currentDatabaseType,
      backupMethod: backupMethod.name,
      verified: true,
      coordinates: backupMethod.coordinates,
      timestamp: new Date().toISOString()
    };

    // 实时记录数据
    await this.recordDataRealTime(data);
    this.log(`✅ 成功处理备份方式: ${backupMethod.name}`);
  }
}

// 导出爬虫类和执行函数
export { DBSScraper };

// 主执行函数
async function scrapeDBS(): Promise<void> {
  const scraper = new DBSScraper();
  await scraper.run();
}

// 如果直接运行此文件
if (require.main === module) {
  scrapeDBS().catch(error => {
    console.error('❌ DBS爬虫执行失败:', error);
    process.exit(1);
  });
}
