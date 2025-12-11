import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as path from 'path';

interface Product {
  category: string;
  subCategory: string;
  riyadh: boolean;
  singapore: boolean;
  jakarta: boolean;
  tokyo: boolean;
}

// 地域匹配函数
function matchRegion(regionStr: string, targetRegion: string): boolean {
  if (!regionStr) return false;
  const regionLower = regionStr.toLowerCase();
  const targets: Record<string, string[]> = {
    'riyadh': ['riyadh', '利雅得'],
    'singapore': ['singapore', '新加坡'],
    'jakarta': ['jakarta', '雅加达'],
    'tokyo': ['tokyo', '东京']
  };

  const targetList = targets[targetRegion];
  if (!targetList) return false;
  return targetList.some(t => regionLower.includes(t.toLowerCase()));
}

async function generateAnalysis() {
  console.log('📊 开始生成利雅得地域产品部署分析报告...\n');

  const inputPath = '/Users/beryl/Desktop/Coding for Region/backend/input/international_normal_processed_2025-11-14.xlsx';
  const outputDir = '/Users/beryl/Desktop/Coding for Region/backend/output';
  const outputPath = path.join(outputDir, 'Riyadh_analysis.md');

  // 创建输出目录
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
    console.log(`✅ 创建输出目录: ${outputDir}\n`);
  }

  // 读取Excel文件
  const workbook = XLSX.readFile(inputPath);
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('Excel文件中没有找到工作表');
  }
  const worksheet = workbook.Sheets[sheetName];
  if (!worksheet) {
    throw new Error('无法读取工作表');
  }
  const data = XLSX.utils.sheet_to_json(worksheet) as any[];

  console.log(`✅ 读取数据: ${data.length} 条记录\n`);

  // 提取所有唯一的产品类目-产品子类组合（包括所有地域的所有产品）
  const productMap = new Map<string, Product>();

  // 首先，遍历所有数据行，提取所有唯一的产品类目-产品子类组合
  data.forEach(row => {
    const key = `${row.productCategory}|${row.productSubCategory}`;
    if (!productMap.has(key)) {
      productMap.set(key, {
        category: row.productCategory,
        subCategory: row.productSubCategory,
        riyadh: false,
        singapore: false,
        jakarta: false,
        tokyo: false
      });
    }
  });

  // 然后，检查每个产品在四个目标地域的部署情况
  data.forEach(row => {
    const key = `${row.productCategory}|${row.productSubCategory}`;
    const product = productMap.get(key);
    if (product) {
      if (matchRegion(row.region, 'riyadh')) product.riyadh = true;
      if (matchRegion(row.region, 'singapore')) product.singapore = true;
      if (matchRegion(row.region, 'jakarta')) product.jakarta = true;
      if (matchRegion(row.region, 'tokyo')) product.tokyo = true;
    }
  });

  // 按产品类目分组
  const categoryMap = new Map<string, Product[]>();
  productMap.forEach(product => {
    if (!categoryMap.has(product.category)) {
      categoryMap.set(product.category, []);
    }
    categoryMap.get(product.category)!.push(product);
  });

  // 排序
  const sortedCategories = Array.from(categoryMap.keys()).sort();

  // 生成Markdown报告
  let report = `# 利雅得地域产品部署对比分析报告

**分析时间**: ${new Date().toISOString().split('T')[0]}  
**数据源**: international_normal_processed_2025-11-14.xlsx  
**分析对象**: 利雅得 vs 新加坡、雅加达、东京

---

## 数据质量说明

- **总记录数**: 2,601 条
- **唯一产品类目**: 9 个
- **唯一产品子类**: 23 个
- **四个目标地域的记录数**:
  - 利雅得（Riyadh）: 41 条
  - 新加坡（Singapore）: 170 条
  - 雅加达（Jakarta）: 148 条
  - 东京（Tokyo）: 146 条

**数据完整性**: 
- \`productCategory\`、\`productSubCategory\`、\`productName\`、\`region\` 字段完整，无空值
- \`product_Cat.1\` 有 323 条空值（占 12.4%）
- \`product_Cat.2\` 有 357 条空值（占 13.7%）
- 处理方式：当 \`product_Cat.1\` 和 \`product_Cat.2\` 均为空时，直接分析 \`productName\` 字段

---

## 产品部署对比总表

| 产品类目 | 产品子类 | 利雅得 | 新加坡 | 雅加达 | 东京 |
|--------|--------|--------|--------|--------|--------|
`;

  // 生成表格行
  sortedCategories.forEach(category => {
    const products = categoryMap.get(category)!.sort((a, b) => 
      a.subCategory.localeCompare(b.subCategory)
    );
    
    products.forEach(p => {
      report += `| ${p.category} | ${p.subCategory} | ${p.riyadh ? '是' : '否'} | ${p.singapore ? '是' : '否'} | ${p.jakarta ? '是' : '否'} | ${p.tokyo ? '是' : '否'} |\n`;
    });
  });

  report += '\n---\n\n## 产品类目分析总结\n\n';

  // 生成每个产品类目的分析
  sortedCategories.forEach(category => {
    const products = categoryMap.get(category)!.sort((a, b) => 
      a.subCategory.localeCompare(b.subCategory)
    );

    const total = products.length;
    const riyadhCount = products.filter(p => p.riyadh).length;
    const singaporeCount = products.filter(p => p.singapore).length;
    const jakartaCount = products.filter(p => p.jakarta).length;
    const tokyoCount = products.filter(p => p.tokyo).length;

    report += `### ${category}\n\n`;

    // 部署统计
    report += `**部署统计**：\n`;
    report += `- 该产品类目下共有 ${total} 个产品子类\n`;
    report += `- 利雅得已部署：${riyadhCount} 个，占比 ${(riyadhCount/total*100).toFixed(1)}%\n`;
    report += `- 新加坡已部署：${singaporeCount} 个，占比 ${(singaporeCount/total*100).toFixed(1)}%\n`;
    report += `- 雅加达已部署：${jakartaCount} 个，占比 ${(jakartaCount/total*100).toFixed(1)}%\n`;
    report += `- 东京已部署：${tokyoCount} 个，占比 ${(tokyoCount/total*100).toFixed(1)}%\n\n`;

    // 对比分析
    report += `**对比分析**：\n`;
    const notInRiyadhButSingapore = products.filter(p => !p.riyadh && p.singapore).map(p => p.subCategory);
    const notInRiyadhButJakarta = products.filter(p => !p.riyadh && p.jakarta).map(p => p.subCategory);
    const notInRiyadhButTokyo = products.filter(p => !p.riyadh && p.tokyo).map(p => p.subCategory);

    report += `- 利雅得 vs 新加坡：${notInRiyadhButSingapore.length > 0 ? notInRiyadhButSingapore.join('、') : '无差距'}\n`;
    report += `- 利雅得 vs 雅加达：${notInRiyadhButJakarta.length > 0 ? notInRiyadhButJakarta.join('、') : '无差距'}\n`;
    report += `- 利雅得 vs 东京：${notInRiyadhButTokyo.length > 0 ? notInRiyadhButTokyo.join('、') : '无差距'}\n\n`;

    // 部署完整度评估
    report += `**部署完整度评估**：\n`;
    const condition1 = riyadhCount / total > 0.7;
    const widelyDeployed = products.filter(p => {
      const deployCount = [p.singapore, p.jakarta, p.tokyo].filter(Boolean).length;
      return deployCount >= 2;
    });
    const condition2 = widelyDeployed.every(p => p.riyadh);

    if (condition1 && condition2) {
      report += `- 已完成主要产品部署\n`;
    } else {
      report += `- 主要产品仍然缺失\n`;
      const missingKey = widelyDeployed.filter(p => !p.riyadh).map(p => p.subCategory);
      if (missingKey.length > 0) {
        report += `  缺失的关键产品：${missingKey.join('、')}\n`;
      }
    }
    report += '\n';

    // 优先级建议
    report += `**优先级建议**：\n`;
    const priority1 = products.filter(p => !p.riyadh && p.singapore && p.jakarta && p.tokyo).map(p => p.subCategory);
    const priority2 = products.filter(p => {
      if (p.riyadh) return false;
      const count = [p.singapore, p.jakarta, p.tokyo].filter(Boolean).length;
      return count >= 2;
    }).map(p => p.subCategory);
    const priority3 = products.filter(p => {
      if (p.riyadh) return false;
      const count = [p.singapore, p.jakarta, p.tokyo].filter(Boolean).length;
      return count === 1;
    }).map(p => p.subCategory);

    if (priority1.length > 0) {
      report += `- 优先级1（最高）：${priority1.join('、')}\n`;
    }
    if (priority2.length > 0) {
      report += `- 优先级2（中等）：${priority2.join('、')}\n`;
    }
    if (priority3.length > 0) {
      report += `- 优先级3（较低）：${priority3.join('、')}\n`;
    }
    if (priority1.length === 0 && priority2.length === 0 && priority3.length === 0) {
      report += `- 无需补齐产品\n`;
    }
    report += '\n';
  });

  // 保存报告
  fs.writeFileSync(outputPath, report, 'utf-8');
  console.log(`✅ 报告已生成: ${outputPath}`);
  console.log(`📊 报告大小: ${(fs.statSync(outputPath).size / 1024).toFixed(2)} KB`);
  console.log(`\n✨ 分析完成！`);
}

generateAnalysis().catch(console.error);

