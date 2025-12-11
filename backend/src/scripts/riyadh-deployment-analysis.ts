import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as path from 'path';

interface DataRecord {
  productCategory: string;
  productSubCategory: string;
  region: string;
  product_Cat1?: string;
  product_Cat2?: string;
  productName: string;
}

const filePath = '/Users/beryl/Desktop/Coding for Region/backend/output/international_normal_processed_2025-11-14.xlsx';
const outputPath = '/Users/beryl/Desktop/Coding for Region/backend/output/riyadh-deployment-analysis.md';

// 目标地域
const targetRegions = ['利雅得', '新加坡', '雅加达', '东京'];

async function analyzeDeployment() {
  console.log('📊 开始分析利雅得地域产品部署情况...\n');

  // 读取Excel文件
  const workbook = XLSX.readFile(filePath);
  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  const data = XLSX.utils.sheet_to_json(worksheet) as any[];

  console.log(`✅ 读取数据: ${data.length} 条记录\n`);

  // 构建产品类目-产品子类-地域的映射
  const deploymentMap = new Map<string, Map<string, Set<string>>>();

  data.forEach(row => {
    const category = row.productCategory;
    const subCategory = row.productSubCategory;
    const region = row.region;

    if (!category || !subCategory || !region) return;

    if (!deploymentMap.has(category)) {
      deploymentMap.set(category, new Map());
    }

    const subCategoryMap = deploymentMap.get(category)!;
    if (!subCategoryMap.has(subCategory)) {
      subCategoryMap.set(subCategory, new Set());
    }

    subCategoryMap.get(subCategory)!.add(region);
  });

  // 生成Markdown报告
  let report = `# 利雅得地域产品部署对比分析报告

**分析时间**: ${new Date().toISOString().split('T')[0]}  
**数据源**: international_normal_processed_2025-11-14.xlsx  
**分析对象**: 利雅得 vs 新加坡、雅加达、东京

---

## 产品部署对比总表

| 产品类目 | 产品子类 | 利雅得 | 新加坡 | 雅加达 | 东京 |
|--------|--------|-------|-------|-------|------|
`;

  // 收集所有产品类目和子类
  const allCategories = Array.from(deploymentMap.keys()).sort();
  const categoryStats: Record<string, any> = {};

  allCategories.forEach(category => {
    const subCategoryMap = deploymentMap.get(category)!;
    const subCategories = Array.from(subCategoryMap.keys()).sort();

    categoryStats[category] = {
      total: subCategories.length,
      deployed: { 利雅得: 0, 新加坡: 0, 雅加达: 0, 东京: 0 },
      gaps: { 新加坡: [], 雅加达: [], 东京: [] }
    };

    subCategories.forEach(subCategory => {
      const regions = subCategoryMap.get(subCategory)!;

      // 检查各地域部署情况
      const riyadhDeployed = regions.has('利雅得');
      const singaporeDeployed = regions.has('新加坡');
      const jakartaDeployed = regions.has('雅加达');
      const tokyoDeployed = regions.has('东京');

      // 统计
      if (riyadhDeployed) categoryStats[category].deployed['利雅得']++;
      if (singaporeDeployed) categoryStats[category].deployed['新加坡']++;
      if (jakartaDeployed) categoryStats[category].deployed['雅加达']++;
      if (tokyoDeployed) categoryStats[category].deployed['东京']++;

      // 记录差距
      if (singaporeDeployed && !riyadhDeployed) categoryStats[category].gaps['新加坡'].push(subCategory);
      if (jakartaDeployed && !riyadhDeployed) categoryStats[category].gaps['雅加达'].push(subCategory);
      if (tokyoDeployed && !riyadhDeployed) categoryStats[category].gaps['东京'].push(subCategory);

      // 添加到表格
      report += `| ${category} | ${subCategory} | ${riyadhDeployed ? '✅' : '❌'} | ${singaporeDeployed ? '✅' : '❌'} | ${jakartaDeployed ? '✅' : '❌'} | ${tokyoDeployed ? '✅' : '❌'} |\n`;
    });
  });

  report += '\n---\n\n## 产品类目分析总结\n\n';

  // 生成每个产品类目的分析
  allCategories.forEach(category => {
    const stats = categoryStats[category];
    const deploymentRate = ((stats.deployed['利雅得'] / stats.total) * 100).toFixed(1);
    const isComplete = stats.deployed['利雅得'] / stats.total > 0.7;

    report += `### ${category}\n\n`;
    report += `**部署统计**:\n`;
    report += `- 产品子类总数: **${stats.total}** 个\n`;
    report += `- 利雅得已部署: **${stats.deployed['利雅得']}** 个 (${deploymentRate}%)\n`;
    report += `- 新加坡已部署: **${stats.deployed['新加坡']}** 个\n`;
    report += `- 雅加达已部署: **${stats.deployed['雅加达']}** 个\n`;
    report += `- 东京已部署: **${stats.deployed['东京']}** 个\n\n`;

    report += `**对比分析**:\n`;
    if (stats.gaps['新加坡'].length > 0) {
      report += `- 相对新加坡缺失: ${stats.gaps['新加坡'].join(', ')}\n`;
    } else {
      report += `- 相对新加坡: 无缺失\n`;
    }
    if (stats.gaps['雅加达'].length > 0) {
      report += `- 相对雅加达缺失: ${stats.gaps['雅加达'].join(', ')}\n`;
    } else {
      report += `- 相对雅加达: 无缺失\n`;
    }
    if (stats.gaps['东京'].length > 0) {
      report += `- 相对东京缺失: ${stats.gaps['东京'].join(', ')}\n`;
    } else {
      report += `- 相对东京: 无缺失\n`;
    }

    report += `\n**部署完整度评估**:\n`;
    if (isComplete) {
      report += `- ✅ **已完成主要产品部署** (部署率 > 70%)\n`;
    } else {
      report += `- ⚠️ **主要产品仍然缺失** (部署率 ${deploymentRate}% < 70%)\n`;
    }

    report += `\n**优先级建议**:\n`;
    const allGaps = [...new Set([...stats.gaps['新加坡'], ...stats.gaps['雅加达'], ...stats.gaps['东京']])];
    if (allGaps.length > 0) {
      report += `- 优先补齐: ${allGaps.slice(0, 3).join(', ')}\n`;
    } else {
      report += `- 无需补齐\n`;
    }

    report += '\n';
  });

  // 整体总结
  report += `---\n\n## 整体总结\n\n`;
  const totalCategories = allCategories.length;
  const completeCategories = allCategories.filter(cat => categoryStats[cat].deployed['利雅得'] / categoryStats[cat].total > 0.7).length;

  report += `**利雅得地域产品部署现状**:\n`;
  report += `- 产品类目覆盖: **${totalCategories}** 个\n`;
  report += `- 完整部署的类目: **${completeCategories}** 个 (${((completeCategories / totalCategories) * 100).toFixed(1)}%)\n`;
  report += `- 主要差距: 与亚太主要地域相比，部分产品线仍需补齐\n`;
  report += `- 建议: 优先补齐核心产品线，逐步完善产品矩阵\n`;

  // 保存报告
  fs.writeFileSync(outputPath, report, 'utf-8');
  console.log(`✅ 报告已生成: ${outputPath}`);
  console.log(`📊 报告大小: ${(fs.statSync(outputPath).size / 1024).toFixed(2)} KB`);
}

analyzeDeployment().catch(console.error);

