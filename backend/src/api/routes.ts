/**
 * RESTful API路由
 * 提供数据库操作的HTTP接口
 */

import express from 'express';
import { databaseService } from '../database/service';
import { db } from '../database/connection';

const router = express.Router();

// 中间件：错误处理
const asyncHandler = (fn: Function) => (req: express.Request, res: express.Response, next: express.NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// 中间件：请求日志
router.use((req, res, next) => {
  console.log(`📡 API请求: ${req.method} ${req.path}`, req.query, req.body);
  next();
});

/**
 * POST /api/auth
 * 管理员身份验证
 */
router.post('/auth', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { rtx, password } = req.body;

  if (!rtx || !password) {
    return res.status(400).json({
      success: false,
      message: '缺少必要参数: rtx, password'
    });
  }

  try {
    // 验证管理员身份
    const isValid = rtx === 'berylxnwang' && password === '0306';

    if (isValid) {
      res.json({
        success: true,
        message: '身份验证成功'
      });
    } else {
      res.status(401).json({
        success: false,
        message: '身份认证错误'
      });
    }
  } catch (error) {
    console.error('❌ 身份验证失败:', error);
    res.status(500).json({
      success: false,
      message: '身份验证失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * POST /api/refresh
 * 触发数据刷新，创建新的数据表并启动爬虫总控制程序
 */
router.post('/refresh', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { timestamp } = req.body;
  const refreshTime = timestamp ? new Date(timestamp) : new Date();

  try {
    console.log('🔄 开始数据刷新操作...');

    // 创建新的数据表
    const tableNames = await databaseService.createRefreshTables(refreshTime);

    // TODO: 启动爬虫总控制程序
    // 这里预留接口，后续实现爬虫总控制程序时调用
    console.log('🚀 爬虫总控制程序启动（待实现）');

    res.json({
      success: true,
      message: '数据刷新启动成功',
      data: {
        tableNames,
        timestamp: refreshTime.toISOString()
      }
    });
  } catch (error) {
    console.error('❌ 数据刷新失败:', error);
    res.status(500).json({
      success: false,
      message: '数据刷新失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * GET /api/tables
 * 获取所有数据表列表
 */
router.get('/tables', asyncHandler(async (req: express.Request, res: express.Response) => {
  try {
    const tablesInfo = await databaseService.getTablesInfo();
    
    res.json({
      success: true,
      message: '获取表列表成功',
      data: {
        tables: tablesInfo,
        count: tablesInfo.length
      }
    });
  } catch (error) {
    console.error('❌ 获取表列表失败:', error);
    res.status(500).json({
      success: false,
      message: '获取表列表失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * GET /api/data/:tableName
 * 获取指定表的数据
 */
router.get('/data/:tableName', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { tableName } = req.params;
  const { limit, offset, page, pageSize } = req.query;

  try {
    let queryLimit: number | undefined;
    let queryOffset: number | undefined;

    // 支持两种分页方式
    if (page && pageSize) {
      const pageNum = parseInt(page as string) || 1;
      const size = parseInt(pageSize as string) || 50;
      queryLimit = size;
      queryOffset = (pageNum - 1) * size;
    } else if (limit) {
      queryLimit = parseInt(limit as string);
      queryOffset = offset ? parseInt(offset as string) : undefined;
    }

    const data = await databaseService.getTableData(tableName, queryLimit, queryOffset);
    
    res.json({
      success: true,
      message: '获取数据成功',
      data: {
        tableName,
        records: data,
        count: data.length,
        pagination: {
          limit: queryLimit,
          offset: queryOffset,
          page: page ? parseInt(page as string) : undefined,
          pageSize: pageSize ? parseInt(pageSize as string) : undefined
        }
      }
    });
  } catch (error) {
    console.error(`❌ 获取表数据失败: ${tableName}`, error);
    res.status(500).json({
      success: false,
      message: '获取数据失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * DELETE /api/tables/:tableName
 * 删除指定数据表
 */
router.delete('/tables/:tableName', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { tableName } = req.params;

  try {
    await databaseService.deleteTable(tableName);
    
    res.json({
      success: true,
      message: '删除表成功',
      data: {
        tableName
      }
    });
  } catch (error) {
    console.error(`❌ 删除表失败: ${tableName}`, error);
    res.status(500).json({
      success: false,
      message: '删除表失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * POST /api/import
 * 从CSV文件导入数据
 */
router.post('/import', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { csvFilePath, tableName } = req.body;

  if (!csvFilePath || !tableName) {
    return res.status(400).json({
      success: false,
      message: '缺少必要参数: csvFilePath, tableName'
    });
  }

  try {
    const recordCount = await databaseService.importFromCSV(csvFilePath, tableName);
    
    res.json({
      success: true,
      message: 'CSV数据导入成功',
      data: {
        tableName,
        recordCount
      }
    });
  } catch (error) {
    console.error('❌ CSV数据导入失败:', error);
    res.status(500).json({
      success: false,
      message: 'CSV数据导入失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * POST /api/cleanup
 * 清理旧表
 */
router.post('/cleanup', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { keepCount = 10 } = req.body;

  try {
    const deletedTables = await databaseService.cleanupOldTables(keepCount);
    
    res.json({
      success: true,
      message: '表清理完成',
      data: {
        deletedTables,
        deletedCount: deletedTables.length
      }
    });
  } catch (error) {
    console.error('❌ 表清理失败:', error);
    res.status(500).json({
      success: false,
      message: '表清理失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * GET /api/regional-products
 * 获取地域产品矩阵数据（支持筛选和分页）
 */
router.get('/regional-products', asyncHandler(async (req: express.Request, res: express.Response) => {
  const {
    sites,
    regions,
    billingModes,
    searchText,
    selectedCategories,
    page = 1,
    pageSize = 100
  } = req.query;

  try {
    // 获取最新的矩阵数据表
    const tablesInfo = await databaseService.getTablesInfo();
    const latestMatrixTables = {
      china_final: tablesInfo.find(t =>
        t.site === 'china' &&
        t.name.includes('_final_') &&
        t.name.match(/_final_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
      ),
      international_final: tablesInfo.find(t =>
        t.site === 'international' &&
        t.name.includes('_final_') &&
        t.name.match(/_final_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
      )
    };

    if (!latestMatrixTables.china_final || !latestMatrixTables.international_final) {
      return res.status(404).json({
        success: false,
        message: '未找到可用的矩阵数据表'
      });
    }

    // 查询矩阵数据
    const chinaMatrixData = await databaseService.getTableData(latestMatrixTables.china_final.name);
    const internationalMatrixData = await databaseService.getTableData(latestMatrixTables.international_final.name);

    let allMatrixData = [...chinaMatrixData, ...internationalMatrixData];

    // 定义所有地域
    const ALL_REGIONS = [
      '上海', '南京', '北京', '广州', '成都', '重庆', '中国香港',
      '首尔', '东京', '新加坡', '曼谷', '雅加达', '硅谷', '法兰克福', '弗吉尼亚', '圣保罗'
    ];

    // 应用筛选条件
    if (sites && Array.isArray(sites) && sites.length > 0) {
      const siteMap: Record<string, string> = {
        '中国站': '中国站',
        '国际站': '国际站'
      };
      const filteredSites = sites.map(s => siteMap[s as string]).filter(Boolean);
      allMatrixData = allMatrixData.filter(item => filteredSites.includes(item.site));
    }

    if (regions && Array.isArray(regions) && regions.length > 0 && !regions.includes('不限')) {
      // 对于矩阵数据，需要检查产品在指定地域是否可用
      allMatrixData = allMatrixData.filter(item => {
        return regions.some(region => item[region as keyof typeof item] === 1 || item[region as keyof typeof item] === true);
      });
    }

    if (billingModes && Array.isArray(billingModes) && billingModes.length > 0 && !billingModes.includes('不限')) {
      allMatrixData = allMatrixData.filter(item => billingModes.includes(item.billingMode));
    }

    if (searchText) {
      const searchLower = (searchText as string).toLowerCase();
      allMatrixData = allMatrixData.filter(item =>
        item.productCategory.toLowerCase().includes(searchLower) ||
        item.productSubCategory.toLowerCase().includes(searchLower) ||
        item.productName.toLowerCase().includes(searchLower)
      );
    }

    if (selectedCategories && Array.isArray(selectedCategories) && selectedCategories.length > 0) {
      allMatrixData = allMatrixData.filter(item =>
        selectedCategories.includes(item.productCategory) ||
        selectedCategories.includes(item.productSubCategory)
      );
    }

    // 转换矩阵数据为前端需要的格式
    const transformedData = allMatrixData.map(item => {
      const availableRegions = ALL_REGIONS.filter(region =>
        item[region as keyof typeof item] === 1 || item[region as keyof typeof item] === true
      );

      return {
        id: `${item.productCategory}|${item.productSubCategory}|${item.site}|${item.billingMode}|${item.productName}`,
        productCategory: item.productCategory,
        productSubCategory: item.productSubCategory,
        site: item.site,
        billingMode: item.billingMode,
        productName: item.productName,
        regions: availableRegions,
        regionAvailability: ALL_REGIONS.reduce((acc, region) => {
          acc[region] = item[region as keyof typeof item] === 1 || item[region as keyof typeof item] === true;
          return acc;
        }, {} as Record<string, boolean>)
      };
    });

    // 获取所有可用选项
    const availableRegions = ALL_REGIONS;
    const availableSites = ['中国站', '国际站'];
    const availableBillingModes = [...new Set(allMatrixData.map(item => item.billingMode))].sort();
    const availableCategories = [...new Set(allMatrixData.map(item => item.productCategory))].sort();
    const availableSubCategories = [...new Set(allMatrixData.map(item => item.productSubCategory))].sort();

    // 分页
    const pageNum = parseInt(page as string) || 1;
    const size = parseInt(pageSize as string) || 100;
    const startIndex = (pageNum - 1) * size;
    const endIndex = startIndex + size;
    const paginatedData = transformedData.slice(startIndex, endIndex);

    res.json({
      success: true,
      message: '获取地域产品矩阵数据成功',
      data: {
        products: paginatedData,
        totalCount: transformedData.length,
        currentPage: pageNum,
        pageSize: size,
        totalPages: Math.ceil(transformedData.length / size),
        availableRegions,
        availableSites,
        availableBillingModes,
        availableCategories,
        availableSubCategories
      }
    });
  } catch (error) {
    console.error('❌ 获取地域产品数据失败:', error);
    res.status(500).json({
      success: false,
      message: '获取地域产品数据失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * POST /api/create-matrix-tables
 * 创建地域产品可用性矩阵数据表（使用最新时间戳表）
 */
router.post('/create-matrix-tables', asyncHandler(async (req: express.Request, res: express.Response) => {
  try {
    console.log('🔄 开始处理矩阵数据表...');
    console.log('📋 策略: 自动查找最新时间戳表并累加数据');

    // 动态导入脚本模块
    const { createMatrixTables } = await import('../scripts/create-matrix-tables');

    // 执行矩阵表处理
    const result = await createMatrixTables();

    res.json({
      success: true,
      message: '矩阵数据表处理成功',
      data: {
        chinaTable: result.chinaTable,
        internationalTable: result.internationalTable,
        strategy: 'latest_timestamp_table',
        timestamp: new Date().toISOString()
      }
    });
  } catch (error) {
    console.error('❌ 矩阵数据表处理失败:', error);
    res.status(500).json({
      success: false,
      message: '矩阵数据表处理失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * DELETE /api/tables/:tableName
 * 删除指定的数据表
 */
router.delete('/tables/:tableName', asyncHandler(async (req: express.Request, res: express.Response) => {
  const { tableName } = req.params;

  if (!tableName) {
    return res.status(400).json({
      success: false,
      message: '缺少表名参数'
    });
  }

  try {
    console.log(`🗑️ 开始删除表: ${tableName}`);

    // 执行删除表操作
    await databaseService.deleteTable(tableName);

    res.json({
      success: true,
      message: `表 ${tableName} 删除成功`,
      data: { tableName }
    });
  } catch (error) {
    console.error(`❌ 删除表失败: ${tableName}`, error);
    res.status(500).json({
      success: false,
      message: `删除表失败: ${tableName}`,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

/**
 * GET /api/health
 * 数据库健康检查
 */
router.get('/health', asyncHandler(async (req: express.Request, res: express.Response) => {
  try {
    const healthStatus = await databaseService.healthCheck();

    res.json({
      success: healthStatus.status === 'healthy',
      message: healthStatus.status === 'healthy' ? '数据库状态正常' : '数据库状态异常',
      data: healthStatus
    });
  } catch (error) {
    console.error('❌ 健康检查失败:', error);
    res.status(500).json({
      success: false,
      message: '健康检查失败',
      error: error instanceof Error ? error.message : String(error)
    });
  }
}));

// 错误处理中间件
router.use((error: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('🚨 API错误:', error);
  
  res.status(500).json({
    success: false,
    message: '服务器内部错误',
    error: process.env.NODE_ENV === 'development' ? error.message : '请联系管理员'
  });
});

export default router;
