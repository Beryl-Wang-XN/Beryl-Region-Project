#!/usr/bin/env node

/**
 * 测试CDH爬虫修复效果
 */

import { CDHCompleteScraper } from './CDH-scraper';

async function testFixes(): Promise<void> {
  console.log('🧪 开始测试CDH爬虫修复效果...\n');

  console.log('📋 修复内容总结：');
  console.log('   ✅ 问题2：修复可用区切换验证中的TypeError');
  console.log('   🔍 问题3：增强实例机型数据提取的调试日志');
  console.log('   🔍 问题1：增强禁用状态验证功能的调试日志');
  console.log('');

  const scraper = new CDHCompleteScraper();
  
  try {
    console.log('🚀 启动CDH爬虫...');
    await scraper.run();
    console.log('✅ CDH爬虫运行完成');
  } catch (error) {
    console.error('❌ CDH爬虫运行失败:', error);
    if (error instanceof Error) {
      console.error('❌ 错误详情:', error.message);
      console.error('❌ 错误堆栈:', error.stack);
    }
  }
}

// 运行测试
if (require.main === module) {
  testFixes().catch(console.error);
}
