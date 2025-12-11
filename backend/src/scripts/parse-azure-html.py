#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import re
import json
import sys
from pathlib import Path

# 目标地域和它们的列索引
TARGET_REGIONS = {
    'Israel Central': 37,
    'Qatar Central': 49,
    'UAE Central*': 56,
    'UAE North': 57
}

def parse_azure_html(html_content):
    """从 Azure HTML 中提取产品数据"""
    products = []
    
    # 从 HTML 中提取 tbody 部分
    tbody_match = re.search(r'<tbody[^>]*id="data-rows">([\s\S]*?)<\/tbody>', html_content)
    if not tbody_match:
        print('❌ 无法找到数据表格')
        return products
    
    tbody_content = tbody_match.group(1)
    
    # 提取所有行
    rows = re.findall(r'<tr[^>]*>([\s\S]*?)<\/tr>', tbody_content)
    
    for row in rows:
        # 提取所有单元格
        cells = re.findall(r'<td[^>]*>([\s\S]*?)<\/td>', row)
        
        if len(cells) > 0:
            # 提取产品名称（第一列）
            product_name_match = re.search(r'>([^<]+)<\/td>', cells[0])
            product_name = product_name_match.group(1).strip() if product_name_match else ''
            
            if product_name and product_name != 'Products':
                product_data = {
                    'product': product_name,
                    'regions': {}
                }
                
                # 对于每个目标地域，提取部署状态
                for region, col_index in TARGET_REGIONS.items():
                    if col_index < len(cells):
                        cell_content = cells[col_index]
                        status = 'Not Available'
                        
                        if 'class="availability-dot"' in cell_content:
                            status = 'Generally Available'
                        elif 'class="preview-box"' in cell_content:
                            status = 'In Public Preview'
                        elif 'class="arrow-up"' in cell_content:
                            status = 'Retiring'
                        
                        product_data['regions'][region] = status
                
                products.append(product_data)
    
    return products

def display_sample(products, sample_size=10):
    """显示产品数据样本"""
    print('\n' + '='*100)
    print(f'前 {sample_size} 个产品的数据样本:')
    print('='*100)
    
    for idx, product in enumerate(products[:sample_size], 1):
        print(f'\n{idx}. {product["product"]}')
        for region in TARGET_REGIONS.keys():
            status = product['regions'].get(region, 'Unknown')
            print(f'   {region}: {status}')
    
    print('\n' + '='*100)
    print(f'✓ 样本数据确认完成 (显示前 {min(sample_size, len(products))} 个产品，共 {len(products)} 个产品)')
    print('='*100)

if __name__ == '__main__':
    print('Azure 产品部署状态 - HTML 解析脚本')
    print('='*100)
    print(f'✓ 目标地域: {", ".join(TARGET_REGIONS.keys())}')
    print(f'✓ 列索引: {", ".join(map(str, TARGET_REGIONS.values()))}')

