#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import re
import json
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from pathlib import Path

# 目标地域和它们的列索引
TARGET_REGIONS = {
    'Israel Central': 37,
    'Qatar Central': 49,
    'UAE Central*': 56,
    'UAE North': 57
}

# 部署状态颜色映射
STATUS_COLORS = {
    'Generally Available': 'C6EFCE',  # 绿色
    'In Public Preview': 'FFC7CE',   # 红色
    'Retiring': 'FFEB9C',            # 黄色
    'Not Available': 'E2EFDA'        # 浅灰色
}

def parse_azure_html(html_content):
    """从 Azure HTML 中提取产品数据"""
    products = []
    
    tbody_match = re.search(r'<tbody[^>]*id="data-rows">([\s\S]*?)<\/tbody>', html_content)
    if not tbody_match:
        return products
    
    tbody_content = tbody_match.group(1)
    rows = re.findall(r'<tr[^>]*>([\s\S]*?)<\/tr>', tbody_content)
    
    for row in rows:
        cells = re.findall(r'<td[^>]*>([\s\S]*?)<\/td>', row)
        
        if len(cells) > 0:
            product_name_match = re.search(r'>([^<]+)<\/td>', cells[0])
            product_name = product_name_match.group(1).strip() if product_name_match else ''
            
            if product_name and product_name != 'Products':
                product_data = {'product': product_name, 'regions': {}}
                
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

def create_excel(products, output_path):
    """创建 Excel 文件"""
    wb = Workbook()
    ws = wb.active
    ws.title = 'Azure Products'
    
    # 设置表头
    headers = ['Product Name'] + list(TARGET_REGIONS.keys())
    ws.append(headers)
    
    # 设置表头样式
    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='366092', end_color='366092', fill_type='solid')
    
    for cell in ws[1]:
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal='center', vertical='center')
    
    # 添加数据
    for product in products:
        row = [product['product']]
        for region in TARGET_REGIONS.keys():
            status = product['regions'].get(region, 'Unknown')
            row.append(status)
        ws.append(row)
    
    # 设置列宽和数据样式
    ws.column_dimensions['A'].width = 40
    for col_idx in range(2, len(headers) + 1):
        ws.column_dimensions[chr(64 + col_idx)].width = 20
    
    # 为数据行添加颜色
    for row_idx, product in enumerate(products, 2):
        for col_idx, region in enumerate(TARGET_REGIONS.keys(), 2):
            cell = ws.cell(row=row_idx, column=col_idx)
            status = product['regions'].get(region, 'Unknown')
            if status in STATUS_COLORS:
                cell.fill = PatternFill(start_color=STATUS_COLORS[status], 
                                       end_color=STATUS_COLORS[status], 
                                       fill_type='solid')
            cell.alignment = Alignment(horizontal='center', vertical='center')
    
    wb.save(output_path)
    return len(products)

if __name__ == '__main__':
    print('Azure 产品部署状态 - Excel 生成脚本')

