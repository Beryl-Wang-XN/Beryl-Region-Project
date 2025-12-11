#!/usr/bin/env node

/**
 * MySQL国际站计费模式切换功能测试脚本
 * 
 * 目的：独立验证计费模式的发现和切换功能是否正确工作
 * 
 * 测试范围：
 * 1. 导航到MySQL购买页面
 * 2. 发现所有计费模式及其坐标
 * 3. 依次点击每个计费模式
 * 4. 验证每次切换是否成功
 * 5. 输出详细的测试日志
 */

import { execSync } from 'child_process';

interface BillingModeData {
  text: string;
  cleanText: string;
  coordinates: { x: number; y: number };
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class BillingModeSwitchTester {
  private testResults: { mode: string; success: boolean; message: string }[] = [];

  /**
   * 日志输出方法
   */
  private log(message: string): void {
    const timestamp = new Date().toISOString();
    console.log(`${timestamp} - ${message}`);
  }

  /**
   * Chrome MCP工具调用方法
   */
  private async callChromeMCPTool(toolName: string, params: any): Promise<ChromeMCPResult> {
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);

    try {
      const mcpMessage = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: toolName,
          arguments: params
        }
      };

      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';

      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });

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
          data: result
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
   * 解析Chrome MCP元素数据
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

      if (data && typeof data === 'object') {
        if (data.content && Array.isArray(data.content)) {
          for (const item of data.content) {
            if (item.type === 'text' && typeof item.text === 'string') {
              try {
                return JSON.parse(item.text);
              } catch (e) {
                continue;
              }
            }
          }
        }
      }

      return data;
    } catch (error) {
      this.log(`⚠️ 数据解析失败: ${error}`);
      return null;
    }
  }

  /**
   * 提取元素数组
   */
  private extractElements(parsedData: any): any[] {
    if (!parsedData) return [];
    if (Array.isArray(parsedData)) return parsedData;
    if (parsedData.elements && Array.isArray(parsedData.elements)) return parsedData.elements;

    // 处理嵌套的 data.content 结构
    if (parsedData.data && parsedData.data.content && Array.isArray(parsedData.data.content)) {
      for (const item of parsedData.data.content) {
        if (item.type === 'text' && typeof item.text === 'string') {
          try {
            const innerData = JSON.parse(item.text);
            if (innerData.elements && Array.isArray(innerData.elements)) {
              return innerData.elements;
            }
          } catch (e) {
            continue;
          }
        }
      }
    }

    return [];
  }

  /**
   * 过滤营销标签
   */
  private filterMarketingTags(text: string): string {
    let cleanText = text.trim();
    cleanText = cleanText.replace(/\s*\(新\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(惠\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(售罄\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(性价比\)\s*/g, '');
    cleanText = cleanText.replace(/性价比\s*$/g, '');
    cleanText = cleanText.replace(/\s*新\s*$/g, '');
    cleanText = cleanText.replace(/\s*惠\s*$/g, '');
    cleanText = cleanText.replace(/\s*售罄\s*$/g, '');
    return cleanText.trim();
  }

  /**
   * 导航到MySQL购买页面
   */
  private async navigateToPage(): Promise<boolean> {
    this.log('📍 导航到MySQL购买页面');

    const navigationResult = await this.callChromeMCPTool('chrome_navigate', {
      url: 'https://buy.tencentcloud.com/cdb',
      newWindow: false
    });

    if (!navigationResult.success) {
      this.log(`❌ 导航失败: ${navigationResult.error}`);
      return false;
    }

    this.log(`✅ 成功导航到MySQL购买页面`);

    // 等待页面加载
    this.log(`⏳ 等待页面加载...`);
    await new Promise(resolve => setTimeout(resolve, 20000));

    return true;
  }

  /**
   * 发现所有计费模式
   */
  private async discoverBillingModes(): Promise<BillingModeData[]> {
    this.log('🔍 发现所有计费模式');

    // 使用正确的XPath对应的CSS选择器
    // XPath: /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div[2]/div/form/div[1]/div/div/div[1]/div/div[2]/div[1]/div[2]/div[1]/div/div[1]/div/span
    const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div > span';

    let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: preciseSelector,
      includeCoordinates: true
    });

    // 如果精确选择器失败，尝试备选选择器
    if (!elementsResult.success || !elementsResult.data) {
      this.log('⚠️ 精确选择器未找到计费模式，尝试备选选择器...');
      elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'div.buy-option',
        includeCoordinates: true
      });
    }

    if (!elementsResult.success || !elementsResult.data) {
      this.log('❌ 未找到计费模式按钮');
      this.log(`📍 [调试] elementsResult.success: ${elementsResult.success}`);
      this.log(`📍 [调试] elementsResult.error: ${elementsResult.error}`);
      return [];
    }

    const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
    const elements = this.extractElements(parsedData);

    if (!elements || elements.length === 0) {
      this.log('❌ 未找到计费模式元素');
      return [];
    }

    const billingModes = elements.map((element: any) => ({
      text: element.text,
      cleanText: this.filterMarketingTags(element.text),
      coordinates: element.coordinates
    }));

    // 按坐标排序
    billingModes.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) {
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x;
    });

    this.log(`✅ 发现计费模式: ${billingModes.map(bm => bm.cleanText).join(' → ')}`);

    return billingModes;
  }

  /**
   * 点击计费模式
   */
  private async clickBillingMode(billingMode: BillingModeData): Promise<boolean> {
    this.log(`🖱️ 点击计费模式: ${billingMode.cleanText}`);
    this.log(`📍 坐标: (x: ${billingMode.coordinates.x}, y: ${billingMode.coordinates.y})`);

    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      coordinates: {
        x: billingMode.coordinates.x,
        y: billingMode.coordinates.y
      },
      waitForNavigation: false,
      timeout: 5000
    });

    if (!clickResult.success) {
      this.log(`❌ 点击失败: ${clickResult.error}`);
      return false;
    }

    this.log(`✅ 成功点击计费模式`);
    return true;
  }

  /**
   * 验证计费模式切换
   */
  private async verifyBillingModeSwitch(billingMode: BillingModeData): Promise<boolean> {
    this.log(`🔍 验证计费模式切换: ${billingMode.cleanText}`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 使用正确的XPath对应的CSS选择器
    // XPath: /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div[2]/div/form/div[1]/div/div/div[1]/div/div[2]/div[1]/div[2]/div[1]/div/div[1]/div/span
    const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div > span';

    let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: preciseSelector,
      includeCoordinates: false
    });

    // 如果精确选择器失败，尝试备选选择器
    if (!elementsResult.success || !elementsResult.data) {
      elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'div.buy-option',
        includeCoordinates: false
      });
    }

    if (!elementsResult.success || !elementsResult.data) {
      this.log(`⚠️ 无法验证计费模式状态`);
      return false;
    }

    const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
    const elements = this.extractElements(parsedData);

    this.log(`📍 [调试] 验证时发现${elements.length}个计费模式元素`);

    for (const element of elements) {
      const text = element.text || '';
      const cleanedText = this.filterMarketingTags(text);

      this.log(`📍 [调试] 检查元素: "${cleanedText}" (原始: "${text}")`);
      this.log(`📍 [调试] 元素类名: ${element.className || '(无)'}`);
      this.log(`📍 [调试] 元素类型: ${element.type || '(无)'}`);

      // 检查多种激活状态指示
      const isActive = element.className?.includes('active') ||
                      element.className?.includes('selected') ||
                      element.className?.includes('current') ||
                      element.type === 'selected';

      if (cleanedText === billingMode.cleanText) {
        this.log(`✅ 找到匹配的计费模式: ${billingMode.cleanText}`);
        if (isActive) {
          this.log(`✅ 验证成功：计费模式已切换到 ${billingMode.cleanText}`);
          return true;
        } else {
          this.log(`⚠️ 计费模式已找到但未激活`);
        }
      }
    }

    this.log(`⚠️ 验证失败：未找到激活的计费模式 ${billingMode.cleanText}`);
    return false;
  }

  /**
   * 运行测试
   */
  async run(): Promise<void> {
    try {
      this.log('🧪 开始测试MySQL计费模式切换功能');
      this.log('═'.repeat(60));

      // 第1步：导航到页面
      this.log('\n📋 第1步：导航到MySQL购买页面');
      const navigateSuccess = await this.navigateToPage();
      if (!navigateSuccess) {
        this.log('❌ 测试失败：无法导航到页面');
        return;
      }

      // 第2步：发现计费模式
      this.log('\n📋 第2步：发现所有计费模式');
      const billingModes = await this.discoverBillingModes();
      if (billingModes.length === 0) {
        this.log('❌ 测试失败：未发现任何计费模式');
        return;
      }

      // 第3步：测试每个计费模式的切换
      this.log('\n📋 第3步：测试每个计费模式的切换');
      for (let i = 0; i < billingModes.length; i++) {
        const billingMode = billingModes[i]!;
        this.log(`\n🔄 测试第${i + 1}/${billingModes.length}个计费模式: ${billingMode.cleanText}`);

        const clickSuccess = await this.clickBillingMode(billingMode);
        if (!clickSuccess) {
          this.testResults.push({
            mode: billingMode.cleanText,
            success: false,
            message: '点击失败'
          });
          continue;
        }

        const verifySuccess = await this.verifyBillingModeSwitch(billingMode);
        this.testResults.push({
          mode: billingMode.cleanText,
          success: verifySuccess,
          message: verifySuccess ? '切换成功' : '验证失败'
        });
      }

      // 输出测试结果
      this.log('\n' + '═'.repeat(60));
      this.log('📊 测试结果总结');
      this.log('═'.repeat(60));

      for (const result of this.testResults) {
        const icon = result.success ? '✅' : '❌';
        this.log(`${icon} ${result.mode}: ${result.message}`);
      }

      const passCount = this.testResults.filter(r => r.success).length;
      const totalCount = this.testResults.length;

      this.log('\n' + '═'.repeat(60));
      if (passCount === totalCount) {
        this.log(`🎉 测试通过：所有${totalCount}个计费模式切换功能正常`);
      } else {
        this.log(`⚠️ 测试部分失败：${passCount}/${totalCount}个计费模式切换成功`);
      }
      this.log('═'.repeat(60));

    } catch (error) {
      this.log(`❌ 测试执行失败: ${error}`);
    }
  }
}

// 运行测试
const tester = new BillingModeSwitchTester();
tester.run().catch(console.error);

