#!/usr/bin/env node

console.log('🧪 简单测试开始...');

try {
  console.log('📦 导入CDH爬虫模块...');
  const { CDHCompleteScraper } = require('./CDH-scraper');
  
  console.log('✅ 模块导入成功');
  console.log('🏗️ 创建爬虫实例...');
  
  const scraper = new CDHCompleteScraper();
  console.log('✅ 爬虫实例创建成功');
  
  console.log('🚀 启动爬虫...');
  scraper.run().then(() => {
    console.log('✅ 爬虫运行完成');
  }).catch((error: any) => {
    console.error('❌ 爬虫运行失败:', error);
  });
  
} catch (error) {
  console.error('❌ 测试失败:', error);
}
