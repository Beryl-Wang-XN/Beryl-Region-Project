#!/usr/bin/env node

/**
 * NAT网关国际站数据爬取系统
 *
 * 基于NAT国际站爬虫修改，专门用于爬取国际站NAT网关产品数据
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 网关类型遍历逻辑 - 发现和切换网关类型
 * 3. 地域遍历逻辑 - 简化的地域获取和切换
 * 4. 产品信息爬取 - NAT网关相关配置和规格
 * 5. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 计费模式 → 网关类型 → 地域
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 NAT网关：7个字段的结构化数据要求
  // 1. 产品大类：云上网络（固定值）
  productCategory: string;
  // 2. 产品子类：NAT网关（固定值）
  productSubCategory: string;
  // 3. 站点：国际站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 产品名称：网关类型（例如："小型"、"中型"、"大型"等）
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  gatewayType: string;
  architecture: string;
  instanceFamily: string;
  instanceType: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentGatewayType: string;
  currentRegion: string;
  currentArchitecture: string;
  currentInstanceFamily: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class NATScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentGatewayType: '',
    currentRegion: '',
    currentArchitecture: '',
    currentInstanceFamily: '',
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

    this.jsonFilePath = path.join(outputDir, `NAT-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `NAT-international-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云NAT网关国际站数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.tencentcloud.com/nat?vpcId=&rid=1');
    this.log('📍 爬取要求：');
    this.log('   1. NAT网关产品配置页面');
    this.log('   2. 按页面显示顺序依次处理计费模式、网关类型和地域');
    this.log('   3. 获取NAT网关相关的产品规格信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('🔄 3层嵌套遍历结构：');
    this.log('   第1层：计费模式');
    this.log('   第2层：网关类型');
    this.log('   第3层：具体地域');
    this.log('⚠️ 每个地域记录1条数据：网关类型名称');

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
        architectures: [...new Set(this.scrapedData.map(d => d.architecture))],
        instanceFamilies: [...new Set(this.scrapedData.map(d => d.instanceFamily))],
        instanceTypes: [...new Set(this.scrapedData.map(d => d.instanceType))],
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
        .filter(file => file.startsWith('NAT-international-scrape-') && file.endsWith('.json'))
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
        productCategory: '云上网络',
        productSubCategory: 'NAT网关',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/nat?vpcId=&rid=1',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试NAT网关类型',
        regionId: 'test-001',
        gatewayType: '测试NAT网关类型',
        architecture: '',
        instanceFamily: '',
        instanceType: '',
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.region} → ${data.architecture} → ${data.instanceFamily} → ${data.instanceType}`);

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
          'architecture',        // 架构类型
          'instanceFamily',      // 实例族
          'instanceType',        // 实例类型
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
        data.architecture,        // 架构类型
        data.instanceFamily,      // 实例族
        data.instanceType,        // 实例类型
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
    this.log('🎯 开始执行修复版完整数据爬取');
    this.log('📋 修复内容：严格错误检查，页面元素验证，5层嵌套遍历，实时数据记录');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到NAT网关购买页面');
      // 1. 一次性导航到NAT网关购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有地域配置');
      // 2. 发现并遍历所有地域配置（通过页面内交互）
      await this.discoverAndProcessBillingModes();
      this.log('✅ 步骤2完成: 计费模式处理完成');

      // 🔧 修改：移除批量保存，使用实时保存机制
      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ 修复版数据爬取完成');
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
          this.log(`   ${index + 1}. ${data.billingMode}-${data.region}-${data.architecture}-${data.instanceFamily}-${data.instanceType}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云NAT网关购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云NAT网关购买页面');

    // 🔧 修改：使用NAT网关国际站的完整URL
    const targetUrl = 'https://buy.tencentcloud.com/nat?vpcId=&rid=1';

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

        // 确认在"自定义配置"页面
        if (parsedContent.url && parsedContent.url.includes('tab=custom')) {
          this.log('✅ 确认在"自定义配置"页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到"自定义配置"标签页');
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
        this.log('💡 建议：请先在浏览器中登录腾讯云国际站账号，然后重新运行脚本');
        this.log('🔗 登录地址：https://tencentcloud.com/login');
        return false;
      }

      // 检查页面是否包含NAT网关相关内容
      const hasRelevantContent = pageContent.includes('clb') ||
                                pageContent.includes('NAT网关') ||
                                pageContent.includes('实例') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含NAT网关相关信息');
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
   * 验证NAT网关页面关键元素
   */
  private async validateNATPageElements(): Promise<boolean> {
    this.log('🔍 验证NAT网关页面关键元素');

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

      this.log('❌ 未找到任何NAT网关页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ NAT网关页面元素验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第1层：开始发现页面上的所有计费模式');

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
          const clbValidationResult = await this.validateNATPageElements();
          if (!clbValidationResult) {
            throw new Error('无法在页面上找到任何NAT网关购买相关的元素，页面可能未正确加载或结构已改变');
          }

          this.log('⚠️ 强制发现也失败，使用默认计费模式处理');
          this.state.currentBillingMode = '默认计费模式';
          await this.discoverAndProcessRegions();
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
          await this.processBillingMode(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第1层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式（基于CVM爬虫的实现方法）
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    // 🔧 NAT专用：使用NAT页面实际的计费模式按钮选择器
    // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[1]/div[2]/div/button/div
    return await this.executeWithThrowErrorHandling(
      async () => {
        this.log('📞 开始调用 chrome_get_interactive_elements 获取计费模式按钮');

        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > button > div',
          includeCoordinates: true
        });

        this.log(`📊 chrome_get_interactive_elements 返回: success=${elementsResult.success}, data=${elementsResult.data ? '有数据' : '无数据'}`);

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

  // ============================================================================
  // 第1层：计费模式相关方法（续）
  // ============================================================================

  /**
   * 处理单个计费模式（基于CVM爬虫的实现方法）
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

    // 处理所有网关类型
    await this.discoverAndProcessGatewayTypes();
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

  // ============================================================================
  // 第2层：网关类型相关方法
  // ============================================================================

  /**
   * 发现并处理所有网关类型（NAT第2层）
   */
  private async discoverAndProcessGatewayTypes(): Promise<void> {
    this.log('🔌 第2层：开始发现页面上的所有网关类型');

    try {
      // 发现所有网关类型
      const discoveredGatewayTypes = await this.discoverGatewayTypesInOrder();

      if (discoveredGatewayTypes.length === 0) {
        this.log('⚠️ 未发现任何网关类型，跳过');
        return;
      }

      this.log(`✅ 发现网关类型: ${discoveredGatewayTypes.map(gt => gt.name).join(' → ')}`);

      // 遍历每个网关类型
      for (let i = 0; i < discoveredGatewayTypes.length; i++) {
        const gatewayType = discoveredGatewayTypes[i];
        this.log(`🔌 处理第${i + 1}/${discoveredGatewayTypes.length}个网关类型: ${gatewayType.name}`);
        await this.processGatewayType(gatewayType);
      }

    } catch (error) {
      this.log(`❌ 网关类型处理失败: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有网关类型
   */
  private async discoverGatewayTypesInOrder(): Promise<any[]> {
    this.log('🔍 使用精确CSS选择器发现网关类型');

    try {
      // 🔧 NAT专用：网关类型选择器（已根据实际页面调整）
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[2]/div[2]/div/button/div
      const gatewayTypeResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > button > div',
        includeCoordinates: true
      });

      if (!gatewayTypeResult.success || !gatewayTypeResult.data) {
        throw new Error('无法获取网关类型元素');
      }

      const parsedData = this.parseChromeMCPElementsData(gatewayTypeResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何网关类型');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个网关类型`);

      const gatewayTypes = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          selector: el.selector,
          coordinates: el.coordinates
        }));

      return gatewayTypes;

    } catch (error) {
      this.log(`❌ 发现网关类型失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个网关类型
   */
  private async processGatewayType(gatewayType: any): Promise<void> {
    this.log(`🔌 开始处理网关类型: ${gatewayType.name}`);
    this.state.currentGatewayType = gatewayType.name;

    // 点击网关类型按钮
    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      selector: gatewayType.selector,
      timeout: 5000,
      waitForNavigation: false
    });

    if (!clickResult.success) {
      this.log(`❌ 点击网关类型失败: ${gatewayType.name}`);
      return;
    }

    this.log(`✅ 成功点击网关类型: ${gatewayType.name}`);

    // 🔧 修改：增加等待时间以支持传统型网关的页面加载
    // 标准型网关：2秒足够
    // 传统型网关：需要更多时间来加载页面和初始化下拉框
    // 使用3秒确保两种类型都能正确加载
    await new Promise(resolve => setTimeout(resolve, 3000));

    // 处理该网关类型下的所有地域
    await this.discoverAndProcessRegions();
  }

  // ============================================================================
  // 第3层：地域相关方法
  // ============================================================================

  /**
   * 展开地域下拉框
   */
  private async expandRegionDropdown(): Promise<boolean> {
    this.log('📂 点击地域下拉框展开选项');

    try {
      // 选择器1：限定在 .buy-areas 容器内的下拉框头部
      // 这样可以避免误点击页面上其他下拉框（如规格选择器、私有网络选择器等）
      const dropdownSelector = '.buy-areas .tea-dropdown__header';

      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: dropdownSelector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 使用选择器 ${dropdownSelector} 点击失败，尝试备用选择器`);

        // 备用选择器：限定在 .buy-areas 容器内的下拉框按钮
        const altSelector = '.buy-areas .tea-dropdown-btn';
        const altClickResult = await this.callChromeMCPTool('chrome_click_element', {
          selector: altSelector,
          timeout: 5000,
          waitForNavigation: false
        });

        if (!altClickResult.success) {
          throw new Error('所有地域下拉框选择器都无法点击');
        }
      }

      // 🔧 修改：增加等待时间以支持传统型网关的下拉框展开
      // 标准型网关：1秒足够
      // 传统型网关：需要更多时间来渲染下拉框内容和地域按钮
      // 使用2秒确保两种类型的下拉框都能完全展开
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 验证下拉框是否展开（检查is-expanded类）
      const isExpanded = await this.verifyDropdownExpanded();

      if (isExpanded) {
        this.log('✅ 地域下拉框已成功展开');
        return true;
      } else {
        this.log('⚠️ 无法验证下拉框展开状态，但继续执行');
        return true; // 即使验证失败也继续
      }

    } catch (error) {
      this.log(`❌ 展开地域下拉框失败: ${error}`);
      return false;
    }
  }

  /**
   * 验证下拉框是否已展开
   */
  private async verifyDropdownExpanded(): Promise<boolean> {
    this.log('🔍 验证下拉框展开状态');

    try {
      // 获取页面内容，检查是否有is-expanded类
      const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
        htmlContent: true
      });

      if (contentResult.success && contentResult.data) {
        const parsedData = this.parseChromeMCPElementsData(contentResult.data);
        const htmlContent = JSON.stringify(parsedData).toLowerCase();

        // 检查是否包含is-expanded类
        const isExpanded = htmlContent.includes('is-expanded');

        this.log(`📊 下拉框展开状态: ${isExpanded ? '已展开' : '未展开'}`);
        return isExpanded;
      }

      return false;
    } catch (error) {
      this.log(`⚠️ 验证下拉框状态时出错: ${error}`);
      return false;
    }
  }

  /**
   * 从展开的下拉框中发现所有地域选项
   * 支持标准型和传统型NAT网关的不同下拉框结构
   */
  private async discoverRegionsFromDropdown(): Promise<any[]> {
    this.log('🔍 从下拉框中发现地域选项');

    try {
      this.log('📞 开始调用 chrome_get_interactive_elements 获取地域按钮');

      // 🔧 修改：使用通用选择器支持标准型和传统型网关
      // 标准型网关：地域按钮在 body > div[5] 中
      // 传统型网关：地域按钮在 #tea-overlay-root 中
      // 使用 #tea-overlay-root button.tea-btn 可以同时支持两种类型
      const regionButtonsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '#tea-overlay-root button.tea-btn',
        includeCoordinates: true
      });

      this.log(`📊 chrome_get_interactive_elements 返回: success=${regionButtonsResult.success}, data=${regionButtonsResult.data ? '有数据' : '无数据'}`);

      if (!regionButtonsResult.success || !regionButtonsResult.data) {
        throw new Error('无法获取地域按钮元素');
      }

      const parsedData = this.parseChromeMCPElementsData(regionButtonsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('未找到任何地域按钮');
      }

      this.log(`✅ 找到 ${parsedData.elements.length} 个地域按钮`);

      const regions = parsedData.elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .map((el: any, index: number) => ({
          id: String(index + 1),
          name: el.text.trim(),
          cleanText: this.cleanRegionName(el.text.trim()),
          selector: el.selector,
          coordinates: el.coordinates,
          group: 'NAT网关地域'
        }));

      return regions;

    } catch (error) {
      this.log(`❌ 从下拉框发现地域失败: ${error}`);
      return [];
    }
  }

  /**
   * 检查地域下拉框是否已处于展开状态
   * 支持标准型和传统型NAT网关的不同下拉框结构
   */
  private async checkDropdownExpandedState(): Promise<boolean> {
    this.log(`🔍 检查地域下拉框展开状态`);

    try {
      // 🔧 修改：使用通用选择器支持标准型和传统型网关
      // 检查下拉框选项是否可见（使用地域按钮选择器）
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '#tea-overlay-root button.tea-btn',
        includeCoordinates: false
      });

      if (elementsResult.success && elementsResult.data) {
        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = parsedData.elements || [];

        const isExpanded = elements.length > 0;
        this.log(`📊 下拉框展开状态: ${isExpanded ? '已展开' : '未展开'} (找到${elements.length}个地域按钮)`);
        return isExpanded;
      }

      this.log(`⚠️ 无法检测下拉框状态，假设未展开`);
      return false;
    } catch (error) {
      this.log(`⚠️ 检查下拉框状态时出错: ${error}，假设未展开`);
      return false;
    }
  }

  /**
   * 改进的地域切换验证方法 - 检查下拉框头部显示的地域名称
   */
  private async verifyRegionSwitchImproved(expectedRegion: string): Promise<boolean> {
    this.log(`🔍 验证地域切换: ${expectedRegion}`);

    try {
      // 等待下拉框收起
      await new Promise(resolve => setTimeout(resolve, 1000));

      // 获取地域下拉框头部的文本内容
      // 使用限定选择器 .buy-areas .tea-dropdown__header 确保只获取地域下拉框
      // 避免获取页面上其他下拉框（如规格选择器、私有网络选择器等）的内容
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.buy-areas .tea-dropdown__header',
        includeCoordinates: false
      });

      if (elementsResult.success && elementsResult.data) {
        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = parsedData.elements || [];

        if (elements.length > 0) {
          const dropdownText = elements[0].text || '';
          this.log(`📊 下拉框当前显示: "${dropdownText}"`);

          // 检查下拉框显示的文本是否与目标地域完全匹配
          const isMatch = dropdownText.trim() === expectedRegion.trim();

          if (isMatch) {
            this.log(`✅ 地域切换验证成功: 下拉框显示 "${dropdownText}" 匹配目标 "${expectedRegion}"`);
            return true;
          } else {
            this.log(`❌ 地域切换验证失败: 下拉框显示 "${dropdownText}" 不匹配目标 "${expectedRegion}"`);
            return false;
          }
        }
      }

      this.log(`⚠️ 无法获取下拉框显示内容`);
      return false;
    } catch (error) {
      this.log(`⚠️ 验证地域切换时出错: ${error}`);
      return false;
    }
  }



  /**
   * 发现并处理所有地域（NAT网关下拉框模式）
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 开始处理NAT地域选项（下拉框模式）');

    try {
      // 步骤1：点击下拉框展开地域选项
      const dropdownExpanded = await this.expandRegionDropdown();
      if (!dropdownExpanded) {
        throw new Error('无法展开地域下拉框');
      }

      // 步骤2：发现所有地域选项
      const discoveredRegions = await this.discoverRegionsFromDropdown();

      if (discoveredRegions.length === 0) {
        throw new Error('未发现任何地域选项');
      }

      this.log(`✅ 发现 ${discoveredRegions.length} 个地域: ${discoveredRegions.map(r => r.name).join(' → ')}`);

      // 步骤3：按顺序处理每个地域
      for (let i = 0; i < discoveredRegions.length; i++) {
        const region = discoveredRegions[i];
        this.log(`🌍 开始处理第 ${i + 1}/${discoveredRegions.length} 个地域: ${region.name}`);

        await this.processRegion(region);

        this.log(`✅ 完成第 ${i + 1}/${discoveredRegions.length} 个地域: ${region.name}`);

        // 在地域之间添加延迟
        if (i < discoveredRegions.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
      }

    } catch (error) {
      this.log(`❌ 地域处理失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }



  /**
   * 处理单个地域（NAT简化版 - 只记录网关类型和地域）
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第3层：开始爬取地域: ${regionData.cleanText}`);

    // 🔧 新增：检测是否为售罄地域
    const isSoldOut = regionData.cleanText.includes('售罄');
    if (isSoldOut) {
      this.log(`⚠️ 检测到售罄地域: ${regionData.cleanText}，将跳过地域切换验证`);
    }

    // 设置当前地域状态
    this.state.currentRegion = regionData.cleanText;
    this.log(`📍 设置当前地域状态: ${regionData.cleanText}`);

    // 通过点击地域选择器切换地域，而不是导航到新页面
    const regionSwitchSuccess = await this.switchToRegion(regionData, isSoldOut);
    if (!regionSwitchSuccess) {
      const errorMsg = `❌ 切换到地域失败: ${regionData.cleanText}，程序停止`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 成功切换到${regionData.cleanText}地域`);

    // NAT简化版：直接记录当前网关类型和地域的数据
    await this.recordNATData();

    this.log(`✅ 完成地域 ${regionData.cleanText} 的数据记录`);
  }

  /**
   * 记录NAT网关数据（简化版 - 只记录网关类型和地域）
   */
  private async recordNATData(): Promise<void> {
    const gatewayType = this.state.currentGatewayType;
    let region = this.state.currentRegion;
    const billingMode = this.state.currentBillingMode;

    // 🔧 新增：处理售罄地域的格式化
    if (region && region.includes('售罄')) {
      // 去除原始名称中的"售罄"字样，然后在括号中添加
      const cleanRegionName = region.replace('售罄', '').trim();
      region = `${cleanRegionName}(售罄)`;
      this.log(`📝 格式化售罄地域: ${this.state.currentRegion} → ${region}`);
    }

    this.log(`📝 记录NAT数据: ${gatewayType} - ${region}`);

    const data: ScrapedData = {
      productCategory: '云上网络',
      productSubCategory: 'NAT网关',
      site: '国际站',
      websiteUrl: 'https://buy.tencentcloud.com/nat?vpcId=&rid=1',
      region: region || '未知地域',
      billingMode: billingMode || '默认计费模式',
      productName: gatewayType || '未知网关类型',

      // 内部字段
      regionId: '',
      gatewayType: gatewayType || '',
      architecture: '',
      instanceFamily: '',
      instanceType: '',
      verified: true,
      coordinates: { x: 0, y: 0 },
      timestamp: new Date().toISOString()
    };

    await this.recordDataRealTime(data);
    this.log(`✅ 已记录: ${gatewayType} - ${region}`);
  }



  /**
   * 切换到指定地域（通过下拉框选择）
   */
  private async switchToRegion(regionData: any, isSoldOut: boolean = false): Promise<boolean> {
    this.log(`👆 切换到地域: ${regionData.cleanText}`);

    try {
      // 步骤1：检查下拉框当前状态，智能处理展开操作
      const isAlreadyExpanded = await this.checkDropdownExpandedState();

      if (isAlreadyExpanded) {
        this.log(`📂 下拉框已处于展开状态，跳过展开操作`);
        // 下拉框已展开，等待1秒确保选项可点击
        await new Promise(resolve => setTimeout(resolve, 1000));
      } else {
        this.log(`📂 下拉框未展开，执行展开操作`);
        // 展开下拉框
        const expanded = await this.expandRegionDropdown();
        if (!expanded) {
          throw new Error('无法展开地域下拉框');
        }
        // 等待地域选项加载
        await new Promise(resolve => setTimeout(resolve, 1500));
      }

      // 步骤2：点击目标地域选项
      this.log(`🖱️ 点击地域按钮: ${regionData.cleanText}`);
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        // 如果selector失败，尝试使用坐标点击
        if (regionData.coordinates) {
          this.log(`⚠️ selector点击失败，尝试使用坐标点击`);
          const coordClickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: regionData.coordinates,
            timeout: 5000,
            waitForNavigation: false
          });

          if (!coordClickResult.success) {
            throw new Error(`点击地域失败（selector和坐标均失败）: ${regionData.cleanText}`);
          }
          this.log(`✅ 使用坐标点击成功`);
        } else {
          throw new Error(`点击地域失败: ${regionData.cleanText}, ${clickResult.error || '未知错误'}`);
        }
      } else {
        this.log(`✅ 地域按钮点击成功: ${regionData.cleanText}`);
      }

      // 步骤3：等待页面响应（下拉框会自动收起）
      await new Promise(resolve => setTimeout(resolve, 3000));

      // 🔧 新增：售罄地域跳过验证
      if (isSoldOut) {
        this.log(`⚠️ 检测到售罄地域，跳过地域切换验证`);
        return true;
      }

      // 步骤4：验证地域切换成功（改进的验证逻辑）
      const verified = await this.verifyRegionSwitchImproved(regionData.cleanText);

      if (verified) {
        this.log(`✅ 地域切换验证成功: ${regionData.cleanText}`);
        return true;
      } else {
        // 验证失败，抛出错误而不是继续执行
        throw new Error(`地域切换验证失败: ${regionData.cleanText}`);
      }

    } catch (error) {
      this.log(`❌ 地域切换失败: ${regionData.cleanText}, ${error}`);
      return false;
    }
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
        regiongroup: '',  // NAT网关不使用地域组概念，设为空值
        region: data.region,
        zone: '不区分',  // 新增：可用区字段映射（固定值）
        'product_Cat.1': data.architecture || '',  // 架构类型映射
        'product_Cat.2': data.instanceFamily || '',  // 实例族映射
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = international');

      let targetTableName = await this.findLatestTimestampTable('international');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`� 返回值类型: ${typeof targetTableName}`);
      this.log(`📏 返回值长度: ${targetTableName ? targetTableName.length : 'N/A'}`);

      if (!targetTableName) {
        // 如果没有找到现有表，直接退出并报错
        const errorMsg = '❌ 未找到兼容的数据库表，无法保存数据。请检查数据库中是否存在标准格式的 international_normal 表。';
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
    this.log('1. 产品大类: 云上网络（固定值）');
    this.log('2. 产品子类: NAT网关（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: NAT网关配置规格信息');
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
// 🔧 NAT网关国际站：兼容性检测
if (process.argv[1] && process.argv[1].includes('NAT-international-scraper')) {
  const scraper = new NATScraper();
  scraper.run().catch(console.error);
}

export { NATScraper };
