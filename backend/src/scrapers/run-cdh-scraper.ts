#!/usr/bin/env node

/**
 * CDH爬虫启动脚本
 * 用于测试新添加的禁用元素状态验证功能
 */

import { CDHCompleteScraper } from './CDH-scraper';

async function runCDHScraper(): Promise<void> {
  console.log('🚀 启动CDH爬虫...');
  console.log('📋 本次运行将测试修复后的三个问题：');
  console.log('   1. ✅ 问题2：可用区切换验证中的TypeError - 已修复');
  console.log('   2. 🔍 问题3：实例机型数据提取失败 - 已增强调试日志');
  console.log('   3. 🔍 问题1：禁用状态验证功能 - 已增强调试日志');
  console.log('🔍 重点关注：数据记录过程和禁用元素检测的详细日志');
  console.log('');

  const scraper = new CDHCompleteScraper();

  try {
    await scraper.run();
    console.log('✅ CDH爬虫运行完成');
  } catch (error) {
    console.error('❌ CDH爬虫运行失败:', error);
    if (error instanceof Error) {
      console.error('❌ 错误堆栈:', error.stack);
    }
    process.exit(1);
  }
}

// 运行爬虫
if (require.main === module) {
  runCDHScraper().catch(console.error);
}
