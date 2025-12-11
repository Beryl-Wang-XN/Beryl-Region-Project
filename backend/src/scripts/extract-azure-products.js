const fs = require('fs');
const path = require('path');

// 目标地域和它们的列索引
const targetRegions = {
  'Israel Central': 37,
  'Qatar Central': 49,
  'UAE Central*': 56,
  'UAE North': 57
};

// HTML 内容（从 Chrome 获取）
// 这里需要从文件或环境变量中读取实际的 HTML 内容
const htmlContent = process.env.AZURE_HTML_CONTENT || '';

function parseAzureHTML(html) {
  const products = [];
  
  // 从 HTML 中提取所有产品行
  const bodyMatch = html.match(/<tbody[^>]*id="data-rows">([\s\S]*?)<\/tbody>/);
  if (!bodyMatch) {
    console.error('❌ 无法找到数据表格');
    return products;
  }

  const rows = bodyMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/g) || [];

  rows.forEach((row) => {
    const cells = row.match(/<td[^>]*>([\s\S]*?)<\/td>/g) || [];
    
    if (cells.length > 0) {
      // 提取产品名称（第一列）
      const productNameMatch = cells[0].match(/>([^<]+)<\/td>/);
      const productName = productNameMatch ? productNameMatch[1].trim() : '';
      
      if (productName && productName !== 'Products') {
        const productData = {
          product: productName,
          regions: {}
        };
        
        // 对于每个目标地域，提取部署状态
        Object.entries(targetRegions).forEach(([region, colIndex]) => {
          if (cells[colIndex]) {
            const cellContent = cells[colIndex];
            let status = 'Not Available';
            
            if (cellContent.includes('class="availability-dot"')) {
              status = 'Generally Available';
            } else if (cellContent.includes('class="preview-box"')) {
              status = 'In Public Preview';
            } else if (cellContent.includes('class="arrow-up"')) {
              status = 'Retiring';
            }
            
            productData.regions[region] = status;
          }
        });
        
        products.push(productData);
      }
    }
  });
  
  return products;
}

// 导出函数供其他模块使用
module.exports = {
  parseAzureHTML,
  targetRegions
};

// 如果直接运行此脚本
if (require.main === module) {
  console.log('Azure 产品数据提取脚本已加载');
  console.log('请通过 require() 导入此模块来使用');
}

