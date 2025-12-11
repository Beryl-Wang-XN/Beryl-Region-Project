/**
 * 数据库初始化脚本
 * 用于创建数据目录和初始化数据库连接
 */

import * as fs from 'fs';
import * as path from 'path';
import { db } from './connection';
import { databaseService } from './service';

/**
 * 初始化数据库系统
 */
export async function initializeDatabase(): Promise<void> {
  console.log('🔧 开始初始化数据库系统...');

  try {
    // 1. 创建数据目录
    await createDataDirectory();

    // 2. 测试数据库连接
    await testDatabaseConnection();

    // 3. 执行健康检查
    await performHealthCheck();

    console.log('✅ 数据库系统初始化完成');
  } catch (error) {
    console.error('❌ 数据库系统初始化失败:', error);
    throw error;
  }
}

/**
 * 创建数据目录
 */
async function createDataDirectory(): Promise<void> {
  const dataDir = path.join(process.cwd(), 'data');
  
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
    console.log(`📁 数据目录已创建: ${dataDir}`);
  } else {
    console.log(`📁 数据目录已存在: ${dataDir}`);
  }
}

/**
 * 测试数据库连接
 */
async function testDatabaseConnection(): Promise<void> {
  console.log('🔗 测试数据库连接...');
  
  try {
    await db.connect();
    console.log('✅ 数据库连接成功');
  } catch (error) {
    console.error('❌ 数据库连接失败:', error);
    throw error;
  }
}

/**
 * 执行健康检查
 */
async function performHealthCheck(): Promise<void> {
  console.log('💚 执行数据库健康检查...');
  
  try {
    const healthStatus = await databaseService.healthCheck();
    
    if (healthStatus.status === 'healthy') {
      console.log('✅ 数据库健康检查通过');
      console.log(`📊 当前表数量: ${healthStatus.tablesCount}`);
      console.log(`📈 总记录数量: ${healthStatus.totalRecords}`);
    } else {
      console.warn('⚠️ 数据库健康检查异常:', healthStatus.error);
    }
  } catch (error) {
    console.error('❌ 数据库健康检查失败:', error);
    throw error;
  }
}

/**
 * 清理数据库连接
 */
export async function cleanupDatabase(): Promise<void> {
  console.log('🧹 清理数据库连接...');
  
  try {
    await db.close();
    console.log('✅ 数据库连接已关闭');
  } catch (error) {
    console.error('❌ 清理数据库连接失败:', error);
  }
}

// 如果直接运行此文件，则执行初始化
if (require.main === module) {
  initializeDatabase()
    .then(() => {
      console.log('🎉 数据库初始化完成');
      process.exit(0);
    })
    .catch((error) => {
      console.error('💥 数据库初始化失败:', error);
      process.exit(1);
    });
}
